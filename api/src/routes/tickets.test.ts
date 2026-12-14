import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import type { EmbeddingProvider } from '../services/embeddings.js'
import type { TextGenerator } from '../services/generation.js'
import { ticketRoutes } from './tickets.js'

const fakeEmbeddings: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => Array(1024).fill(0.1))
  },
}

const fakeGenerator: TextGenerator = {
  model: 'fake-text-model',
  async generate() {
    return JSON.stringify({
      category: 'billing',
      service_interrupted: false,
      affected_scope: 'single_customer',
      health_or_safety_risk: false,
      reason: 'The customer disputes a charge.',
      reply: 'We will review your bill.',
    })
  },
}

// Only the ticket routes, with fakes. inject() sends requests to it in memory,
// without opening a port.
const app = Fastify()
app.register(ticketRoutes, { voyage: fakeEmbeddings, generator: fakeGenerator })

async function createTicket(): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/tickets',
    payload: { subject: 'Wrong bill', body: 'I was charged twice.' },
  })
  return response.json().id
}

beforeAll(async () => {
  await app.ready()
})

beforeEach(async () => {
  await pool.query('TRUNCATE documents, tickets CASCADE')
})

afterAll(async () => {
  await app.close()
  await pool.end()
})

describe('ticket routes', () => {
  it('creates a ticket and shows it in the review queue', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/tickets',
      payload: { subject: 'Wrong bill', body: 'I was charged twice.' },
    })

    expect(created.statusCode).toBe(201)
    expect(created.json()).toMatchObject({
      status: 'awaiting_review',
      category: 'billing',
      priority: 'medium',
    })

    const queue = await app.inject({ method: 'GET', url: '/tickets' })
    expect(queue.json().tickets.map((t: { id: string }) => t.id)).toEqual([
      created.json().id,
    ])
  })

  it('rejects a complaint without a body', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/tickets',
      payload: { subject: 'Wrong bill' },
    })

    expect(response.statusCode).toBe(400)
  })

  it('rejects an id that is not a UUID', async () => {
    const response = await app.inject({ method: 'GET', url: '/tickets/123' })

    expect(response.statusCode).toBe(400)
  })

  it('returns 404 for a ticket that does not exist', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/tickets/00000000-0000-0000-0000-000000000000',
    })

    expect(response.statusCode).toBe(404)
  })

  it('approves without a body, using the draft', async () => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/approve`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json().finalReply).toBe('We will review your bill.')
  })

  it('returns 409 when approving a ticket twice', async () => {
    const id = await createTicket()
    await app.inject({ method: 'POST', url: `/tickets/${id}/approve` })

    const second = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/approve`,
    })

    expect(second.statusCode).toBe(409)
  })

  it('lets an agent change the priority with a note', async () => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/priority`,
      payload: { priority: 'urgent', note: 'Charged twice to a hospital.' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      priority: 'urgent',
      suggestedPriority: 'medium',
    })
  })

  it('requires a note to change the priority', async () => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/priority`,
      payload: { priority: 'urgent' },
    })

    expect(response.statusCode).toBe(400)
  })

  it('closes a ticket with a reason from the list', async () => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/close`,
      payload: { reason: 'spam' },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      status: 'closed',
      closeReason: 'spam',
    })
  })

  it.each([
    ['without a reason', {}],
    ['with a reason not on the list', { reason: 'boring' }],
  ])('refuses to close a ticket %s', async (_case, payload) => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/close`,
      payload,
    })

    expect(response.statusCode).toBe(400)
  })

  it('reopens a closed ticket', async () => {
    const id = await createTicket()
    await app.inject({
      method: 'POST',
      url: `/tickets/${id}/close`,
      payload: { reason: 'duplicate' },
    })

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/reopen`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json().status).toBe('awaiting_review')
  })

  it('returns 409 when reopening a ticket that is not closed', async () => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/reopen`,
    })

    expect(response.statusCode).toBe(409)
  })

  it('rejects a priority that is not on the list', async () => {
    const id = await createTicket()

    const response = await app.inject({
      method: 'POST',
      url: `/tickets/${id}/priority`,
      payload: { priority: 'critical', note: 'Very bad.' },
    })

    expect(response.statusCode).toBe(400)
  })
})
