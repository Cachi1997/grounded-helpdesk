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

export const AFFECTED_SCOPES = ['single_customer', 'area'] as const
export type AffectedScope = (typeof AFFECTED_SCOPES)[number]

// Ordered from most to least urgent; the review queue sorts by this order.
export const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

// What the model reads from the complaint. It reports facts, not a priority:
// narrow yes/no questions get more consistent answers than a judgment call.
export interface TriageFacts {
  serviceInterrupted: boolean
  affectedScope: AffectedScope
  healthOrSafetyRisk: boolean
}

export interface TriageResult {
  category: Category
  facts: TriageFacts
  reason: string
  reply: string
}

// Names of the rules below, stored with each ticket so anyone can see why it
// got its priority.
export type PriorityRule =
  | 'health_or_safety_risk'
  | 'area_outage'
  | 'customer_outage'
  | 'needs_action'
  | 'informational'

// The priority policy. The model never decides the priority: this function
// does, so the same facts always give the same result, and changing the
// policy means changing code that is tested, not rewording a prompt.
export function computePriority(
  category: Category,
  facts: TriageFacts,
): { priority: Priority; rule: PriorityRule } {
  if (facts.healthOrSafetyRisk) {
    return { priority: 'urgent', rule: 'health_or_safety_risk' }
  }
  if (facts.serviceInterrupted && facts.affectedScope === 'area') {
    return { priority: 'urgent', rule: 'area_outage' }
  }
  if (facts.serviceInterrupted) {
    return { priority: 'high', rule: 'customer_outage' }
  }
  if (category !== 'other') {
    return { priority: 'medium', rule: 'needs_action' }
  }
  return { priority: 'low', rule: 'informational' }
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
    '- "service_interrupted": true if the customer currently has no service, or it is so degraded it cannot be used. Otherwise false.',
    `- "affected_scope": "area" if the complaint says neighbours, a street or a neighbourhood are affected too. Otherwise "single_customer".`,
    '- "health_or_safety_risk": true only if the complaint describes a concrete risk to health or safety, such as a gas smell, contaminated water, exposed cables or flooding. Discomfort or inconvenience alone is false.',
    '- "reason": one sentence for the agent, in the same language as the complaint, explaining the category and the facts above.',
    '- "reply": the draft reply to the customer.',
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
// in a ```json block, add a sentence before it, or invent values. Anything that
// does not match the expected shape is rejected here, so bad data never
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

  const {
    category,
    service_interrupted,
    affected_scope,
    health_or_safety_risk,
    reason,
    reply,
  } = data as Record<string, unknown>

  if (!CATEGORIES.includes(category as Category)) {
    throw new Error(`Triage returned an unknown category: ${String(category)}`)
  }
  if (typeof service_interrupted !== 'boolean') {
    throw new Error('Triage response has no service_interrupted boolean')
  }
  if (!AFFECTED_SCOPES.includes(affected_scope as AffectedScope)) {
    throw new Error(
      `Triage returned an unknown affected_scope: ${String(affected_scope)}`,
    )
  }
  if (typeof health_or_safety_risk !== 'boolean') {
    throw new Error('Triage response has no health_or_safety_risk boolean')
  }
  if (typeof reason !== 'string' || reason.trim() === '') {
    throw new Error('Triage response has no reason')
  }
  if (typeof reply !== 'string' || reply.trim() === '') {
    throw new Error('Triage response has no reply')
  }

  return {
    category: category as Category,
    facts: {
      serviceInterrupted: service_interrupted,
      affectedScope: affected_scope as AffectedScope,
      healthOrSafetyRisk: health_or_safety_risk,
    },
    reason: reason.trim(),
    reply: reply.trim(),
  }
}
