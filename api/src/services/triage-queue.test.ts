import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { addIndexedDocument } from '../test-helpers.js'
import { getTicket, submitTicket } from './tickets.js'
import {
  claimNextTicket,
  MAX_TRIAGE_ATTEMPTS,
  processNextTicket,
} from './triage-queue.js'

const fakeEmbeddings: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => Array(1024).fill(0.1))
  },
}

function triageJson(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    category: 'service_outage',
    service_interrupted: true,
    affected_scope: 'single_customer',
    health_or_safety_risk: false,
    reason: 'No water at the customer address.',
    reply: 'Cuts must be announced 48 hours in advance [1].',
    ...overrides,
  })
}

function generatorReplying(text: string): TextGenerator {
  return {
    model: 'fake-text-model',
    async generate() {
      return text
    },
  }
}

const unreachableGenerator: TextGenerator = {
  model: 'fake-text-model',
  async generate() {
    throw new Error('Gemini API error 503')
  },
}

// Moves a waiting ticket's next attempt to now, as if its delay had passed.
async function makeDue(id: string) {
  await pool.query('UPDATE tickets SET next_attempt_at = now() WHERE id = $1', [
    id,
  ])
}

// Minutes from now until the ticket's next attempt.
function minutesUntil(date: Date): number {
  return Math.round((date.getTime() - Date.now()) / 60_000)
}

beforeEach(async () => {
  await pool.query('TRUNCATE documents, tickets CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('processNextTicket', () => {
  it('triages the next pending ticket and leaves it awaiting review', async () => {
    await addIndexedDocument(
      fakeEmbeddings,
      'Water regulation',
      'Cuts must be announced 48 hours in advance.',
    )
    const { id } = await submitTicket(
      'No water',
      'They cut my water without notice.',
    )

    const ticket = await processNextTicket(
      fakeEmbeddings,
      generatorReplying(triageJson()),
    )

    expect(ticket).toMatchObject({
      id,
      status: 'awaiting_review',
      category: 'service_outage',
      serviceInterrupted: true,
      affectedScope: 'single_customer',
      healthOrSafetyRisk: false,
      suggestedPriority: 'high',
      priorityRule: 'customer_outage',
      priority: 'high',
      triageReason: 'No water at the customer address.',
      draftReply: 'Cuts must be announced 48 hours in advance [1].',
      errorMessage: null,
      triageAttempts: 1,
    })
    expect(ticket!.sources.map((s) => s.content)).toEqual([
      'Cuts must be announced 48 hours in advance.',
    ])
  })

  it('returns null when there is nothing to do', async () => {
    expect(
      await processNextTicket(fakeEmbeddings, generatorReplying(triageJson())),
    ).toBeNull()
  })

  it('keeps the ticket in the queue and retries a minute later when the model cannot be reached', async () => {
    const { id } = await submitTicket('No water', 'Body')

    const ticket = await processNextTicket(fakeEmbeddings, unreachableGenerator)

    expect(ticket).toMatchObject({
      id,
      status: 'pending_triage',
      errorMessage: 'Gemini API error 503',
      triageAttempts: 1,
    })
    expect(minutesUntil(ticket!.nextAttemptAt)).toBe(1)
    // Not due yet, so the next step finds nothing to do.
    expect(
      await processNextTicket(fakeEmbeddings, generatorReplying(triageJson())),
    ).toBeNull()
  })

  it('retries when the model returns an invalid triage too', async () => {
    await submitTicket('No water', 'Body')

    const ticket = await processNextTicket(
      fakeEmbeddings,
      generatorReplying(triageJson({ category: 'nonsense' })),
    )

    expect(ticket?.status).toBe('pending_triage')
    expect(ticket?.errorMessage).toContain('unknown category')
  })

  it('waits 1, 5 and 15 minutes between attempts, then gives up', async () => {
    const { id } = await submitTicket('No water', 'Body')
    const waits: number[] = []

    for (let attempt = 1; attempt < MAX_TRIAGE_ATTEMPTS; attempt++) {
      const ticket = await processNextTicket(
        fakeEmbeddings,
        unreachableGenerator,
      )
      waits.push(minutesUntil(ticket!.nextAttemptAt))
      await makeDue(id)
    }
    const last = await processNextTicket(fakeEmbeddings, unreachableGenerator)

    expect(waits).toEqual([1, 5, 15])
    expect(last).toMatchObject({
      status: 'triage_failed',
      errorMessage: 'Gemini API error 503',
      triageAttempts: MAX_TRIAGE_ATTEMPTS,
    })
  })

  it('succeeds on a retry after a failed attempt', async () => {
    const { id } = await submitTicket('No water', 'Body')
    await processNextTicket(fakeEmbeddings, unreachableGenerator)
    await makeDue(id)

    const ticket = await processNextTicket(
      fakeEmbeddings,
      generatorReplying(triageJson()),
    )

    expect(ticket).toMatchObject({
      status: 'awaiting_review',
      errorMessage: null,
      triageAttempts: 2,
    })
  })
})

describe('claimNextTicket', () => {
  it('takes the ticket that has waited longest first', async () => {
    const first = await submitTicket('First', 'Body')
    await submitTicket('Second', 'Body')

    expect((await claimNextTicket())?.id).toBe(first.id)
  })

  it('skips a ticket another worker holds, until its lock expires', async () => {
    const { id } = await submitTicket('No water', 'Body')
    await claimNextTicket()

    expect(await claimNextTicket()).toBeNull()

    // The worker that held it crashed: the lock runs out.
    await pool.query(
      "UPDATE tickets SET locked_until = now() - interval '1 second' WHERE id = $1",
      [id],
    )
    expect((await claimNextTicket())?.id).toBe(id)
  })

  it('never gives the same ticket to two workers asking at the same moment', async () => {
    await submitTicket('First', 'Body')
    await submitTicket('Second', 'Body')
    await submitTicket('Third', 'Body')

    // Each call runs on its own database connection, like separate workers.
    const claimed = await Promise.all([
      claimNextTicket(),
      claimNextTicket(),
      claimNextTicket(),
      claimNextTicket(),
    ])

    const ids = claimed.filter((t) => t !== null).map((t) => t!.id)
    expect(ids).toHaveLength(3)
    expect(new Set(ids).size).toBe(3)
  })

  it('counts each attempt and records the lock', async () => {
    const { id } = await submitTicket('No water', 'Body')

    await claimNextTicket()

    const stored = await pool.query(
      'SELECT triage_attempts, locked_until > now() AS locked FROM tickets WHERE id = $1',
      [id],
    )
    expect(stored.rows[0]).toEqual({ triage_attempts: 1, locked: true })
    expect((await getTicket(id))?.status).toBe('pending_triage')
  })
})
