import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import {
  createDocument,
  DocumentStateError,
  getDocument,
  listDocuments,
  retryIndexing,
} from './documents.js'

beforeEach(async () => {
  await pool.query('TRUNCATE documents CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('createDocument', () => {
  it('stores the text and its chunks, without vectors, as pending', async () => {
    // 5000 characters with the defaults (2000 per chunk, step of 1800)
    // produce chunks starting at 0, 1800 and 3600.
    const text = 'x'.repeat(5000)
    const document = await createDocument('Reglamento de prueba', text)

    expect(document).toMatchObject({
      title: 'Reglamento de prueba',
      mimeType: 'text/plain',
      status: 'pending',
      chunkCount: 3,
      indexedChunks: 0,
      indexAttempts: 0,
      errorMessage: null,
    })

    const stored = await pool.query(
      'SELECT source_text FROM documents WHERE id = $1',
      [document.id],
    )
    expect(stored.rows[0].source_text).toBe(text)

    const chunks = await pool.query(
      `SELECT chunk_index, token_count, embedding, embedding_model
       FROM chunks WHERE document_id = $1 ORDER BY chunk_index`,
      [document.id],
    )
    expect(chunks.rows).toEqual([
      // About 4 characters per token.
      {
        chunk_index: 0,
        token_count: 500,
        embedding: null,
        embedding_model: null,
      },
      {
        chunk_index: 1,
        token_count: 500,
        embedding: null,
        embedding_model: null,
      },
      {
        chunk_index: 2,
        token_count: 350,
        embedding: null,
        embedding_model: null,
      },
    ])
  })

  it('records what the text came from', async () => {
    const document = await createDocument(
      'Desde Word',
      'texto',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )

    expect(document.mimeType).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
  })
})

describe('listDocuments', () => {
  it('lists the newest first, with how many chunks are indexed', async () => {
    const older = await createDocument('Primero', 'x'.repeat(3000))
    const newer = await createDocument('Segundo', 'texto')
    // As if the worker had indexed one of the older document's two chunks.
    await pool.query(
      `UPDATE chunks
       SET embedding = $2, embedding_model = 'fake'
       WHERE document_id = $1 AND chunk_index = 0`,
      [older.id, JSON.stringify(Array(1024).fill(0.1))],
    )

    expect(await listDocuments()).toMatchObject([
      { id: newer.id, chunkCount: 1, indexedChunks: 0 },
      { id: older.id, chunkCount: 2, indexedChunks: 1 },
    ])
  })
})

describe('retryIndexing', () => {
  it('sends a failed document back to the queue with fresh attempts', async () => {
    const { id } = await createDocument('Falló', 'texto')
    await pool.query(
      `UPDATE documents
       SET status = 'failed', index_attempts = 4, error_message = 'Voyage is down',
           next_attempt_at = now() + interval '1 hour'
       WHERE id = $1`,
      [id],
    )

    const document = await retryIndexing(id)

    expect(document).toMatchObject({
      status: 'pending',
      indexAttempts: 0,
      errorMessage: null,
    })
    expect(document!.nextAttemptAt.getTime()).toBeLessThanOrEqual(Date.now())
  })

  it('refuses a document that did not fail', async () => {
    const { id } = await createDocument('Pendiente', 'texto')

    await expect(retryIndexing(id)).rejects.toThrow(
      new DocumentStateError(
        'Document is pending; only documents whose indexing failed can be retried',
      ),
    )
    expect((await getDocument(id))!.status).toBe('pending')
  })

  it('returns null for a document that does not exist', async () => {
    expect(
      await retryIndexing('00000000-0000-0000-0000-000000000000'),
    ).toBeNull()
  })
})
