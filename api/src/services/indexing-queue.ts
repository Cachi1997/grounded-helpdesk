// The indexing queue. Like the triage queue, it is a table: a document with
// status 'pending' is a job, and its chunks without a vector are the work left.
//
// Each call to processNextDocument() sends one batch of chunks to Voyage and
// saves their vectors. A batch is as big as the rate limit allows per minute,
// so a long regulation is indexed over several minutes, one batch at a time,
// and the worker triages complaints in between.

import { pool } from '../db.js'
import { getDocument, type Document } from './documents.js'
import type { EmbeddingProvider } from './embeddings.js'
import { LOCK_MINUTES, MAX_ATTEMPTS, RETRY_DELAYS_MINUTES } from './queue.js'

// The pace: how many tokens per minute the worker sends to Voyage. Voyage's
// free tier, without a payment method, allows 10,000 per minute. The rest is
// left for questions and complaint triage, which also call Voyage, and for
// the token count being an estimate. With a payment method the limit is far
// higher: raise VOYAGE_TOKENS_PER_MINUTE and a whole regulation fits in one
// batch.
export const DEFAULT_TOKENS_PER_MINUTE = 8000

// Voyage also limits a single request: at most 1,000 texts, and a total of
// tokens that depends on the model. These stay under both, whatever the pace.
const MAX_BATCH_CHUNKS = 1000
const MAX_BATCH_TOKENS = 100_000

export interface IndexingOptions {
  tokensPerMinute: number
}

export interface IndexingStep {
  document: Document
  // How many chunks got a vector in this step. 0 if the batch failed.
  indexed: number
}

interface Claimed {
  id: string
  indexAttempts: number
}

interface PendingChunk {
  id: string
  content: string
  tokenCount: number
}

// Takes the pending document that is due first. Same pattern as
// claimNextTicket(): SKIP LOCKED so two workers never take the same one, and
// a lease (locked_until) in case the worker crashes mid-batch.
async function claimNextDocument(): Promise<Claimed | null> {
  const result = await pool.query(
    `UPDATE documents
     SET locked_until = now() + make_interval(mins => $1),
         updated_at = now()
     WHERE id = (
       SELECT id FROM documents
       WHERE status = 'pending'
         AND next_attempt_at <= now()
         AND (locked_until IS NULL OR locked_until < now())
       ORDER BY next_attempt_at, created_at
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id, index_attempts`,
    [LOCK_MINUTES],
  )
  if (result.rows.length === 0) return null
  return {
    id: result.rows[0].id,
    indexAttempts: result.rows[0].index_attempts,
  }
}

// The next chunks still without a vector, in order, up to maxTokens. Always
// at least one, so a batch is never empty while work is left.
async function nextBatch(
  documentId: string,
  maxTokens: number,
): Promise<PendingChunk[]> {
  const result = await pool.query(
    `SELECT id, content, token_count
     FROM chunks
     WHERE document_id = $1 AND embedding IS NULL
     ORDER BY chunk_index
     LIMIT $2`,
    [documentId, MAX_BATCH_CHUNKS],
  )

  const batch: PendingChunk[] = []
  let tokens = 0
  for (const row of result.rows) {
    if (batch.length > 0 && tokens + row.token_count > maxTokens) break
    batch.push({
      id: row.id,
      content: row.content,
      tokenCount: row.token_count,
    })
    tokens += row.token_count
  }
  return batch
}

// Reserves Voyage for this batch: pushes rate_limits.available_at forward by
// the time these tokens take at the configured pace. 8,000 tokens at 8,000
// per minute reserve one minute; 2,000 tokens, 15 seconds.
//
// The WHERE makes it all-or-nothing across workers: the row is locked while
// one worker updates it, and the next one sees the new available_at, in the
// future, and reserves nothing. Returns null when reserved, or the time
// Voyage is free again.
async function reserveVoyage(
  tokens: number,
  tokensPerMinute: number,
): Promise<Date | null> {
  const reserved = await pool.query(
    `UPDATE rate_limits
     SET available_at = now() + make_interval(secs => $1)
     WHERE name = 'voyage' AND available_at <= now()`,
    [(tokens * 60) / tokensPerMinute],
  )
  if (reserved.rowCount) return null

  const busy = await pool.query(
    `SELECT available_at FROM rate_limits WHERE name = 'voyage'`,
  )
  return busy.rows[0].available_at
}

// Hands the document back without counting an attempt, to be taken again
// when Voyage is free.
async function postpone(documentId: string, until: Date): Promise<void> {
  await pool.query(
    `UPDATE documents
     SET locked_until = NULL,
         next_attempt_at = $2,
         updated_at = now()
     WHERE id = $1`,
    [documentId, until],
  )
}

// Saves the batch's vectors and, if no chunk is left without one, marks the
// document 'ready'. Both in one transaction, so the document never shows up
// as ready with a chunk missing.
async function saveBatch(
  documentId: string,
  batch: PendingChunk[],
  vectors: number[][],
  model: string,
): Promise<void> {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    for (let i = 0; i < batch.length; i++) {
      await client.query(
        `UPDATE chunks SET embedding = $2, embedding_model = $3 WHERE id = $1`,
        // pg does not know the pgvector type, so the vector travels as text.
        [batch[i].id, JSON.stringify(vectors[i]), model],
      )
    }

    const left = await client.query(
      `SELECT count(*)::int AS n FROM chunks
       WHERE document_id = $1 AND embedding IS NULL`,
      [documentId],
    )
    const done = left.rows[0].n === 0

    // A batch that worked clears the error and the attempt count: the
    // attempts are for failures in a row, not for the whole document.
    await client.query(
      `UPDATE documents
       SET status = CASE WHEN $2 THEN 'ready' ELSE status END,
           index_attempts = 0,
           error_message = NULL,
           locked_until = NULL,
           next_attempt_at = now(),
           updated_at = now()
       WHERE id = $1 AND status = 'pending'`,
      [documentId, done],
    )
    await client.query('COMMIT')
  } catch (error) {
    // Undo the vectors written so far; the batch is retried as a whole.
    await client.query('ROLLBACK')
    throw error
  } finally {
    client.release()
  }
}

// After a failed batch: tries again later, or gives up after the last
// attempt. The chunks indexed by earlier batches keep their vectors.
async function scheduleRetry(document: Claimed, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error)
  const attempts = document.indexAttempts + 1

  if (attempts >= MAX_ATTEMPTS) {
    await pool.query(
      `UPDATE documents
       SET status = 'failed',
           index_attempts = $2,
           error_message = $3,
           locked_until = NULL,
           updated_at = now()
       WHERE id = $1`,
      [document.id, attempts, message],
    )
    return
  }

  await pool.query(
    `UPDATE documents
     SET index_attempts = $2,
         next_attempt_at = now() + make_interval(mins => $3),
         error_message = $4,
         locked_until = NULL,
         updated_at = now()
     WHERE id = $1`,
    [document.id, attempts, RETRY_DELAYS_MINUTES[attempts - 1], message],
  )
}

// One step of the worker: indexes the next batch of the next due document.
// Returns the document as it ended up, or null if there was nothing to do or
// Voyage's budget is used up for now.
export async function processNextDocument(
  voyage: EmbeddingProvider,
  { tokensPerMinute }: IndexingOptions,
): Promise<IndexingStep | null> {
  const document = await claimNextDocument()
  if (!document) return null

  const batch = await nextBatch(
    document.id,
    Math.min(tokensPerMinute, MAX_BATCH_TOKENS),
  )

  if (batch.length === 0) {
    // A pending document always has chunks left, because the last batch and
    // 'ready' are saved together. One with no chunks at all was uploaded
    // before this queue existed and failed back then, storing none. Retrying
    // cannot help, so it fails at once.
    await pool.query(
      `UPDATE documents
       SET status = 'failed',
           error_message = 'This document has no text to index. Upload it again.',
           locked_until = NULL,
           updated_at = now()
       WHERE id = $1`,
      [document.id],
    )
    return { document: (await getDocument(document.id))!, indexed: 0 }
  }

  const tokens = batch.reduce((sum, chunk) => sum + chunk.tokenCount, 0)
  const busyUntil = await reserveVoyage(tokens, tokensPerMinute)
  if (busyUntil) {
    await postpone(document.id, busyUntil)
    return null
  }

  try {
    const vectors = await voyage.embed(
      batch.map((chunk) => chunk.content),
      'document',
    )
    await saveBatch(document.id, batch, vectors, voyage.model)
    return {
      document: (await getDocument(document.id))!,
      indexed: batch.length,
    }
  } catch (error) {
    await scheduleRetry(document, error)
    return { document: (await getDocument(document.id))!, indexed: 0 }
  }
}
