import Link from 'next/link'
import { notFound } from 'next/navigation'
import { Suspense } from 'react'
import { AutoRefresh } from '@/components/auto-refresh'
import { ActionButton } from '@/components/action-button'
import { LocalTime } from '@/components/local-time'
import { PriorityBadge } from '@/components/priority-badge'
import { Sources } from '@/components/sources'
import {
  approveTicket,
  changePriority,
  closeTicket,
  reopenTicket,
  retryTriage,
} from '@/app/actions'
import { api, ApiError } from '@/lib/api'
import { redirectIfLoggedOut } from '@/lib/auth'
import {
  CATEGORY_LABELS,
  CLOSE_REASON_LABELS,
  RULE_LABELS,
  STATUS_LABELS,
} from '@/lib/labels'
import type { Ticket } from '@/lib/types'
import { PriorityForm, ReviewForm } from './review-forms'

type Params = Promise<{ id: string }>

export default function TicketPage({ params }: { params: Params }) {
  return (
    <div className="space-y-6">
      <Link
        href="/tickets"
        className="text-sm text-slate-500 hover:text-slate-900"
      >
        ← Review queue
      </Link>
      <Suspense
        fallback={<p className="text-sm text-slate-500">Loading ticket…</p>}
      >
        <TicketDetail params={params} />
      </Suspense>
    </div>
  )
}

async function loadTicket(id: string): Promise<Ticket> {
  try {
    return await api.getTicket(id)
  } catch (err) {
    redirectIfLoggedOut(err)
    // 404: no such ticket. 400: the id is not a valid uuid.
    if (err instanceof ApiError && (err.status === 404 || err.status === 400)) {
      notFound()
    }
    throw err
  }
}

async function TicketDetail({ params }: { params: Params }) {
  const { id } = await params
  const ticket = await loadTicket(id)
  const reviewable = ticket.status === 'awaiting_review'

  return (
    <>
      <header>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight">
            {ticket.subject}
          </h1>
          <span className="rounded-full bg-slate-200 px-2.5 py-0.5 text-xs font-medium text-slate-700">
            {STATUS_LABELS[ticket.status]}
          </span>
        </div>
        <p className="mt-1 text-sm text-slate-500">
          Received <LocalTime iso={ticket.createdAt} />
          {ticket.reviewedAt && (
            <>
              {' · '}Reviewed <LocalTime iso={ticket.reviewedAt} />
              {ticket.reviewedBy && <> by {ticket.reviewedBy}</>}
            </>
          )}
        </p>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Section title="Complaint">
            <p className="whitespace-pre-wrap text-slate-800">{ticket.body}</p>
          </Section>

          {ticket.status === 'pending_triage' && (
            <div className="rounded-lg border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
              {/* Reloads the data every few seconds, so the draft shows up
                  here as soon as the worker finishes. */}
              <AutoRefresh seconds={3} />
              <p className="font-medium">Triage in progress</p>
              {ticket.errorMessage ? (
                <p className="mt-1">
                  Attempt {ticket.triageAttempts} failed ({ticket.errorMessage}
                  ). Trying again at <LocalTime iso={ticket.nextAttemptAt} />.
                </p>
              ) : (
                <p className="mt-1">
                  The suggested reply and priority will appear here in a few
                  seconds.
                </p>
              )}
            </div>
          )}

          {ticket.status === 'triage_failed' && (
            <div className="space-y-3 rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
              <div>
                <p className="font-medium">
                  Automatic triage failed after {ticket.triageAttempts} attempts
                </p>
                <p className="mt-1">{ticket.errorMessage}</p>
              </div>
              <p className="text-red-800">
                The complaint was saved. Retry once the problem is fixed, or
                handle it manually.
              </p>
              <ActionButton
                action={retryTriage.bind(null, ticket.id)}
                label="Retry triage"
                pendingLabel="Sending…"
              />
            </div>
          )}

          {reviewable && ticket.draftReply !== null && (
            <Section
              title="Suggested reply"
              subtitle="Written by AI from the regulations below. Nothing reaches the customer until you approve it."
            >
              <ReviewForm
                draft={ticket.draftReply}
                approveAction={approveTicket.bind(
                  null,
                  ticket.id,
                  ticket.draftReply,
                )}
                closeAction={closeTicket.bind(null, ticket.id)}
              />
            </Section>
          )}

          {ticket.status === 'approved' && (
            <Section title="Approved reply">
              <p className="whitespace-pre-wrap text-slate-800">
                {ticket.finalReply}
              </p>
              {ticket.finalReply !== ticket.draftReply && (
                <p className="mt-3 text-xs text-slate-500">
                  Edited by the agent before approving.
                </p>
              )}
            </Section>
          )}

          {ticket.status === 'closed' && (
            <Section
              title="Closed without reply"
              subtitle="The customer did not get an answer. Reopen it if it was closed by mistake."
            >
              <dl className="space-y-2 text-sm">
                <Row label="Reason">
                  {ticket.closeReason
                    ? CLOSE_REASON_LABELS[ticket.closeReason]
                    : '—'}
                </Row>
                {ticket.reviewNote && (
                  <Row label="Note">{ticket.reviewNote}</Row>
                )}
              </dl>
              {ticket.draftReply && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer text-slate-500">
                    Suggested reply that was not sent
                  </summary>
                  <p className="mt-2 whitespace-pre-wrap text-slate-500">
                    {ticket.draftReply}
                  </p>
                </details>
              )}
              <div className="mt-4">
                <ActionButton
                  action={reopenTicket.bind(null, ticket.id)}
                  label="Reopen ticket"
                  pendingLabel="Reopening…"
                />
              </div>
            </Section>
          )}

          {ticket.status !== 'triage_failed' &&
            ticket.status !== 'pending_triage' && (
              <Section title="Regulation fragments used">
                <Sources sources={ticket.sources} />
              </Section>
            )}
        </div>

        <aside className="space-y-6">
          <Section title="Triage">
            <dl className="space-y-3 text-sm">
              <Row label="Category">
                {ticket.category ? CATEGORY_LABELS[ticket.category] : '—'}
              </Row>
              <Row label="Priority">
                <PriorityBadge priority={ticket.priority} />
              </Row>
              {ticket.priority !== ticket.suggestedPriority && (
                <Row label="Suggested">
                  <PriorityBadge priority={ticket.suggestedPriority} />
                </Row>
              )}
            </dl>
            {ticket.priorityNote && (
              <p className="mt-3 rounded-md bg-slate-50 p-2 text-sm text-slate-700">
                <span className="font-medium">
                  Changed by {ticket.priorityChangedBy ?? 'an agent'}:
                </span>{' '}
                {ticket.priorityNote}
              </p>
            )}
          </Section>

          {ticket.priorityRule && (
            <Section title="Why this priority">
              <p className="text-xs font-medium tracking-wide text-slate-500 uppercase">
                Facts read from the complaint
              </p>
              <dl className="mt-2 space-y-2 text-sm">
                <Fact
                  label="Service interrupted"
                  value={ticket.serviceInterrupted}
                />
                <Row label="Affected">
                  {ticket.affectedScope === 'area'
                    ? 'A whole area'
                    : 'One customer'}
                </Row>
                <Fact
                  label="Health or safety risk"
                  value={ticket.healthOrSafetyRisk}
                />
              </dl>
              <p className="mt-4 text-xs font-medium tracking-wide text-slate-500 uppercase">
                Rule applied
              </p>
              <p className="mt-1 text-sm text-slate-800">
                {RULE_LABELS[ticket.priorityRule]}
              </p>
              {ticket.triageReason && (
                <p className="mt-4 text-sm text-slate-600 italic">
                  {ticket.triageReason}
                </p>
              )}
            </Section>
          )}

          {reviewable && ticket.priority && (
            <Section title="Change priority">
              <PriorityForm
                // A new key remounts the form after a change, so the select
                // shows the new priority instead of the one it started with.
                key={ticket.priority}
                current={ticket.priority}
                action={changePriority.bind(null, ticket.id)}
              />
            </Section>
          )}
        </aside>
      </div>
    </>
  )
}

function Section({
  title,
  subtitle,
  children,
}: {
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <section className="rounded-lg border border-slate-200 bg-white p-5">
      <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      <div className="mt-3">{children}</div>
    </section>
  )
}

function Row({
  label,
  children,
}: {
  label: string
  children: React.ReactNode
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <dt className="text-slate-500">{label}</dt>
      <dd className="text-right">{children}</dd>
    </div>
  )
}

function Fact({ label, value }: { label: string; value: boolean | null }) {
  return (
    <Row label={label}>
      {value === null ? (
        '—'
      ) : value ? (
        <span className="font-medium text-red-700">Yes</span>
      ) : (
        <span className="text-slate-700">No</span>
      )}
    </Row>
  )
}
