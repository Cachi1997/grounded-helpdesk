/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined

/**
 * Replaces the 'rejected' status with 'closed'.
 *
 * Rejecting a draft used to take the complaint out of the queue, so the
 * customer could end up with no answer at all. Now a bad draft is edited and
 * approved, and a ticket is only closed without a reply for a reason from a
 * fixed list (a duplicate, spam, or a service the regulator does not cover).
 * The allowed reasons must match CLOSE_REASONS in api/src/services/tickets.ts.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE tickets ADD COLUMN close_reason text;

    -- A rejected draft never meant the complaint was settled, so any such
    -- ticket goes back to the queue instead of being closed.
    UPDATE tickets
    SET status = 'awaiting_review', reviewed_at = NULL, updated_at = now()
    WHERE status = 'rejected';

    ALTER TABLE tickets DROP CONSTRAINT tickets_status_check;
    ALTER TABLE tickets ADD CONSTRAINT tickets_status_check
      CHECK (status IN ('pending_triage', 'triage_failed', 'awaiting_review', 'approved', 'closed'));

    ALTER TABLE tickets ADD CONSTRAINT tickets_close_reason_check
      CHECK (close_reason IN ('duplicate', 'spam', 'not_our_service'));

    -- A closed ticket always says why, and only closed tickets have a reason.
    ALTER TABLE tickets ADD CONSTRAINT tickets_closed_has_reason_check
      CHECK ((status = 'closed') = (close_reason IS NOT NULL));
  `)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    ALTER TABLE tickets DROP CONSTRAINT tickets_closed_has_reason_check;
    ALTER TABLE tickets DROP CONSTRAINT tickets_close_reason_check;
    ALTER TABLE tickets DROP CONSTRAINT tickets_status_check;

    UPDATE tickets SET status = 'rejected' WHERE status = 'closed';

    ALTER TABLE tickets ADD CONSTRAINT tickets_status_check
      CHECK (status IN ('pending_triage', 'triage_failed', 'awaiting_review', 'approved', 'rejected'));
    ALTER TABLE tickets DROP COLUMN close_reason;
  `)
}
