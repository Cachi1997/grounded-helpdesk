/**
 * @type {import('node-pg-migrate').ColumnDefinitions | undefined}
 */
export const shorthands = undefined

/**
 * Moves document indexing to the worker, the same way as complaint triage.
 *
 * Uploading now only splits the text into chunks and stores them without a
 * vector, with the document 'pending'. The worker fills in the vectors a few
 * chunks at a time, at a pace that stays under Voyage's rate limit, and marks
 * the document 'ready' once every chunk has one. Until then search ignores it.
 *
 * - documents.source_text: the full text, kept so a document can be indexed
 *   again (for example, with another chunk size) without uploading it again.
 * - documents.index_attempts, next_attempt_at, locked_until: the same queue
 *   columns as tickets. See the add-triage-queue migration.
 * - chunks.embedding and embedding_model become optional: NULL means "not
 *   indexed yet". A chunk has both or neither.
 * - rate_limits: when the next call to Voyage may be made. Shared by every
 *   worker, so two workers indexing two documents still keep to one pace.
 *
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const up = (pgm) => {
  pgm.sql(`
    ALTER TABLE documents
      ADD COLUMN source_text     text,
      ADD COLUMN index_attempts  integer     NOT NULL DEFAULT 0,
      ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now(),
      ADD COLUMN locked_until    timestamptz;

    -- Before this migration a document was indexed inside the upload request,
    -- so one still 'pending' or 'processing' was cut off half-way and has no
    -- text to resume from.
    UPDATE documents
    SET status = 'failed',
        error_message = 'Indexing was interrupted. Upload the document again.',
        updated_at = now()
    WHERE status IN ('pending', 'processing');

    CREATE INDEX documents_pending_idx
      ON documents (next_attempt_at)
      WHERE status = 'pending';

    ALTER TABLE chunks
      ALTER COLUMN embedding DROP NOT NULL,
      ALTER COLUMN embedding_model DROP NOT NULL,
      ADD CONSTRAINT chunks_embedding_and_model_check
        CHECK ((embedding IS NULL) = (embedding_model IS NULL));

    CREATE TABLE rate_limits (
      name         text        PRIMARY KEY,
      available_at timestamptz NOT NULL DEFAULT now()
    );
    INSERT INTO rate_limits (name) VALUES ('voyage');
  `)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`
    DROP TABLE rate_limits;

    -- Chunks without a vector cannot exist in the old schema. Their documents
    -- were still being indexed, so they end up failed, as an interrupted
    -- upload did before.
    DELETE FROM chunks WHERE embedding IS NULL;
    UPDATE documents
    SET status = 'failed',
        error_message = 'Indexing was interrupted. Upload the document again.',
        updated_at = now()
    WHERE status = 'pending';

    ALTER TABLE chunks
      DROP CONSTRAINT chunks_embedding_and_model_check,
      ALTER COLUMN embedding SET NOT NULL,
      ALTER COLUMN embedding_model SET NOT NULL;

    DROP INDEX documents_pending_idx;
    ALTER TABLE documents
      DROP COLUMN locked_until,
      DROP COLUMN next_attempt_at,
      DROP COLUMN index_attempts,
      DROP COLUMN source_text;
  `)
}
