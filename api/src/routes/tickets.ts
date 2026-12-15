import type { FastifyPluginAsync, FastifyReply } from 'fastify'
import type { EmbeddingProvider } from '../services/embeddings.js'
import type { TextGenerator } from '../services/generation.js'
import {
  approveTicket,
  changePriority,
  CLOSE_REASONS,
  closeTicket,
  getTicket,
  listTickets,
  reopenTicket,
  STATUSES,
  submitTicket,
  TicketStateError,
  type CloseReason,
  type Ticket,
  type TicketStatus,
} from '../services/tickets.js'
import { PRIORITIES, type Priority } from '../services/triage.js'
import { currentAgent } from './auth.js'

export interface TicketRoutesOptions {
  voyage: EmbeddingProvider
  generator: TextGenerator
}

const idParams = {
  type: 'object',
  required: ['id'],
  properties: { id: { type: 'string', format: 'uuid' } },
} as const

export const ticketRoutes: FastifyPluginAsync<TicketRoutesOptions> = async (
  fastify,
  { voyage, generator },
) => {
  // Receives a complaint, triages it and drafts a reply. Always 201: even if
  // the automatic triage fails, the complaint itself was received and stored.
  //
  // The only public ticket route: customers send complaints without an
  // account. It answers with the id alone, because the triage and the draft
  // are internal until an agent approves a reply.
  fastify.post<{ Body: { subject: string; body: string } }>(
    '/tickets',
    {
      config: { public: true },
      schema: {
        body: {
          type: 'object',
          required: ['subject', 'body'],
          properties: {
            subject: { type: 'string', minLength: 1 },
            body: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      const ticket = await submitTicket(
        voyage,
        generator,
        req.body.subject,
        req.body.body,
      )
      if (ticket.status === 'triage_failed') {
        req.log.warn(
          { ticketId: ticket.id, error: ticket.errorMessage },
          'ticket triage failed',
        )
      }
      return reply.code(201).send({ id: ticket.id })
    },
  )

  // The review queue. Defaults to the tickets waiting for a human.
  fastify.get<{ Querystring: { status?: TicketStatus } }>(
    '/tickets',
    {
      schema: {
        querystring: {
          type: 'object',
          properties: { status: { type: 'string', enum: STATUSES } },
        },
      },
    },
    async (req) => ({
      tickets: await listTickets(req.query.status ?? 'awaiting_review'),
    }),
  )

  fastify.get<{ Params: { id: string } }>(
    '/tickets/:id',
    { schema: { params: idParams } },
    async (req, reply) => {
      const ticket = await getTicket(req.params.id)
      if (!ticket) return reply.code(404).send({ error: 'Ticket not found' })
      return ticket
    },
  )

  // Overrides the computed priority. The note is required so every change
  // leaves a reason.
  fastify.post<{
    Params: { id: string }
    Body: { priority: Priority; note: string }
  }>(
    '/tickets/:id/priority',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['priority', 'note'],
          properties: {
            priority: { type: 'string', enum: PRIORITIES },
            note: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (req, reply) =>
      respond(reply, () =>
        changePriority(
          req.params.id,
          currentAgent(req).id,
          req.body.priority,
          req.body.note,
        ),
      ),
  )

  // Approves the draft. Sending { "reply": "..." } replaces it with the
  // agent's edited version.
  fastify.post<{ Params: { id: string }; Body: { reply?: string } }>(
    '/tickets/:id/approve',
    {
      schema: {
        params: idParams,
        body: {
          // The body is optional: without one, the draft is approved as is.
          type: ['object', 'null'],
          properties: { reply: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) =>
      respond(reply, () =>
        approveTicket(req.params.id, currentAgent(req).id, req.body?.reply),
      ),
  )

  // Closes a ticket without replying. The reason is required and must be on
  // the list; the note is optional.
  fastify.post<{
    Params: { id: string }
    Body: { reason: CloseReason; note?: string }
  }>(
    '/tickets/:id/close',
    {
      schema: {
        params: idParams,
        body: {
          type: 'object',
          required: ['reason'],
          properties: {
            reason: { type: 'string', enum: CLOSE_REASONS },
            note: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (req, reply) =>
      respond(reply, () =>
        closeTicket(
          req.params.id,
          currentAgent(req).id,
          req.body.reason,
          req.body.note,
        ),
      ),
  )

  // Puts a ticket closed by mistake back in the review queue.
  fastify.post<{ Params: { id: string } }>(
    '/tickets/:id/reopen',
    { schema: { params: idParams } },
    async (req, reply) => respond(reply, () => reopenTicket(req.params.id)),
  )
}

// Turns the result of a ticket action into a response: null means the ticket
// does not exist (404), and a TicketStateError means the action does not fit
// its current status (409).
async function respond(
  reply: FastifyReply,
  action: () => Promise<Ticket | null>,
) {
  try {
    const ticket = await action()
    if (!ticket) return reply.code(404).send({ error: 'Ticket not found' })
    return ticket
  } catch (error) {
    if (error instanceof TicketStateError) {
      return reply.code(409).send({ error: error.message })
    }
    throw error
  }
}
