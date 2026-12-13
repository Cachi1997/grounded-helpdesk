import { pool } from '../db.js'
import { MAX_DISTANCE } from './answering.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { searchChunks, type SearchResult } from './retrieval.js'
import {
  buildTriagePrompt,
  parseTriageResult,
  PRIORITIES,
  type Category,
  type Priority,
} from './triage.js'

export const STATUSES = [
  'pending_triage',
  'triage_failed',
  'awaiting_review',
  'approved',
  'rejected',
] as const
export type TicketStatus = (typeof STATUSES)[number]

export interface Ticket {
  id: string
  subject: string
  body: string
  status: TicketStatus
  category: Category | null
  priority: Priority | null
  triageReason: string | null
  draftReply: string | null
  sources: SearchResult[]
  finalReply: string | null
  reviewNote: string | null
  errorMessage: string | null
  createdAt: Date
  reviewedAt: Date | null
}

// Thrown when a review action does not fit the ticket's current status, for
// example approving a ticket that was already approved.
export class TicketStateError extends Error {}

function toTicket(row: Record<string, any>): Ticket {
  return {
    id: row.id,
    subject: row.subject,
    body: row.body,
    status: row.status,
    category: row.category,
    priority: row.priority,
    triageReason: row.triage_reason,
    draftReply: row.draft_reply,
    sources: row.sources,
    finalReply: row.final_reply,
    reviewNote: row.review_note,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  }
}

export async function submitTicket(
  voyage: EmbeddingProvider,
  generator: TextGenerator,
  subject: string,
  body: string,
): Promise<Ticket> {
  // The complaint is stored before any call to an external service, so it is
  // never lost if Voyage or Gemini fail.
  const inserted = await pool.query(
    'INSERT INTO tickets (subject, body) VALUES ($1, $2) RETURNING id',
    [subject, body],
  )
  const id: string = inserted.rows[0].id

  try {
    const chunks = (await searchChunks(voyage, `${subject}\n${body}`)).filter(
      (chunk) => chunk.distance <= MAX_DISTANCE,
    )
    const response = await generator.generate(
      buildTriagePrompt(subject, body, chunks),
    )
    const triage = parseTriageResult(response)

    const updated = await pool.query(
      `UPDATE tickets
       SET status = 'awaiting_review',
           category = $2,
           priority = $3,
           triage_reason = $4,
           draft_reply = $5,
           sources = $6,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        triage.category,
        triage.priority,
        triage.reason,
        triage.reply,
        JSON.stringify(chunks),
      ],
    )
    return toTicket(updated.rows[0])
  } catch (error) {
    // Not rethrown on purpose: receiving the complaint succeeded, only the
    // automatic triage did not. The ticket is kept with the reason, and an
    // agent can find it with GET /tickets?status=triage_failed.
    const message = error instanceof Error ? error.message : String(error)
    const updated = await pool.query(
      `UPDATE tickets
       SET status = 'triage_failed', error_message = $2, updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [id, message],
    )
    return toTicket(updated.rows[0])
  }
}

export async function getTicket(id: string): Promise<Ticket | null> {
  const result = await pool.query('SELECT * FROM tickets WHERE id = $1', [id])
  return result.rows.length > 0 ? toTicket(result.rows[0]) : null
}

// The review queue: most urgent first and, within the same priority, the
// oldest first, so nobody waits behind newer complaints.
export async function listTickets(status: TicketStatus): Promise<Ticket[]> {
  const result = await pool.query(
    `SELECT * FROM tickets
     WHERE status = $1
     ORDER BY array_position($2::text[], priority), created_at`,
    [status, PRIORITIES],
  )
  return result.rows.map(toTicket)
}

// Approves the draft as is, or with the agent's edited text.
export async function approveTicket(
  id: string,
  editedReply?: string,
): Promise<Ticket | null> {
  // The status check is part of the UPDATE itself, so two agents approving the
  // same ticket at the same moment cannot both succeed.
  const result = await pool.query(
    `UPDATE tickets
     SET status = 'approved',
         final_reply = COALESCE($2, draft_reply),
         reviewed_at = now(),
         updated_at = now()
     WHERE id = $1 AND status = 'awaiting_review'
     RETURNING *`,
    [id, editedReply ?? null],
  )
  if (result.rows.length > 0) return toTicket(result.rows[0])
  return explainReviewFailure(id)
}

// Rejects the draft. The agent will handle the complaint by hand.
export async function rejectTicket(
  id: string,
  note?: string,
): Promise<Ticket | null> {
  const result = await pool.query(
    `UPDATE tickets
     SET status = 'rejected',
         review_note = $2,
         reviewed_at = now(),
         updated_at = now()
     WHERE id = $1 AND status = 'awaiting_review'
     RETURNING *`,
    [id, note ?? null],
  )
  if (result.rows.length > 0) return toTicket(result.rows[0])
  return explainReviewFailure(id)
}

// The UPDATE matched nothing: either the ticket does not exist (null, which
// the route turns into 404) or it is not awaiting review (TicketStateError,
// which becomes 409).
async function explainReviewFailure(id: string): Promise<null> {
  const existing = await getTicket(id)
  if (!existing) return null
  throw new TicketStateError(
    `Ticket is ${existing.status}; only tickets awaiting review can be reviewed`,
  )
}
