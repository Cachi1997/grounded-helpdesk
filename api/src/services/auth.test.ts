import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import {
  AgentError,
  createAgent,
  getSessionAgent,
  login,
  logout,
  MAX_FAILED_LOGINS,
  TooManyAttemptsError,
} from './auth.js'

const PASSWORD = 'a long test password'

beforeEach(async () => {
  await pool.query('TRUNCATE agents, sessions, failed_logins, tickets CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('createAgent', () => {
  it('refuses a short password', async () => {
    await expect(
      createAgent('ana@example.test', 'Ana', 'short'),
    ).rejects.toThrow(AgentError)
  })

  it('refuses an email that is already taken, whatever its capitalization', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)

    await expect(
      createAgent('ANA@example.test', 'Ana again', PASSWORD),
    ).rejects.toThrow(AgentError)
  })
})

describe('login', () => {
  it('returns a session for the right email and password', async () => {
    const agent = await createAgent('ana@example.test', 'Ana', PASSWORD)

    const session = await login('Ana@Example.test', PASSWORD)

    expect(session?.agent).toEqual(agent)
    expect(session?.token).toEqual(expect.any(String))
    expect(session!.expiresAt.getTime()).toBeGreaterThan(Date.now())
  })

  it('returns null for a wrong password', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)

    expect(await login('ana@example.test', 'a wrong password!')).toBeNull()
  })

  it('returns null for an email that does not exist', async () => {
    expect(await login('nobody@example.test', PASSWORD)).toBeNull()
  })

  it('stores a hash of the token, not the token', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    const session = await login('ana@example.test', PASSWORD)

    const stored = await pool.query('SELECT token_hash FROM sessions')

    expect(stored.rows).toHaveLength(1)
    expect(stored.rows[0].token_hash).not.toBe(session!.token)
  })
})

describe('getSessionAgent', () => {
  it('finds the agent of a valid token', async () => {
    const agent = await createAgent('ana@example.test', 'Ana', PASSWORD)
    const session = await login('ana@example.test', PASSWORD)

    expect(await getSessionAgent(session!.token)).toEqual(agent)
  })

  it('returns null for an unknown token', async () => {
    expect(await getSessionAgent('made-up-token')).toBeNull()
  })

  it('returns null once the session has expired', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    const session = await login('ana@example.test', PASSWORD)
    await pool.query(
      "UPDATE sessions SET expires_at = now() - interval '1 minute'",
    )

    expect(await getSessionAgent(session!.token)).toBeNull()
  })

  it('returns null after logging out', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    const session = await login('ana@example.test', PASSWORD)

    await logout(session!.token)

    expect(await getSessionAgent(session!.token)).toBeNull()
  })
})

describe('failed login limit', () => {
  async function failTimes(email: string, times: number) {
    for (let i = 0; i < times; i++) {
      expect(await login(email, 'a wrong password!')).toBeNull()
    }
  }

  it('locks an email after too many failures, even with the right password', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    await failTimes('ana@example.test', MAX_FAILED_LOGINS)

    // Otherwise someone guessing would just keep going until it worked.
    await expect(login('ana@example.test', PASSWORD)).rejects.toThrow(
      TooManyAttemptsError,
    )
  })

  it('says how long to wait', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    await failTimes('ana@example.test', MAX_FAILED_LOGINS)

    const error = await login('ana@example.test', PASSWORD).catch((e) => e)

    expect(error.retryAfterSeconds).toBeGreaterThan(14 * 60)
    expect(error.retryAfterSeconds).toBeLessThanOrEqual(15 * 60)
  })

  it('counts the same email whatever its capitalization', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    await failTimes('ANA@example.test', MAX_FAILED_LOGINS)

    await expect(login('ana@example.test', PASSWORD)).rejects.toThrow(
      TooManyAttemptsError,
    )
  })

  it('does not lock other emails', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    await createAgent('luis@example.test', 'Luis', PASSWORD)
    await failTimes('ana@example.test', MAX_FAILED_LOGINS)

    expect(await login('luis@example.test', PASSWORD)).not.toBeNull()
  })

  it('locks unknown emails too, so a lock does not reveal which emails exist', async () => {
    await failTimes('nobody@example.test', MAX_FAILED_LOGINS)

    await expect(login('nobody@example.test', PASSWORD)).rejects.toThrow(
      TooManyAttemptsError,
    )
  })

  it('starts counting again after a successful login', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    await failTimes('ana@example.test', MAX_FAILED_LOGINS - 1)
    await login('ana@example.test', PASSWORD)

    await failTimes('ana@example.test', MAX_FAILED_LOGINS - 1)

    expect(await login('ana@example.test', PASSWORD)).not.toBeNull()
  })

  it('unlocks once the old failures fall out of the window', async () => {
    await createAgent('ana@example.test', 'Ana', PASSWORD)
    await failTimes('ana@example.test', MAX_FAILED_LOGINS)
    await pool.query(
      "UPDATE failed_logins SET attempted_at = now() - interval '16 minutes'",
    )

    expect(await login('ana@example.test', PASSWORD)).not.toBeNull()
  })
})
