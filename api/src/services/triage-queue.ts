// The triage queue. There is no separate queue system: the tickets table is
// the queue. A ticket with status 'pending_triage' is a job waiting to run.
//
// The worker (api/src/worker.ts) calls processNextTicket() in a loop. Each
// call takes one due ticket, triages it with Voyage and Gemini, and either
// leaves it 'awaiting_review' or schedules another attempt.

import { pool } from '../db.js'
import { MAX_DISTANCE } from './answering.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { searchChunks } from './retrieval.js'
import { getTicket, type Ticket } from './tickets.js'
import {
  buildTriagePrompt,
  computePriority,
  parseTriageResult,
} from './triage.js'

// How long to wait before each retry. Gemini's free tier fails now and then
// with a 503 or a rate limit that clears in a minute or two, so the first
// retry is soon and the later ones further apart. After the last one the
// ticket is 'triage_failed' and an agent sees it.
export const RETRY_DELAYS_MINUTES = [1, 5, 15]
export const MAX_TRIAGE_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1

// How long a worker may hold a ticket. A triage takes about 10 seconds, so 5
// minutes only runs out if the worker crashed or hung; then another worker
// can take the ticket.
export const LOCK_MINUTES = 5

// Takes the pending ticket that has waited longest, or returns null if none
// is due.
//
// FOR UPDATE SKIP LOCKED is what lets several workers share the queue: each
// one locks the row it picks, and the others skip locked rows instead of
// waiting for them or taking the same one. That lock only lasts for this one
// statement; locked_until is what keeps other workers away while the triage
// runs.
export async function claimNextTicket(): Promise<Ticket | null> {
  const result = await pool.query(
    `UPDATE tickets
     SET locked_until = now() + make_interval(mins => $1),
         triage_attempts = triage_attempts + 1,
         updated_at = now()
     WHERE id = (
       SELECT id FROM tickets
       WHERE status = 'pending_triage'
         AND next_attempt_at <= now()
         AND (locked_until IS NULL OR locked_until < now())
       ORDER BY next_attempt_at
       LIMIT 1
       FOR UPDATE SKIP LOCKED
     )
     RETURNING id`,
    [LOCK_MINUTES],
  )
  return result.rows.length > 0 ? getTicket(result.rows[0].id) : null
}

// Classifies the ticket, computes its priority and drafts the reply. Throws if
// Voyage or Gemini fail, or if the model's answer is not valid.
async function triage(
  voyage: EmbeddingProvider,
  generator: TextGenerator,
  ticket: Ticket,
): Promise<void> {
  const chunks = (
    await searchChunks(voyage, `${ticket.subject}\n${ticket.body}`)
  ).filter((chunk) => chunk.distance <= MAX_DISTANCE)
  const response = await generator.generate(
    buildTriagePrompt(ticket.subject, ticket.body, chunks),
  )
  const triage = parseTriageResult(response)
  const { priority, rule } = computePriority(triage.category, triage.facts)

  await pool.query(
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
         error_message = NULL,
         locked_until = NULL,
         updated_at = now()
     WHERE id = $1 AND status = 'pending_triage'`,
    [
      ticket.id,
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
}

// After a failed attempt: tries again later, or gives up after the last one.
// Either way the error is kept, so an agent can see what went wrong.
async function scheduleRetry(ticket: Ticket, error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error)

  if (ticket.triageAttempts >= MAX_TRIAGE_ATTEMPTS) {
    await pool.query(
      `UPDATE tickets
       SET status = 'triage_failed',
           error_message = $2,
           locked_until = NULL,
           updated_at = now()
       WHERE id = $1`,
      [ticket.id, message],
    )
    return
  }

  // triageAttempts already counts this attempt: after the 1st failure wait
  // RETRY_DELAYS_MINUTES[0], after the 2nd [1], and so on.
  const delay = RETRY_DELAYS_MINUTES[ticket.triageAttempts - 1]
  await pool.query(
    `UPDATE tickets
     SET next_attempt_at = now() + make_interval(mins => $2),
         error_message = $3,
         locked_until = NULL,
         updated_at = now()
     WHERE id = $1`,
    [ticket.id, delay, message],
  )
}

// One step of the worker: takes the next due ticket and triages it. Returns
// the ticket as it ended up, or null if there was nothing to do.
export async function processNextTicket(
  voyage: EmbeddingProvider,
  generator: TextGenerator,
): Promise<Ticket | null> {
  const ticket = await claimNextTicket()
  if (!ticket) return null

  try {
    await triage(voyage, generator, ticket)
  } catch (error) {
    await scheduleRetry(ticket, error)
  }
  return getTicket(ticket.id)
}
