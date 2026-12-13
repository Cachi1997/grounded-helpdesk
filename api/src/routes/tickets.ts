import type { FastifyPluginAsync } from 'fastify'
import type { EmbeddingProvider } from '../services/embeddings.js'
import type { TextGenerator } from '../services/generation.js'
import {
  approveTicket,
  changePriority,
  getTicket,
  listTickets,
  rejectTicket,
  STATUSES,
  submitTicket,
  TicketStateError,
  type TicketStatus,
} from '../services/tickets.js'
import { PRIORITIES, type Priority } from '../services/triage.js'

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
  fastify.post<{ Body: { subject: string; body: string } }>(
    '/tickets',
    {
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
      return reply.code(201).send(ticket)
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
    async (req, reply) => {
      try {
        const ticket = await changePriority(
          req.params.id,
          req.body.priority,
          req.body.note,
        )
        if (!ticket) return reply.code(404).send({ error: 'Ticket not found' })
        return ticket
      } catch (error) {
        if (error instanceof TicketStateError) {
          return reply.code(409).send({ error: error.message })
        }
        throw error
      }
    },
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
    async (req, reply) => {
      try {
        const ticket = await approveTicket(req.params.id, req.body?.reply)
        if (!ticket) return reply.code(404).send({ error: 'Ticket not found' })
        return ticket
      } catch (error) {
        if (error instanceof TicketStateError) {
          return reply.code(409).send({ error: error.message })
        }
        throw error
      }
    },
  )

  fastify.post<{ Params: { id: string }; Body: { note?: string } }>(
    '/tickets/:id/reject',
    {
      schema: {
        params: idParams,
        body: {
          // The body is optional: the note is not required.
          type: ['object', 'null'],
          properties: { note: { type: 'string', minLength: 1 } },
        },
      },
    },
    async (req, reply) => {
      try {
        const ticket = await rejectTicket(req.params.id, req.body?.note)
        if (!ticket) return reply.code(404).send({ error: 'Ticket not found' })
        return ticket
      } catch (error) {
        if (error instanceof TicketStateError) {
          return reply.code(409).send({ error: error.message })
        }
        throw error
      }
    },
  )
}
