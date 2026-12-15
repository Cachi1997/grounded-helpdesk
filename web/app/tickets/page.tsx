import Link from 'next/link'
import { Suspense } from 'react'
import { LocalTime } from '@/components/local-time'
import { PriorityBadge } from '@/components/priority-badge'
import { api } from '@/lib/api'
import { redirectIfLoggedOut } from '@/lib/auth'
import { CATEGORY_LABELS, STATUS_LABELS } from '@/lib/labels'
import { STATUSES, type TicketStatus } from '@/lib/types'

type SearchParams = Promise<{ status?: string | string[] }>

function parseStatus(value: string | string[] | undefined): TicketStatus {
  return STATUSES.find((s) => s === value) ?? 'awaiting_review'
}

// The heading is static; the tabs and the list depend on the URL and on the
// API, so they render inside Suspense and stream in at request time.
export default function QueuePage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Review queue</h1>
        <p className="mt-1 text-sm text-slate-600">
          Triaged complaints, most urgent first. Open one to review its
          suggested reply.
        </p>
      </div>
      <Suspense
        fallback={<p className="text-sm text-slate-500">Loading tickets…</p>}
      >
        <Queue searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function Queue({ searchParams }: { searchParams: SearchParams }) {
  const status = parseStatus((await searchParams).status)
  const tickets = await api.listTickets(status).catch((err) => {
    redirectIfLoggedOut(err)
    throw err
  })

  return (
    <>
      <nav className="flex flex-wrap gap-2">
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/tickets?status=${s}`}
            className={`rounded-full px-3 py-1 text-sm ring-1 ring-inset ${
              s === status
                ? 'bg-slate-900 text-white ring-slate-900'
                : 'bg-white text-slate-600 ring-slate-200 hover:bg-slate-100'
            }`}
          >
            {STATUS_LABELS[s]}
          </Link>
        ))}
      </nav>

      {tickets.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          No tickets here.{' '}
          {status === 'awaiting_review' && (
            <Link
              href="/tickets/new"
              className="font-medium text-slate-900 underline"
            >
              Submit a complaint
            </Link>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
          {tickets.map((ticket) => (
            <li key={ticket.id}>
              <Link
                href={`/tickets/${ticket.id}`}
                className="flex items-center gap-4 px-4 py-3 hover:bg-slate-50"
              >
                <div className="w-20 shrink-0">
                  <PriorityBadge priority={ticket.priority} />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{ticket.subject}</p>
                  <p className="truncate text-sm text-slate-500">
                    {ticket.body}
                  </p>
                </div>
                <div className="hidden shrink-0 text-right text-sm text-slate-500 sm:block">
                  <p>
                    {ticket.category ? CATEGORY_LABELS[ticket.category] : '—'}
                  </p>
                  <p className="text-xs">
                    <LocalTime iso={ticket.createdAt} />
                  </p>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
