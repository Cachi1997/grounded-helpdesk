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

// Returns a new session, or null if the email or the password is wrong. The
// caller cannot tell which of the two failed, on purpose.
export async function login(
  email: string,
  password: string,
): Promise<Session | null> {
  const result = await pool.query(
    'SELECT * FROM agents WHERE lower(email) = lower($1)',
    [email.trim()],
  )
  const row = result.rows[0]
  const valid = await verifyPassword(password, row?.password_hash ?? DUMMY_HASH)
  if (!row || !valid) return null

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
