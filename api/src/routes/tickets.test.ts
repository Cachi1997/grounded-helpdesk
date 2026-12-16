import Fastify, { type InjectOptions } from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import { createAgent, login } from '../services/auth.js'
import { processNextTicket } from '../services/triage-queue.js'
import type { EmbeddingProvider } from '../services/embeddings.js'
import type { TextGenerator } from '../services/generation.js'
import { addAuthentication, authRoutes } from './auth.js'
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

// The ticket routes with the same login check as the real app. inject() sends
// requests to it in memory, without opening a port. The fakes stand in for
// Voyage and Gemini when a test runs the worker's step by hand.
const app = Fastify()
addAuthentication(app)
app.register(authRoutes)
app.register(ticketRoutes)

// A logged-in agent's token, renewed before each test.
let token: string

// Sends a request as the logged-in agent.
function send(options: InjectOptions) {
  return app.inject({
    ...options,
    headers: { ...options.headers, authorization: `Bearer ${token}` },
  })
}

// Submits a complaint and runs the worker's step once, so the ticket is
// triaged and waiting for review.
async function createTicket(): Promise<string> {
  const response = await send({
    method: 'POST',
    url: '/tickets',
    payload: { subject: 'Wrong bill', body: 'I was charged twice.' },
  })
  await processNextTicket(fakeEmbeddings, fakeGenerator)
  return response.json().id
}

beforeAll(async () => {
  await app.ready()
})

beforeEach(async () => {
  await pool.query('TRUNCATE documents, tickets, agents CASCADE')
  await createAgent('ana@example.test', 'Ana', 'a long test password')
  token = (await login('ana@example.test', 'a long test password'))!.token
})

afterAll(async () => {
  await app.close()
  await pool.end()
})

describe('ticket routes', () => {
  it('lets anyone submit a complaint, answering only with its id', async () => {
    // No login: customers do not have accounts.
    const created = await app.inject({
      method: 'POST',
      url: '/tickets',
      payload: { subject: 'Wrong bill', body: 'I was charged twice.' },
    })

    expect(created.statusCode).toBe(201)
    // The draft and the triage stay internal until an agent approves a reply.
    expect(Object.keys(created.json())).toEqual(['id'])

    // Not triaged yet: that is the worker's job.
    const pending = await send({
      method: 'GET',
      url: `/tickets/${created.json().id}`,
    })
    expect(pending.json()).toMatchObject({
      status: 'pending_triage',
      category: null,
    })

    await processNextTicket(fakeEmbeddings, fakeGenerator)

    const queue = await send({ method: 'GET', url: '/tickets' })
    expect(queue.json().tickets).toMatchObject([
      {
        id: created.json().id,
        status: 'awaiting_review',
        category: 'billing',
        priority: 'medium',
      },
    ])
  })

  it('sends a ticket whose triage failed back to the worker', async () => {
    const id = await createTicket()
    await pool.query(
      "UPDATE tickets SET status = 'triage_failed', error_message = 'Gemini API error 503' WHERE id = $1",
      [id],
    )

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/retry-triage`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      status: 'pending_triage',
      triageAttempts: 0,
      errorMessage: null,
    })
  })

  it('returns 409 when retrying the triage of a ticket that did not fail', async () => {
    const id = await createTicket()

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/retry-triage`,
    })

    expect(response.statusCode).toBe(409)
  })

  it.each([
    ['GET', '/tickets'],
    ['GET', '/tickets/00000000-0000-0000-0000-000000000000'],
    ['POST', '/tickets/00000000-0000-0000-0000-000000000000/approve'],
    ['POST', '/tickets/00000000-0000-0000-0000-000000000000/close'],
    ['POST', '/tickets/00000000-0000-0000-0000-000000000000/reopen'],
    ['POST', '/tickets/00000000-0000-0000-0000-000000000000/priority'],
  ] as const)('requires a logged-in agent for %s %s', async (method, url) => {
    const response = await app.inject({ method, url })

    expect(response.statusCode).toBe(401)
  })

  it('rejects a token that is not a valid session', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/tickets',
      headers: { authorization: 'Bearer made-up-token' },
    })

    expect(response.statusCode).toBe(401)
  })

  it('rejects a complaint without a body', async () => {
    const response = await send({
      method: 'POST',
      url: '/tickets',
      payload: { subject: 'Wrong bill' },
    })

    expect(response.statusCode).toBe(400)
  })

  it('rejects an id that is not a UUID', async () => {
    const response = await send({ method: 'GET', url: '/tickets/123' })

    expect(response.statusCode).toBe(400)
  })

  it('returns 404 for a ticket that does not exist', async () => {
    const response = await send({
      method: 'GET',
      url: '/tickets/00000000-0000-0000-0000-000000000000',
    })

    expect(response.statusCode).toBe(404)
  })

  it('approves without a body, using the draft', async () => {
    const id = await createTicket()

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/approve`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({
      finalReply: 'We will review your bill.',
      reviewedBy: 'Ana',
    })
  })

  it('returns 409 when approving a ticket twice', async () => {
    const id = await createTicket()
    await send({ method: 'POST', url: `/tickets/${id}/approve` })

    const second = await send({
      method: 'POST',
      url: `/tickets/${id}/approve`,
    })

    expect(second.statusCode).toBe(409)
  })

  it('lets an agent change the priority with a note', async () => {
    const id = await createTicket()

    const response = await send({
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

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/priority`,
      payload: { priority: 'urgent' },
    })

    expect(response.statusCode).toBe(400)
  })

  it('closes a ticket with a reason from the list', async () => {
    const id = await createTicket()

    const response = await send({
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

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/close`,
      payload,
    })

    expect(response.statusCode).toBe(400)
  })

  it('reopens a closed ticket', async () => {
    const id = await createTicket()
    await send({
      method: 'POST',
      url: `/tickets/${id}/close`,
      payload: { reason: 'duplicate' },
    })

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/reopen`,
    })

    expect(response.statusCode).toBe(200)
    expect(response.json().status).toBe('awaiting_review')
  })

  it('returns 409 when reopening a ticket that is not closed', async () => {
    const id = await createTicket()

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/reopen`,
    })

    expect(response.statusCode).toBe(409)
  })

  it('rejects a priority that is not on the list', async () => {
    const id = await createTicket()

    const response = await send({
      method: 'POST',
      url: `/tickets/${id}/priority`,
      payload: { priority: 'critical', note: 'Very bad.' },
    })

    expect(response.statusCode).toBe(400)
  })
})
