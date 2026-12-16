/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined

/**
 * Turns the tickets table into the triage queue.
 *
 * POST /tickets now only stores the complaint as 'pending_triage' and answers
 * at once; a separate worker process (api/src/worker.ts) picks pending
 * tickets up and triages them. These columns let it do that safely:
 *
 * - triage_attempts: how many times a worker has tried. After the last retry
 *   the ticket becomes 'triage_failed'.
 * - next_attempt_at: when the ticket may be tried (again). A failed attempt
 *   pushes it into the future, so retries wait 1, 5 and 15 minutes.
 * - locked_until: set when a worker takes the ticket. Other workers skip it
 *   until then; if the worker crashes mid-way, the ticket becomes available
 *   again once this time passes.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE tickets
      ADD COLUMN triage_attempts integer     NOT NULL DEFAULT 0,
      ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN locked_until    timestamptz;

    -- The worker asks "which pending ticket is due next?" every few seconds.
    -- A partial index only holds pending tickets, so it stays tiny however
    -- many tickets have already been triaged.
    CREATE INDEX tickets_pending_triage_idx
      ON tickets (next_attempt_at)
      WHERE status = 'pending_triage';
  `)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP INDEX tickets_pending_triage_idx;
    ALTER TABLE tickets
      DROP COLUMN locked_until,
      DROP COLUMN next_attempt_at,
      DROP COLUMN triage_attempts;
  `)
}
