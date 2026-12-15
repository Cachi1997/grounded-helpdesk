import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import { createAgent } from './auth.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { ingestDocument } from './ingestion.js'
import {
  approveTicket,
  changePriority,
  closeTicket,
  getTicket,
  listTickets,
  reopenTicket,
  submitTicket,
  TicketStateError,
} from './tickets.js'

const fakeEmbeddings: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => Array(1024).fill(0.1))
  },
}

// What a well-behaved model would return: one customer without service.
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

// Facts that the priority rules turn into each priority.
const factsFor = {
  urgent: { health_or_safety_risk: true },
  high: { service_interrupted: true },
  medium: { category: 'billing', service_interrupted: false },
  low: { category: 'other', service_interrupted: false },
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

async function submitWithPriority(
  subject: string,
  priority: keyof typeof factsFor,
) {
  return submitTicket(
    fakeEmbeddings,
    generatorReplying(triageJson(factsFor[priority])),
    subject,
    'Complaint body',
  )
}

// The agent who reviews tickets in these tests.
let agentId: string

beforeEach(async () => {
  await pool.query('TRUNCATE documents, tickets, agents CASCADE')
  agentId = (
    await createAgent('ana@example.test', 'Ana', 'a long test password')
  ).id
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
      serviceInterrupted: true,
      affectedScope: 'single_customer',
      healthOrSafetyRisk: false,
      suggestedPriority: 'high',
      priorityRule: 'customer_outage',
      priority: 'high',
      priorityNote: null,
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

    const ticket = await approveTicket(id, agentId)

    expect(ticket?.status).toBe('approved')
    expect(ticket?.finalReply).toBe(
      'Cuts must be announced 48 hours in advance [1].',
    )
    expect(ticket?.reviewedAt).toBeInstanceOf(Date)
    expect(ticket?.reviewedBy).toBe('Ana')
  })

  it("approves with the agent's edited reply", async () => {
    const { id } = await submitWithPriority('No water', 'high')

    const ticket = await approveTicket(id, agentId, 'Edited reply.')

    expect(ticket?.finalReply).toBe('Edited reply.')
    expect(ticket?.draftReply).toBe(
      'Cuts must be announced 48 hours in advance [1].',
    )
  })

  it('closes a ticket without a reply, keeping the reason and the note', async () => {
    const { id } = await submitWithPriority('No water', 'high')

    const ticket = await closeTicket(
      id,
      agentId,
      'duplicate',
      'Same as yesterday.',
    )

    expect(ticket?.status).toBe('closed')
    expect(ticket?.closeReason).toBe('duplicate')
    expect(ticket?.reviewNote).toBe('Same as yesterday.')
    expect(ticket?.finalReply).toBeNull()
    expect(ticket?.reviewedAt).toBeInstanceOf(Date)
    expect(ticket?.reviewedBy).toBe('Ana')
  })

  it('refuses to review a ticket that is no longer awaiting review', async () => {
    const { id } = await submitWithPriority('No water', 'high')
    await approveTicket(id, agentId)

    await expect(approveTicket(id, agentId)).rejects.toThrow(TicketStateError)
    await expect(closeTicket(id, agentId, 'spam')).rejects.toThrow(
      TicketStateError,
    )
  })

  it('returns null for a ticket that does not exist', async () => {
    const missing = '00000000-0000-0000-0000-000000000000'

    expect(await approveTicket(missing, agentId)).toBeNull()
    expect(await closeTicket(missing, agentId, 'spam')).toBeNull()
    expect(await reopenTicket(missing)).toBeNull()
  })
})

describe('reopenTicket', () => {
  it('puts a closed ticket back in the review queue', async () => {
    const { id } = await submitWithPriority('No water', 'high')
    await closeTicket(id, agentId, 'not_our_service', 'Closed by mistake.')

    const ticket = await reopenTicket(id)

    expect(ticket).toMatchObject({
      status: 'awaiting_review',
      closeReason: null,
      reviewNote: null,
      reviewedAt: null,
      reviewedBy: null,
      priority: 'high',
      draftReply: 'Cuts must be announced 48 hours in advance [1].',
    })
    expect((await listTickets('awaiting_review')).map((t) => t.id)).toEqual([
      id,
    ])
  })

  it('only reopens closed tickets', async () => {
    const waiting = await submitWithPriority('Waiting', 'high')
    const approved = await submitWithPriority('Approved', 'high')
    await approveTicket(approved.id, agentId)

    // An approved reply may already have reached the customer.
    await expect(reopenTicket(waiting.id)).rejects.toThrow(TicketStateError)
    await expect(reopenTicket(approved.id)).rejects.toThrow(TicketStateError)
  })
})

describe('changePriority', () => {
  it('overrides the priority and keeps the suggestion for audit', async () => {
    const { id } = await submitWithPriority('No water', 'high')

    const ticket = await changePriority(
      id,
      agentId,
      'urgent',
      'The address is a hospital.',
    )

    expect(ticket).toMatchObject({
      priority: 'urgent',
      priorityNote: 'The address is a hospital.',
      priorityChangedBy: 'Ana',
      suggestedPriority: 'high',
      priorityRule: 'customer_outage',
    })
  })

  it('moves the ticket to its new place in the queue', async () => {
    await submitWithPriority('First high', 'high')
    const { id } = await submitWithPriority('Second high', 'high')

    await changePriority(
      id,
      agentId,
      'urgent',
      'Reported by several neighbours.',
    )

    expect(
      (await listTickets('awaiting_review')).map((t) => t.subject),
    ).toEqual(['Second high', 'First high'])
  })

  it('refuses to change a ticket that was already reviewed', async () => {
    const { id } = await submitWithPriority('No water', 'high')
    await approveTicket(id, agentId)

    await expect(
      changePriority(id, agentId, 'low', 'Too late.'),
    ).rejects.toThrow(TicketStateError)
  })
})
