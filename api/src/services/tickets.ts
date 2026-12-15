import { pool } from '../db.js'
import { MAX_DISTANCE } from './answering.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { searchChunks, type SearchResult } from './retrieval.js'
import {
  buildTriagePrompt,
  computePriority,
  parseTriageResult,
  PRIORITIES,
  type AffectedScope,
  type Category,
  type Priority,
  type PriorityRule,
} from './triage.js'

export const STATUSES = [
  'pending_triage',
  'triage_failed',
  'awaiting_review',
  'approved',
  'closed',
] as const
export type TicketStatus = (typeof STATUSES)[number]

// Why a ticket was closed without a reply. A draft the agent does not like is
// edited and approved instead: closing is only for complaints that need no
// answer. Must match the CHECK constraint in the migrations.
export const CLOSE_REASONS = ['duplicate', 'spam', 'not_our_service'] as const
export type CloseReason = (typeof CLOSE_REASONS)[number]

export interface Ticket {
  id: string
  subject: string
  body: string
  status: TicketStatus
  category: Category | null
  // Facts the model read from the complaint.
  serviceInterrupted: boolean | null
  affectedScope: AffectedScope | null
  healthOrSafetyRisk: boolean | null
  // What the rules computed from those facts, and which rule applied.
  suggestedPriority: Priority | null
  priorityRule: PriorityRule | null
  // The priority the queue uses. Starts as the suggestion; an agent can change
  // it, explaining why in priorityNote.
  priority: Priority | null
  priorityNote: string | null
  // Name of the agent who changed the priority, if one did.
  priorityChangedBy: string | null
  triageReason: string | null
  draftReply: string | null
  sources: SearchResult[]
  finalReply: string | null
  closeReason: CloseReason | null
  reviewNote: string | null
  errorMessage: string | null
  createdAt: Date
  reviewedAt: Date | null
  // Name of the agent who approved or closed the ticket.
  reviewedBy: string | null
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
    serviceInterrupted: row.service_interrupted,
    affectedScope: row.affected_scope,
    healthOrSafetyRisk: row.health_or_safety_risk,
    suggestedPriority: row.suggested_priority,
    priorityRule: row.priority_rule,
    priority: row.priority,
    priorityNote: row.priority_note,
    priorityChangedBy: row.priority_changed_by_name ?? null,
    triageReason: row.triage_reason,
    draftReply: row.draft_reply,
    sources: row.sources,
    finalReply: row.final_reply,
    closeReason: row.close_reason,
    reviewNote: row.review_note,
    errorMessage: row.error_message,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by_name ?? null,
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
    const { priority, rule } = computePriority(triage.category, triage.facts)

    const updated = await pool.query(
      `UPDATE tickets
       SET status = 'awaiting_review',
           category = $2,
           service_interrupted = $3,
           affected_scope = $4,
           health_or_safety_risk = $5,
           suggested_priority = $6,
           priority = $6,
           priority_rule = $7,
           triage_reason = $8,
           draft_reply = $9,
           sources = $10,
           updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        triage.category,
        triage.facts.serviceInterrupted,
        triage.facts.affectedScope,
        triage.facts.healthOrSafetyRisk,
        priority,
        rule,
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

// Every read brings the names of the agents involved along with the ticket.
const SELECT_TICKETS = `
  SELECT tickets.*,
         reviewer.name AS reviewed_by_name,
         priority_changer.name AS priority_changed_by_name
  FROM tickets
  LEFT JOIN agents reviewer ON reviewer.id = tickets.reviewed_by
  LEFT JOIN agents priority_changer
    ON priority_changer.id = tickets.priority_changed_by`

export async function getTicket(id: string): Promise<Ticket | null> {
  const result = await pool.query(`${SELECT_TICKETS} WHERE tickets.id = $1`, [
    id,
  ])
  return result.rows.length > 0 ? toTicket(result.rows[0]) : null
}

// The review queue: most urgent first and, within the same priority, the
// oldest first, so nobody waits behind newer complaints.
export async function listTickets(status: TicketStatus): Promise<Ticket[]> {
  const result = await pool.query(
    `${SELECT_TICKETS}
     WHERE status = $1
     ORDER BY array_position($2::text[], priority), created_at`,
    [status, PRIORITIES],
  )
  return result.rows.map(toTicket)
}

// Approves the draft as is, or with the agent's edited text.
export async function approveTicket(
  id: string,
  agentId: string,
  editedReply?: string,
): Promise<Ticket | null> {
  // The status check is part of the UPDATE itself, so two agents approving the
  // same ticket at the same moment cannot both succeed.
  const result = await pool.query(
    `UPDATE tickets
     SET status = 'approved',
         final_reply = COALESCE($3, draft_reply),
         reviewed_by = $2,
         reviewed_at = now(),
         updated_at = now()
     WHERE id = $1 AND status = 'awaiting_review'`,
    [id, agentId, editedReply ?? null],
  )
  if (result.rowCount) return getTicket(id)
  return explainReviewFailure(id)
}

// Closes a ticket without replying to the customer, for a reason from a fixed
// list so closures can be counted later.
export async function closeTicket(
  id: string,
  agentId: string,
  reason: CloseReason,
  note?: string,
): Promise<Ticket | null> {
  const result = await pool.query(
    `UPDATE tickets
     SET status = 'closed',
         close_reason = $3,
         review_note = $4,
         reviewed_by = $2,
         reviewed_at = now(),
         updated_at = now()
     WHERE id = $1 AND status = 'awaiting_review'`,
    [id, agentId, reason, note ?? null],
  )
  if (result.rowCount) return getTicket(id)
  return explainReviewFailure(id)
}

// Undoes a closure made by mistake: the ticket goes back to the queue with its
// draft and priority as they were. Approved tickets cannot be reopened, since
// their reply may already have reached the customer.
export async function reopenTicket(id: string): Promise<Ticket | null> {
  const result = await pool.query(
    `UPDATE tickets
     SET status = 'awaiting_review',
         close_reason = NULL,
         review_note = NULL,
         reviewed_by = NULL,
         reviewed_at = NULL,
         updated_at = now()
     WHERE id = $1 AND status = 'closed'`,
    [id],
  )
  if (result.rowCount) return getTicket(id)
  return explainStateFailure(id, 'only closed tickets can be reopened')
}

// Lets an agent override the computed priority, for example when they know
// something the complaint did not say. The note is required so every override
// leaves a reason; the suggested priority and its rule are kept for audit.
export async function changePriority(
  id: string,
  agentId: string,
  priority: Priority,
  note: string,
): Promise<Ticket | null> {
  const result = await pool.query(
    `UPDATE tickets
     SET priority = $3,
         priority_note = $4,
         priority_changed_by = $2,
         updated_at = now()
     WHERE id = $1 AND status = 'awaiting_review'`,
    [id, agentId, priority, note],
  )
  if (result.rowCount) return getTicket(id)
  return explainReviewFailure(id)
}

function explainReviewFailure(id: string): Promise<null> {
  return explainStateFailure(id, 'only tickets awaiting review can be reviewed')
}

// The UPDATE matched nothing: either the ticket does not exist (null, which
// the route turns into 404) or it is in the wrong status for that action
// (TicketStateError, which becomes 409).
async function explainStateFailure(id: string, rule: string): Promise<null> {
  const existing = await getTicket(id)
  if (!existing) return null
  throw new TicketStateError(`Ticket is ${existing.status}; ${rule}`)
}
