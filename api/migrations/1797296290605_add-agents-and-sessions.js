/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined

/**
 * Adds the agents who review tickets, their login sessions, and who made each
 * review decision.
 *
 * - agents.password_hash holds a scrypt hash, never the password itself.
 * - sessions.token_hash holds a SHA-256 of the session token. The token is
 *   only ever in the agent's cookie, so someone reading this table cannot use
 *   it to log in.
 * - tickets.reviewed_by and tickets.priority_changed_by record which agent
 *   approved or closed a ticket, and which one changed its priority. Tickets
 *   reviewed before this migration have none.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE agents (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email         text        NOT NULL,
      name          text        NOT NULL,
      password_hash text        NOT NULL,
      created_at    timestamptz NOT NULL DEFAULT now()
    );

    -- One account per email, whatever its capitalization.
    CREATE UNIQUE INDEX agents_email_idx ON agents (lower(email));

    CREATE TABLE sessions (
      token_hash text        PRIMARY KEY,
      agent_id   uuid        NOT NULL REFERENCES agents (id) ON DELETE CASCADE,
      created_at timestamptz NOT NULL DEFAULT now(),
      expires_at timestamptz NOT NULL
    );

    CREATE INDEX sessions_agent_id_idx ON sessions (agent_id);

    ALTER TABLE tickets
      ADD COLUMN reviewed_by         uuid REFERENCES agents (id),
      ADD COLUMN priority_changed_by uuid REFERENCES agents (id);
  `)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    ALTER TABLE tickets
      DROP COLUMN priority_changed_by,
      DROP COLUMN reviewed_by;

    DROP TABLE sessions;
    DROP TABLE agents;
  `)
}
