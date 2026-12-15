import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import {
  AgentError,
  createAgent,
  getSessionAgent,
  login,
  logout,
} from './auth.js'

const PASSWORD = 'a long test password'

beforeEach(async () => {
  await pool.query('TRUNCATE agents, sessions, tickets CASCADE')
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
