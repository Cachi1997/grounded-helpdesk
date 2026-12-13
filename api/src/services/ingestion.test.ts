import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'
import { ingestDocument } from './ingestion.js'

// Stand-in for Voyage: same shape, no network. Every text gets the same
// vector, which is enough because these tests only check what gets stored.
function fakeProvider(dimensions = 1024): EmbeddingProvider {
  return {
    model: 'fake-embedding-model',
    async embed(texts) {
      return texts.map(() => Array(dimensions).fill(0.1))
    },
  }
}

const failingProvider: EmbeddingProvider = {
  model: 'failing-model',
  async embed() {
    throw new Error('Voyage is down')
  },
}

beforeEach(async () => {
  await pool.query('TRUNCATE documents CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('ingestDocument', () => {
  it('stores the document as ready with one row per chunk', async () => {
    // 5000 characters with the defaults (2000 per chunk, step of 1800)
    // produce chunks starting at 0, 1800 and 3600.
    const id = await ingestDocument(
      fakeProvider(),
      'Reglamento de prueba',
      'x'.repeat(5000),
    )

    const document = await pool.query(
      'SELECT title, status, error_message FROM documents WHERE id = $1',
      [id],
    )
    expect(document.rows).toEqual([
      { title: 'Reglamento de prueba', status: 'ready', error_message: null },
    ])

    const chunks = await pool.query(
      `SELECT chunk_index, embedding_model, vector_dims(embedding) AS dims
       FROM chunks
       WHERE document_id = $1
       ORDER BY chunk_index`,
      [id],
    )
    expect(chunks.rows).toEqual([
      { chunk_index: 0, embedding_model: 'fake-embedding-model', dims: 1024 },
      { chunk_index: 1, embedding_model: 'fake-embedding-model', dims: 1024 },
      { chunk_index: 2, embedding_model: 'fake-embedding-model', dims: 1024 },
    ])
  })

  it('marks the document as failed and rethrows when embedding fails', async () => {
    await expect(
      ingestDocument(failingProvider, 'Documento que falla', 'texto'),
    ).rejects.toThrow('Voyage is down')

    const document = await pool.query(
      'SELECT status, error_message FROM documents WHERE title = $1',
      ['Documento que falla'],
    )
    expect(document.rows).toEqual([
      { status: 'failed', error_message: 'Voyage is down' },
    ])

    const chunks = await pool.query('SELECT count(*)::int AS total FROM chunks')
    expect(chunks.rows[0].total).toBe(0)
  })

  it('marks the document as failed when the vectors do not fit the column', async () => {
    // The column is vector(1024). A provider returning 3 numbers per text
    // gets rejected by Postgres itself, which a fake database would not catch.
    await expect(
      ingestDocument(fakeProvider(3), 'Vectores incorrectos', 'texto'),
    ).rejects.toThrow('expected 1024 dimensions')

    const document = await pool.query(
      'SELECT status FROM documents WHERE title = $1',
      ['Vectores incorrectos'],
    )
    expect(document.rows).toEqual([{ status: 'failed' }])
  })

  it('leaves no chunks behind when a later chunk fails to save', async () => {
    // 3000 characters produce two chunks. The first vector is valid and the
    // second one is not, so the failure happens after one chunk was written.
    const halfBrokenProvider: EmbeddingProvider = {
      model: 'half-broken-model',
      async embed() {
        return [Array(1024).fill(0.1), Array(3).fill(0.1)]
      },
    }

    await expect(
      ingestDocument(halfBrokenProvider, 'Falla a mitad', 'x'.repeat(3000)),
    ).rejects.toThrow('expected 1024 dimensions')

    const chunks = await pool.query('SELECT count(*)::int AS total FROM chunks')
    expect(chunks.rows[0].total).toBe(0)
  })
})
