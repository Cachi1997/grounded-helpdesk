// Documents: the regulations that answers and draft replies cite.
//
// Adding one only stores it. Its text is split into chunks right away, but
// the chunks get their vectors later, from the worker (indexing-queue.ts), at
// a pace Voyage's rate limit allows. Search only reads documents marked
// 'ready', so a half-indexed document never shows up in answers.

import { pool } from '../db.js'
import { chunkByArticle } from './chunking.js'

export type DocumentStatus = 'pending' | 'ready' | 'failed'

export interface Document {
  id: string
  title: string
  mimeType: string
  status: DocumentStatus
  errorMessage: string | null
  // How many chunks the text was split into, and how many have a vector.
  chunkCount: number
  indexedChunks: number
  indexAttempts: number
  nextAttemptAt: Date
  createdAt: Date
}

export class DocumentStateError extends Error {}

// Roughly how many tokens Voyage will count for a text. Measured on these
// regulations with voyage-4: about 3.9 characters per token in Spanish.
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}

const SELECT_DOCUMENTS = `
  SELECT d.*,
         count(c.id)::int AS chunk_count,
         count(c.embedding)::int AS indexed_chunks
  FROM documents d
  LEFT JOIN chunks c ON c.document_id = d.id`

function toDocument(row: Record<string, any>): Document {
  return {
    id: row.id,
    title: row.title,
    mimeType: row.mime_type,
    status: row.status,
    errorMessage: row.error_message,
    chunkCount: row.chunk_count,
    indexedChunks: row.indexed_chunks,
    indexAttempts: row.index_attempts,
    nextAttemptAt: row.next_attempt_at,
    createdAt: row.created_at,
  }
}

// Stores the document and its chunks, without vectors, as 'pending'. The
// worker picks it up from there. Fast: there is no call to Voyage here.
export async function createDocument(
  title: string,
  text: string,
  // What the text came from: pasted text or an uploaded file.
  mimeType = 'text/plain',
): Promise<Document> {
  // One chunk per article when the text has article headings (measured in
  // api/eval/results.md), cut by size when it has none.
  const chunks = chunkByArticle(text)

  // The document and its chunks are saved together or not at all. A
  // transaction needs every statement on the same connection, so we take one
  // from the pool instead of using pool.query.
  const client = await pool.connect()
  let id: string
  try {
    await client.query('BEGIN')
    const inserted = await client.query(
      `INSERT INTO documents (title, mime_type, status, source_text)
       VALUES ($1, $2, 'pending', $3)
       RETURNING id`,
      [title, mimeType, text],
    )
    id = inserted.rows[0].id

    // One statement for all the chunks: unnest() turns the three arrays into
    // rows, one per chunk, instead of a round trip to the database per chunk.
    await client.query(
      `INSERT INTO chunks (document_id, chunk_index, content, token_count)
       SELECT $1, * FROM unnest($2::int[], $3::text[], $4::int[])`,
      [
        id,
        chunks.map((c) => c.index),
        chunks.map((c) => c.content),
        chunks.map((c) => estimateTokens(c.content)),
      ],
    )
    await client.query('COMMIT')
  } catch (error) {
    await client.query('ROLLBACK')
    throw error
  } finally {
    // Always hand the connection back, or the pool runs out of them.
    client.release()
  }

  return (await getDocument(id))!
}

export async function getDocument(id: string): Promise<Document | null> {
  const result = await pool.query(
    `${SELECT_DOCUMENTS} WHERE d.id = $1 GROUP BY d.id`,
    [id],
  )
  return result.rows.length > 0 ? toDocument(result.rows[0]) : null
}

// Newest first.
export async function listDocuments(): Promise<Document[]> {
  const result = await pool.query(
    `${SELECT_DOCUMENTS} GROUP BY d.id ORDER BY d.created_at DESC`,
  )
  return result.rows.map(toDocument)
}

// Puts a document whose indexing failed back in the queue, with a fresh set
// of attempts. The chunks indexed before the failure keep their vectors, so
// it continues where it stopped.
export async function retryIndexing(id: string): Promise<Document | null> {
  const result = await pool.query(
    `UPDATE documents
     SET status = 'pending',
         index_attempts = 0,
         next_attempt_at = now(),
         error_message = NULL,
         updated_at = now()
     WHERE id = $1 AND status = 'failed'`,
    [id],
  )
  if (result.rowCount) return getDocument(id)

  const existing = await getDocument(id)
  if (!existing) return null
  throw new DocumentStateError(
    `Document is ${existing.status}; only documents whose indexing failed can be retried`,
  )
}
