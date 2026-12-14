import type {
  Category,
  CloseReason,
  Priority,
  PriorityRule,
  TicketStatus,
} from './types'

export const STATUS_LABELS: Record<TicketStatus, string> = {
  awaiting_review: 'To review',
  approved: 'Approved',
  closed: 'Closed',
  triage_failed: 'Triage failed',
  pending_triage: 'Triaging',
}

export const CLOSE_REASON_LABELS: Record<CloseReason, string> = {
  duplicate: 'Duplicate',
  spam: 'Spam',
  not_our_service: 'Not our service',
}

export const CATEGORY_LABELS: Record<Category, string> = {
  service_outage: 'Service outage',
  billing: 'Billing',
  water_quality: 'Water quality',
  connection_request: 'Connection request',
  damage_claim: 'Damage claim',
  other: 'Other',
}

export const PRIORITY_LABELS: Record<Priority, string> = {
  urgent: 'Urgent',
  high: 'High',
  medium: 'Medium',
  low: 'Low',
}

export const PRIORITY_STYLES: Record<Priority, string> = {
  urgent: 'bg-red-100 text-red-800 ring-red-200',
  high: 'bg-orange-100 text-orange-800 ring-orange-200',
  medium: 'bg-amber-50 text-amber-800 ring-amber-200',
  low: 'bg-slate-100 text-slate-700 ring-slate-200',
}

// Plain-language version of the rules in api/src/services/triage.ts.
export const RULE_LABELS: Record<PriorityRule, string> = {
  health_or_safety_risk: 'Risk to health or safety → urgent',
  area_outage: 'Service interrupted for a whole area → urgent',
  customer_outage: 'Service interrupted for one customer → high',
  needs_action: 'Needs action, no interruption → medium',
  informational: 'Informational → low',
}
