/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  // The allowed categories and priorities must match the lists in
  // api/src/services/triage.ts.
  pgm.sql(`
    CREATE TABLE tickets (
      id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      subject        text        NOT NULL,
      body           text        NOT NULL,
      status         text        NOT NULL DEFAULT 'pending_triage',
      category       text,
      priority       text,
      triage_reason  text,
      draft_reply    text,
      sources        jsonb       NOT NULL DEFAULT '[]',
      final_reply    text,
      review_note    text,
      error_message  text,
      created_at     timestamptz NOT NULL DEFAULT now(),
      updated_at     timestamptz NOT NULL DEFAULT now(),
      reviewed_at    timestamptz,
      CONSTRAINT tickets_status_check
        CHECK (status IN ('pending_triage', 'triage_failed', 'awaiting_review', 'approved', 'rejected')),
      CONSTRAINT tickets_category_check
        CHECK (category IN ('service_outage', 'billing', 'water_quality', 'connection_request', 'damage_claim', 'other')),
      CONSTRAINT tickets_priority_check
        CHECK (priority IN ('urgent', 'high', 'medium', 'low'))
    );
  `)

  // The review queue lists tickets by status, so this keeps it fast as the
  // table grows.
  pgm.sql(`CREATE INDEX tickets_status_idx ON tickets (status);`)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`DROP TABLE tickets;`)
}
