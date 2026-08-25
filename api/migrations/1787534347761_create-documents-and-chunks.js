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
  pgm.sql(`
    CREATE EXTENSION IF NOT EXISTS vector;
  `)

  pgm.sql(`
    CREATE TABLE documents (
      id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      title         text        NOT NULL,
      mime_type     text        NOT NULL,
      status        text        NOT NULL DEFAULT 'pending',
      error_message text,
      created_at    timestamptz NOT NULL DEFAULT now(),
      updated_at    timestamptz NOT NULL DEFAULT now(),
      CONSTRAINT documents_status_check
        CHECK (status IN ('pending', 'processing', 'ready', 'failed'))
    );
  `)
  pgm.sql(`
    CREATE TABLE chunks (
      id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id     uuid         NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
      chunk_index     integer      NOT NULL,
      content         text         NOT NULL,
      token_count     integer      NOT NULL,
      embedding       vector(1024) NOT NULL,
      embedding_model text         NOT NULL,
      created_at      timestamptz  NOT NULL DEFAULT now(),
      CONSTRAINT chunks_document_id_chunk_index_key UNIQUE (document_id, chunk_index)
    );
  `)
}

/**
 * @param pgm {import('node-pg-migrate').MigrationBuilder}
 * @param run {() => void | undefined}
 * @returns {Promise<void> | void}
 */
export const down = (pgm) => {
  pgm.sql(`DROP TABLE chunks;`)
  pgm.sql(`DROP TABLE documents;`)
}
