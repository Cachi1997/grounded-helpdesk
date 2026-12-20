import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'
import { MIN_RELEVANCE, type Reranker } from './reranking.js'
import { findRelevantChunks, MAX_DISTANCE, searchChunks } from './retrieval.js'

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

// A vector at the given cosine distance from QUESTION_VECTOR: the first
// numbers point the same way, the rest the opposite way.
function vectorAtDistance(distance: number): number[] {
  const opposite = Math.round((distance * 1024) / 2)
  return [...Array(1024 - opposite).fill(0.1), ...Array(opposite).fill(-0.1)]
}

// A reranker that gives each text the score listed for it.
function fakeReranker(scores: Record<string, number>): Reranker {
  return {
    model: 'fake-reranker',
    async rerank(_question, texts) {
      return texts.map((text) => scores[text] ?? 0)
    },
  }
}

describe('findRelevantChunks', () => {
  it('without a reranker, drops chunks farther than MAX_DISTANCE', async () => {
    await insertDocumentWithChunk('ready', 'Cerca', vectorAtDistance(0.3))
    await insertDocumentWithChunk('ready', 'Lejos', vectorAtDistance(0.9))

    const results = await findRelevantChunks(fakeProvider, 'pregunta')

    expect(results.map((r) => r.content)).toEqual(['Cerca'])
    expect(results[0].distance).toBeLessThanOrEqual(MAX_DISTANCE)
  })

  it("orders by the reranker's score, not by distance", async () => {
    await insertDocumentWithChunk('ready', 'Parecido', vectorAtDistance(0.2))
    await insertDocumentWithChunk('ready', 'Responde', vectorAtDistance(0.5))

    const results = await findRelevantChunks(
      fakeProvider,
      'pregunta',
      fakeReranker({ Parecido: 0.6, Responde: 0.9 }),
    )

    expect(results.map((r) => [r.content, r.relevance])).toEqual([
      ['Responde', 0.9],
      ['Parecido', 0.6],
    ])
  })

  it('drops chunks the reranker scores below MIN_RELEVANCE, however close', async () => {
    await insertDocumentWithChunk(
      'ready',
      'Habla de residuos',
      vectorAtDistance(0.1),
    )

    const results = await findRelevantChunks(
      fakeProvider,
      '¿Recolectan la basura?',
      fakeReranker({ 'Habla de residuos': MIN_RELEVANCE - 0.1 }),
    )

    expect(results).toEqual([])
  })

  it('gives the reranker chunks beyond the closest five', async () => {
    for (let i = 0; i < 6; i++) {
      await insertDocumentWithChunk(
        'ready',
        `Cercano ${i}`,
        vectorAtDistance(0.1),
      )
    }
    await insertDocumentWithChunk(
      'ready',
      'Sexto en distancia',
      vectorAtDistance(0.4),
    )

    const results = await findRelevantChunks(
      fakeProvider,
      'pregunta',
      fakeReranker({ 'Sexto en distancia': 0.95 }),
    )

    expect(results.map((r) => r.content)).toEqual(['Sexto en distancia'])
  })

  it('falls back to distance when the reranker fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await insertDocumentWithChunk('ready', 'Cerca', vectorAtDistance(0.3))
    await insertDocumentWithChunk('ready', 'Lejos', vectorAtDistance(0.9))
    const failing: Reranker = {
      model: 'fake-reranker',
      async rerank() {
        throw new Error('Voyage API error 429: rate limit')
      },
    }

    const results = await findRelevantChunks(fakeProvider, 'pregunta', failing)

    expect(results.map((r) => r.content)).toEqual(['Cerca'])
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('429'))
    warn.mockRestore()
  })
})
