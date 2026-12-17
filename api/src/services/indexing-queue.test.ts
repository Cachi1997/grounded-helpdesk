import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import { resetVoyageBudget } from '../test-helpers.js'
import {
  createDocument,
  getDocument,
  retryIndexing,
  type Document,
} from './documents.js'
import type { EmbeddingProvider } from './embeddings.js'
import { processNextDocument } from './indexing-queue.js'
import { MAX_ATTEMPTS } from './queue.js'
import { searchChunks } from './retrieval.js'

// A stand-in for Voyage that records what each call received. `fail` picks
// which calls (1st, 2nd...) throw instead of answering.
function fakeVoyage({ fail = [] as number[], dimensions = 1024 } = {}) {
  const calls: string[][] = []
  const provider: EmbeddingProvider = {
    model: 'fake-embedding-model',
    async embed(texts) {
      calls.push(texts)
      if (fail.includes(calls.length)) throw new Error('Voyage is down')
      return texts.map(() => Array(dimensions).fill(0.1))
    },
  }
  return { provider, calls }
}

// Each chunk is 2000 characters, about 500 tokens. At 1,000 tokens per minute
// a batch holds two chunks and reserves Voyage for one minute.
const PACE = { tokensPerMinute: 1000 }

// 8000 characters split into five chunks: four of 500 tokens and a last one of
// 200 (chunks start every 1800 characters).
const FIVE_CHUNKS = 'x'.repeat(8000)

// Moves the clock forward for the queue: Voyage's budget is free again and
// every pending document is due.
async function timePasses() {
  await resetVoyageBudget()
  await pool.query(
    `UPDATE documents SET next_attempt_at = now() WHERE status = 'pending'`,
  )
}

// Seconds from now until a timestamp column, to check how far ahead
// something was scheduled.
async function secondsUntil(sql: string): Promise<number> {
  const result = await pool.query(
    `SELECT extract(epoch FROM (${sql}) - now())::float AS seconds`,
  )
  return result.rows[0].seconds
}

async function reload(document: Document): Promise<Document> {
  return (await getDocument(document.id))!
}

beforeEach(async () => {
  await pool.query('TRUNCATE documents CASCADE')
  await resetVoyageBudget()
})

afterAll(async () => {
  await pool.end()
})

describe('processNextDocument', () => {
  it('returns null when no document is waiting', async () => {
    const { provider, calls } = fakeVoyage()

    expect(await processNextDocument(provider, PACE)).toBeNull()
    expect(calls).toEqual([])
  })

  it('indexes a short document in one batch and marks it ready', async () => {
    const { provider } = fakeVoyage()
    const document = await createDocument('Corto', 'ARTÍCULO 1. Texto corto.')

    const step = await processNextDocument(provider, PACE)

    expect(step).toMatchObject({
      indexed: 1,
      document: { id: document.id, status: 'ready', indexedChunks: 1 },
    })
    const chunks = await pool.query(
      'SELECT embedding_model, vector_dims(embedding) AS dims FROM chunks',
    )
    expect(chunks.rows).toEqual([
      { embedding_model: 'fake-embedding-model', dims: 1024 },
    ])
  })

  it('splits a long document into batches that fit the pace', async () => {
    const { provider, calls } = fakeVoyage()
    const document = await createDocument('Largo', FIVE_CHUNKS)

    await processNextDocument(provider, PACE)
    expect(await reload(document)).toMatchObject({
      status: 'pending',
      indexedChunks: 2,
    })

    await timePasses()
    await processNextDocument(provider, PACE)
    await timePasses()
    const last = await processNextDocument(provider, PACE)

    expect(calls.map((texts) => texts.length)).toEqual([2, 2, 1])
    expect(last!.document).toMatchObject({ status: 'ready', indexedChunks: 5 })
  })

  it('reserves Voyage for as long as the batch takes at the pace', async () => {
    const { provider } = fakeVoyage()
    // One chunk of 500 tokens at 1,000 per minute: half a minute.
    await createDocument('Medio minuto', 'x'.repeat(2000))

    await processNextDocument(provider, PACE)

    const seconds = await secondsUntil(
      `SELECT available_at FROM rate_limits WHERE name = 'voyage'`,
    )
    expect(seconds).toBeGreaterThan(29)
    expect(seconds).toBeLessThanOrEqual(30)
  })

  it('waits for the budget instead of calling Voyage, without counting an attempt', async () => {
    const { provider, calls } = fakeVoyage()
    const document = await createDocument('Largo', FIVE_CHUNKS)
    await processNextDocument(provider, PACE)
    // The budget is used up for a minute, but the document is made due again.
    await pool.query(`UPDATE documents SET next_attempt_at = now()`)

    expect(await processNextDocument(provider, PACE)).toBeNull()

    expect(calls).toHaveLength(1)
    expect(await reload(document)).toMatchObject({
      indexedChunks: 2,
      indexAttempts: 0,
    })
    // Not taken again until Voyage is free.
    const seconds = await secondsUntil(
      `SELECT next_attempt_at FROM documents WHERE id = '${document.id}'`,
    )
    expect(seconds).toBeGreaterThan(55)
  })

  it('shares one pace between documents and between workers', async () => {
    const { provider, calls } = fakeVoyage()
    for (const title of ['A', 'B', 'C', 'D']) {
      await createDocument(title, 'x'.repeat(4000))
    }

    // Four workers at the same moment, four documents due. Only one batch
    // fits in the budget.
    const steps = await Promise.all(
      Array.from({ length: 4 }, () => processNextDocument(provider, PACE)),
    )

    expect(steps.filter((step) => step !== null)).toHaveLength(1)
    expect(calls).toHaveLength(1)
  })

  it('keeps a document out of search until every chunk is indexed', async () => {
    const { provider } = fakeVoyage()
    await createDocument('Largo', FIVE_CHUNKS)

    await processNextDocument(provider, PACE)
    expect(await searchChunks(provider, 'pregunta')).toEqual([])

    for (let batch = 2; batch <= 3; batch++) {
      await timePasses()
      await processNextDocument(provider, PACE)
    }
    expect(await searchChunks(provider, 'pregunta')).toHaveLength(5)
  })

  it('retries a failed batch after a minute, keeping the chunks already indexed', async () => {
    const { provider, calls } = fakeVoyage({ fail: [2] })
    const document = await createDocument('Largo', FIVE_CHUNKS)

    await processNextDocument(provider, PACE)
    await timePasses()
    const failed = await processNextDocument(provider, PACE)

    expect(failed).toMatchObject({
      indexed: 0,
      document: {
        status: 'pending',
        indexedChunks: 2,
        indexAttempts: 1,
        errorMessage: 'Voyage is down',
      },
    })
    const seconds = await secondsUntil(
      `SELECT next_attempt_at FROM documents WHERE id = '${document.id}'`,
    )
    expect(seconds).toBeGreaterThan(55)
    expect(seconds).toBeLessThanOrEqual(60)

    // The retry picks up with chunks 3 and 4, not from the start, and a batch
    // that works clears the error.
    await timePasses()
    const retried = await processNextDocument(provider, PACE)
    expect(calls[2]).toEqual(calls[1])
    expect(retried!.document).toMatchObject({
      indexedChunks: 4,
      indexAttempts: 0,
      errorMessage: null,
    })
  })

  it(`gives up after ${MAX_ATTEMPTS} failed batches in a row, and can be retried`, async () => {
    const { provider: down } = fakeVoyage({ fail: [1, 2, 3, 4] })
    const document = await createDocument('Falla', 'texto')

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await timePasses()
      await processNextDocument(down, PACE)
    }
    expect(await reload(document)).toMatchObject({
      status: 'failed',
      indexAttempts: MAX_ATTEMPTS,
      errorMessage: 'Voyage is down',
    })

    // Failed calls used up Voyage's budget too, so the retry waits for it.
    await retryIndexing(document.id)
    await timePasses()
    const { provider: up } = fakeVoyage()
    const step = await processNextDocument(up, PACE)
    expect(step!.document.status).toBe('ready')
  })

  it('saves none of a batch when one of its vectors is rejected', async () => {
    // The column is vector(1024). The second vector of the batch has 3
    // numbers, which Postgres itself rejects after the first one was saved.
    const halfBroken: EmbeddingProvider = {
      model: 'half-broken-model',
      async embed() {
        return [Array(1024).fill(0.1), Array(3).fill(0.1)]
      },
    }
    const document = await createDocument('Falla a mitad', 'x'.repeat(4000))

    const step = await processNextDocument(halfBroken, PACE)

    expect(step!.document).toMatchObject({
      indexedChunks: 0,
      indexAttempts: 1,
    })
    expect(step!.document.errorMessage).toContain('expected 1024 dimensions')
    expect((await reload(document)).status).toBe('pending')
  })

  it('fails at once a pending document that has no chunks', async () => {
    // Left behind by an upload that failed before this queue existed.
    const inserted = await pool.query(
      `INSERT INTO documents (title, mime_type, status)
       VALUES ('Sin texto', 'text/plain', 'pending') RETURNING id`,
    )
    const { provider, calls } = fakeVoyage()

    const step = await processNextDocument(provider, PACE)

    expect(step!.document).toMatchObject({
      id: inserted.rows[0].id,
      status: 'failed',
      errorMessage: 'This document has no text to index. Upload it again.',
    })
    expect(calls).toEqual([])
  })
})
