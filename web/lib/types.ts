// The shapes the API returns as JSON. They mirror api/src/services/*.ts; keep
// them in sync when the API changes.

export const STATUSES = [
  'awaiting_review',
  'approved',
  'closed',
  'triage_failed',
  'pending_triage',
] as const
export type TicketStatus = (typeof STATUSES)[number]

export const CLOSE_REASONS = ['duplicate', 'spam', 'not_our_service'] as const
export type CloseReason = (typeof CLOSE_REASONS)[number]

export const PRIORITIES = ['urgent', 'high', 'medium', 'low'] as const
export type Priority = (typeof PRIORITIES)[number]

export type Category =
  | 'service_outage'
  | 'billing'
  | 'water_quality'
  | 'connection_request'
  | 'damage_claim'
  | 'other'

export type AffectedScope = 'single_customer' | 'area'

export type PriorityRule =
  | 'health_or_safety_risk'
  | 'area_outage'
  | 'customer_outage'
  | 'needs_action'
  | 'informational'

export interface Source {
  content: string
  documentId: string
  chunkIndex: number
  distance: number
  // The reranker's score, 0 to 1. Missing on answers and drafts made before
  // the reranker, or when it failed and distance was used instead.
  relevance?: number
}

export interface Ticket {
  id: string
  subject: string
  body: string
  status: TicketStatus
  category: Category | null
  serviceInterrupted: boolean | null
  affectedScope: AffectedScope | null
  healthOrSafetyRisk: boolean | null
  suggestedPriority: Priority | null
  priorityRule: PriorityRule | null
  priority: Priority | null
  priorityNote: string | null
  priorityChangedBy: string | null
  triageReason: string | null
  draftReply: string | null
  sources: Source[]
  finalReply: string | null
  closeReason: CloseReason | null
  reviewNote: string | null
  errorMessage: string | null
  triageAttempts: number
  nextAttemptAt: string
  createdAt: string
  reviewedAt: string | null
  reviewedBy: string | null
}

export interface Agent {
  id: string
  email: string
  name: string
}

export interface Session {
  token: string
  agent: Agent
  expiresAt: string
}

export interface Answer {
  answer: string
  sources: Source[]
}

export type DocumentStatus = 'pending' | 'ready' | 'failed'

// A document and how far the worker got indexing it.
export interface Document {
  id: string
  title: string
  mimeType: string
  status: DocumentStatus
  errorMessage: string | null
  chunkCount: number
  indexedChunks: number
  indexAttempts: number
  nextAttemptAt: string
  createdAt: string
}
