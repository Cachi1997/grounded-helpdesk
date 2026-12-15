import { createHash, randomBytes } from 'node:crypto'
import { pool } from '../db.js'
import { hashPassword, verifyPassword } from './passwords.js'

// A workday. After that the agent logs in again.
export const SESSION_HOURS = 8
export const MIN_PASSWORD_LENGTH = 12

export interface Agent {
  id: string
  email: string
  name: string
}

export interface Session {
  // Only returned once, at login. The database keeps a hash of it.
  token: string
  agent: Agent
  expiresAt: Date
}

export class AgentError extends Error {}

function toAgent(row: Record<string, any>): Agent {
  return { id: row.id, email: row.email, name: row.name }
}

// The table stores a SHA-256 of the token, not the token. A plain hash is
// enough here, unlike passwords: the token is 32 random bytes, so there is
// nothing to guess.
function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

export async function createAgent(
  email: string,
  name: string,
  password: string,
): Promise<Agent> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new AgentError(
      `The password must have at least ${MIN_PASSWORD_LENGTH} characters`,
    )
  }
  try {
    const result = await pool.query(
      `INSERT INTO agents (email, name, password_hash)
       VALUES ($1, $2, $3)
       RETURNING id, email, name`,
      [email.trim(), name.trim(), await hashPassword(password)],
    )
    return toAgent(result.rows[0])
  } catch (error) {
    // 23505 is Postgres' "unique violation": the email is already taken.
    if ((error as { code?: string }).code === '23505') {
      throw new AgentError(`An agent with the email ${email} already exists`)
    }
    throw error
  }
}

// Checked when the email does not exist, so that answer takes as long as a
// wrong password. Otherwise the response time would tell an attacker which
// emails belong to agents.
const DUMMY_HASH = await hashPassword(randomBytes(16).toString('hex'))

// After this many failed logins within LOCKOUT_MINUTES, the email is locked
// until the oldest of them is older than that. Five tries is plenty for a
// typo, and far too few to guess a password.
export const MAX_FAILED_LOGINS = 5
export const LOCKOUT_MINUTES = 15

// Thrown by login() while an email is locked.
export class TooManyAttemptsError extends Error {
  constructor(public retryAfterSeconds: number) {
    super('Too many failed login attempts')
  }
}

// Seconds until the email can try again, or 0 if it is not locked.
async function lockedFor(email: string): Promise<number> {
  const result = await pool.query(
    `SELECT count(*)::int AS failures,
            ceil(extract(epoch FROM
              min(attempted_at) + make_interval(mins => $2) - now()
            ))::int AS retry_after
     FROM failed_logins
     WHERE email = $1 AND attempted_at > now() - make_interval(mins => $2)`,
    [email, LOCKOUT_MINUTES],
  )
  const { failures, retry_after } = result.rows[0]
  return failures >= MAX_FAILED_LOGINS ? Math.max(retry_after, 1) : 0
}

// Returns a new session, or null if the email or the password is wrong. The
// caller cannot tell which of the two failed, on purpose. Throws
// TooManyAttemptsError while the email is locked.
export async function login(
  email: string,
  password: string,
): Promise<Session | null> {
  // Failures are counted per email, typed as is: an unknown email gets locked
  // like a real one, so a lock does not reveal which emails exist.
  const key = email.trim().toLowerCase()

  // Checked before the password: while locked, even the right password is
  // refused, otherwise someone guessing would just keep going.
  const retryAfter = await lockedFor(key)
  if (retryAfter > 0) throw new TooManyAttemptsError(retryAfter)

  const result = await pool.query(
    'SELECT * FROM agents WHERE lower(email) = $1',
    [key],
  )
  const row = result.rows[0]
  const valid = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH)
  if (!row || !valid) {
    await pool.query('INSERT INTO failed_logins (email) VALUES ($1)', [key])
    return null
  }

  // A successful login clears the count, and old failures from anyone are
  // dropped so the table does not grow forever.
  await pool.query(
    `DELETE FROM failed_logins
     WHERE email = $1 OR attempted_at < now() - make_interval(mins => $2)`,
    [key, LOCKOUT_MINUTES],
  )

  const token = randomBytes(32).toString('base64url')
  const expiresAt = new Date(Date.now() + SESSION_HOURS * 60 * 60 * 1000)
  await pool.query(
    'INSERT INTO sessions (token_hash, agent_id, expires_at) VALUES ($1, $2, $3)',
    [hashToken(token), row.id, expiresAt],
  )
  // Expired sessions are no longer valid anyway; this just keeps the table
  // from growing forever.
  await pool.query('DELETE FROM sessions WHERE expires_at < now()')

  return { token, agent: toAgent(row), expiresAt }
}

// The agent a session token belongs to, or null if the token is unknown or
// expired.
export async function getSessionAgent(token: string): Promise<Agent | null> {
  const result = await pool.query(
    `SELECT agents.id, agents.email, agents.name
     FROM sessions
     JOIN agents ON agents.id = sessions.agent_id
     WHERE sessions.token_hash = $1 AND sessions.expires_at > now()`,
    [hashToken(token)],
  )
  return result.rows.length > 0 ? toAgent(result.rows[0]) : null
}

export async function logout(token: string): Promise<void> {
  await pool.query('DELETE FROM sessions WHERE token_hash = $1', [
    hashToken(token),
  ])
}
