import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'
import { searchChunks } from './retrieval.js'

// Every question becomes the same vector: 1024 times 0.1.
const QUESTION_VECTOR = Array(1024).fill(0.1)

const fakeProvider: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => QUESTION_VECTOR)
  },
}

// Saves a document with a single chunk straight into the database, so each
// test controls the exact status and vector it needs.
async function insertDocumentWithChunk(
  status: string,
  content: string,
  embedding: number[] = QUESTION_VECTOR,
): Promise<void> {
  const document = await pool.query(
    `INSERT INTO documents (title, mime_type, status)
     VALUES ($1, 'text/plain', $2)
     RETURNING id`,
    [content, status],
  )

  await pool.query(
    `INSERT INTO chunks
       (document_id, chunk_index, content, token_count, embedding, embedding_model)
     VALUES ($1, 0, $2, 1, $3, 'fake-embedding-model')`,
    [document.rows[0].id, content, JSON.stringify(embedding)],
  )
}

beforeEach(async () => {
  await pool.query('TRUNCATE documents CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('searchChunks', () => {
  it('orders results from closest to farthest', async () => {
    // Same direction as the question: distance 0.
    await insertDocumentWithChunk('ready', 'Fragmento cercano')
    // Half the numbers point the opposite way: no relation, distance 1.
    const unrelated = [...Array(512).fill(0.1), ...Array(512).fill(-0.1)]
    await insertDocumentWithChunk('ready', 'Fragmento lejano', unrelated)

    const results = await searchChunks(fakeProvider, 'cualquier pregunta')

    expect(results.map((r) => r.content)).toEqual([
      'Fragmento cercano',
      'Fragmento lejano',
    ])
    expect(results[0].distance).toBeCloseTo(0)
    expect(results[1].distance).toBeCloseTo(1)
  })

  it('only returns chunks from documents that finished processing', async () => {
    await insertDocumentWithChunk('ready', 'Documento listo')
    await insertDocumentWithChunk('failed', 'Documento fallado')
    await insertDocumentWithChunk('pending', 'Documento pendiente')

    const results = await searchChunks(fakeProvider, 'cualquier pregunta')

    expect(results.map((r) => r.content)).toEqual(['Documento listo'])
  })
})
