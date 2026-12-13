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
  // The allowed values must match the lists in api/src/services/triage.ts.
  //
  // The model reports facts (service_interrupted, affected_scope,
  // health_or_safety_risk); the code turns them into suggested_priority using
  // the rule named in priority_rule. priority is the one the queue uses: it
  // starts equal to the suggestion and an agent can change it, leaving a
  // priority_note that explains why.
  pgm.sql(`
    CREATE TABLE tickets (
      id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      subject               text        NOT NULL,
      body                  text        NOT NULL,
      status                text        NOT NULL DEFAULT 'pending_triage',
      category              text,
      service_interrupted   boolean,
      affected_scope        text,
      health_or_safety_risk boolean,
      suggested_priority    text,
      priority_rule         text,
      priority              text,
      priority_note         text,
      triage_reason         text,
      draft_reply           text,
      sources               jsonb       NOT NULL DEFAULT '[]',
      final_reply           text,
      review_note           text,
      error_message         text,
      created_at            timestamptz NOT NULL DEFAULT now(),
      updated_at            timestamptz NOT NULL DEFAULT now(),
      reviewed_at           timestamptz,
      CONSTRAINT tickets_status_check
        CHECK (status IN ('pending_triage', 'triage_failed', 'awaiting_review', 'approved', 'rejected')),
      CONSTRAINT tickets_category_check
        CHECK (category IN ('service_outage', 'billing', 'water_quality', 'connection_request', 'damage_claim', 'other')),
      CONSTRAINT tickets_affected_scope_check
        CHECK (affected_scope IN ('single_customer', 'area')),
      CONSTRAINT tickets_suggested_priority_check
        CHECK (suggested_priority IN ('urgent', 'high', 'medium', 'low')),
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
