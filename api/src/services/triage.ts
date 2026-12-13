import type { SearchResult } from './retrieval.js'

// These lists must match the CHECK constraints of the tickets table.
export const CATEGORIES = [
  'service_outage',
  'billing',
  'water_quality',
  'connection_request',
  'damage_claim',
  'other',
] as const
export type Category = (typeof CATEGORIES)[number]

// Ordered from most to least urgent; the review queue sorts by this order.
export const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

export interface TriageResult {
  category: Category
  priority: Priority
  reason: string
  reply: string
}

export function buildTriagePrompt(
  subject: string,
  body: string,
  chunks: SearchResult[],
): string {
  const fragments =
    chunks.length > 0
      ? chunks.map((chunk, i) => `[${i + 1}] ${chunk.content}`).join('\n\n')
      : '(none)'

  return [
    'You triage complaints sent to a public utility and draft a reply for a human agent to review.',
    '',
    'Return ONLY a JSON object, with no text before or after it, with these fields:',
    `- "category": one of ${JSON.stringify(CATEGORIES)}`,
    `- "priority": one of ${JSON.stringify(PRIORITIES)}`,
    '- "reason": one sentence for the agent, in the same language as the complaint, explaining the category and priority.',
    '- "reply": the draft reply to the customer.',
    '',
    'Priority guide:',
    '- urgent: risk to health or safety, or an essential service down for a whole area.',
    "- high: the customer's own service is interrupted or seriously degraded.",
    '- medium: billing disputes, damage claims and other issues that need action but are not time-critical.',
    '- low: information requests and minor issues.',
    '',
    'Rules for the reply:',
    '- Write it in the same language as the complaint.',
    '- Base any rule, deadline or obligation ONLY on the fragments below, and cite them like [1].',
    '- If the fragments do not cover the issue, do not state any rule or deadline: acknowledge the complaint and say that an agent will follow up.',
    '- Do not promise compensation, refunds or dates that the fragments do not support.',
    '- Keep it brief and polite.',
    '',
    'FRAGMENTS:',
    fragments,
    '',
    `COMPLAINT SUBJECT: ${subject}`,
    'COMPLAINT:',
    body,
  ].join('\n')
}

// Models do not always follow formatting instructions: they may wrap the JSON
// in a ```json block, add a sentence before it, or invent a category. Anything
// that does not match the expected shape is rejected here, so bad data never
// reaches the review queue.
export function parseTriageResult(text: string): TriageResult {
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start === -1 || end < start) {
    throw new Error('Triage response contains no JSON object')
  }

  let data: unknown
  try {
    data = JSON.parse(text.slice(start, end + 1))
  } catch {
    throw new Error('Triage response is not valid JSON')
  }

  const { category, priority, reason, reply } = data as Record<string, unknown>

  if (!CATEGORIES.includes(category as Category)) {
    throw new Error(`Triage returned an unknown category: ${String(category)}`)
  }
  if (!PRIORITIES.includes(priority as Priority)) {
    throw new Error(`Triage returned an unknown priority: ${String(priority)}`)
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new Error('Triage response has no reason')
  }
  if (typeof reply !== 'string' || reply.trim() === '') {
    throw new Error('Triage response has no reply')
  }

  return {
    category: category as Category,
    priority: priority as Priority,
    reason: reason.trim(),
    reply: reply.trim(),
  }
}
