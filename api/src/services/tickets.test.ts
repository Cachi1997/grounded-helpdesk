import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { ingestDocument } from './ingestion.js'
import {
  approveTicket,
  getTicket,
  listTickets,
  rejectTicket,
  submitTicket,
  TicketStateError,
} from './tickets.js'

const fakeEmbeddings: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => Array(1024).fill(0.1))
  },
}

// What a well-behaved model would return.
function triageJson(overrides: Record<string, string> = {}): string {
  return JSON.stringify({
    category: 'service_outage',
    priority: 'high',
    reason: 'No water at the customer address.',
    reply: 'Cuts must be announced 48 hours in advance [1].',
    ...overrides,
  })
}

// Stand-in for Gemini that always gives the same answer.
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

async function submitWithPriority(subject: string, priority: string) {
  return submitTicket(
    fakeEmbeddings,
    generatorReplying(triageJson({ priority })),
    subject,
    'Complaint body',
  )
}

beforeEach(async () => {
  await pool.query('TRUNCATE documents, tickets CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('submitTicket', () => {
  it('triages a complaint and leaves it awaiting review', async () => {
    await ingestDocument(
      fakeEmbeddings,
      'Water regulation',
      'Cuts must be announced 48 hours in advance.',
    )

    const ticket = await submitTicket(
      fakeEmbeddings,
      generatorReplying(triageJson()),
      'No water',
      'They cut my water without notice.',
    )

    expect(ticket).toMatchObject({
      subject: 'No water',
      body: 'They cut my water without notice.',
      status: 'awaiting_review',
      category: 'service_outage',
      priority: 'high',
      triageReason: 'No water at the customer address.',
      draftReply: 'Cuts must be announced 48 hours in advance [1].',
      errorMessage: null,
    })
    expect(ticket.sources.map((s) => s.content)).toEqual([
      'Cuts must be announced 48 hours in advance.',
    ])
  })

  it('keeps the complaint when the model returns an invalid triage', async () => {
    const ticket = await submitTicket(
      fakeEmbeddings,
      generatorReplying(triageJson({ category: 'nonsense' })),
      'No water',
      'They cut my water without notice.',
    )

    expect(ticket.status).toBe('triage_failed')
    expect(ticket.errorMessage).toContain('unknown category')
    expect(ticket.category).toBeNull()

    const stored = await getTicket(ticket.id)
    expect(stored?.body).toBe('They cut my water without notice.')
  })

  it('keeps the complaint when the model cannot be reached', async () => {
    const ticket = await submitTicket(
      fakeEmbeddings,
      unreachableGenerator,
      'No water',
      'They cut my water without notice.',
    )

    expect(ticket.status).toBe('triage_failed')
    expect(ticket.errorMessage).toBe('Gemini API error 503')
  })
})

describe('listTickets', () => {
  it('puts the most urgent first and the oldest first within a priority', async () => {
    await submitWithPriority('Low, older', 'low')
    await submitWithPriority('Urgent', 'urgent')
    await submitWithPriority('Low, newer', 'low')
    await submitWithPriority('High', 'high')

    const queue = await listTickets('awaiting_review')

    expect(queue.map((t) => t.subject)).toEqual([
      'Urgent',
      'High',
      'Low, older',
      'Low, newer',
    ])
  })

  it('only lists tickets with the requested status', async () => {
    await submitWithPriority('Triaged', 'medium')
    await submitTicket(fakeEmbeddings, unreachableGenerator, 'Failed', 'Body')

    expect(
      (await listTickets('awaiting_review')).map((t) => t.subject),
    ).toEqual(['Triaged'])
    expect((await listTickets('triage_failed')).map((t) => t.subject)).toEqual([
      'Failed',
    ])
  })
})

describe('reviewing a ticket', () => {
  it('approves the draft as is when no edited reply is given', async () => {
    const { id } = await submitWithPriority('No water', 'high')

    const ticket = await approveTicket(id)

    expect(ticket?.status).toBe('approved')
    expect(ticket?.finalReply).toBe(
      'Cuts must be announced 48 hours in advance [1].',
    )
    expect(ticket?.reviewedAt).toBeInstanceOf(Date)
  })

  it("approves with the agent's edited reply", async () => {
    const { id } = await submitWithPriority('No water', 'high')

    const ticket = await approveTicket(id, 'Edited reply.')

    expect(ticket?.finalReply).toBe('Edited reply.')
    expect(ticket?.draftReply).toBe(
      'Cuts must be announced 48 hours in advance [1].',
    )
  })

  it('rejects the draft and keeps the note', async () => {
    const { id } = await submitWithPriority('No water', 'high')

    const ticket = await rejectTicket(id, 'Wrong regulation cited.')

    expect(ticket?.status).toBe('rejected')
    expect(ticket?.reviewNote).toBe('Wrong regulation cited.')
    expect(ticket?.finalReply).toBeNull()
  })

  it('refuses to review a ticket that is no longer awaiting review', async () => {
    const { id } = await submitWithPriority('No water', 'high')
    await approveTicket(id)

    await expect(approveTicket(id)).rejects.toThrow(TicketStateError)
    await expect(rejectTicket(id)).rejects.toThrow(TicketStateError)
  })

  it('returns null for a ticket that does not exist', async () => {
    const missing = '00000000-0000-0000-0000-000000000000'

    expect(await approveTicket(missing)).toBeNull()
    expect(await rejectTicket(missing)).toBeNull()
  })
})
