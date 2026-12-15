/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined

/**
 * Records failed login attempts, so an email that fails too many times in a
 * row is locked for a while (see MAX_FAILED_LOGINS in
 * api/src/services/auth.ts).
 *
 * Attempts are counted per email, not per IP address: every request reaches
 * the API from the web app's server, so they would all share one IP.
 *
 * The email is stored as typed, lowercased, whether or not it belongs to an
 * agent, so an unknown email is locked the same way as a real one.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    CREATE TABLE failed_logins (
      id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      email        text        NOT NULL,
      attempted_at timestamptz NOT NULL DEFAULT now()
    );

    -- Each login counts the recent failures for one email.
    CREATE INDEX failed_logins_email_idx ON failed_logins (email, attempted_at);
  `)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`DROP TABLE failed_logins;`)
}
