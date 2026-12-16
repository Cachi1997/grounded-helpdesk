'use client'

import { useActionState } from 'react'
import type { FormState } from '@/app/actions'
import { CLOSE_REASON_LABELS, PRIORITY_LABELS } from '@/lib/labels'
import { CLOSE_REASONS, PRIORITIES, type Priority } from '@/lib/types'

type Action = (prev: FormState, formData: FormData) => Promise<FormState>

const initial: FormState = { error: null }

const buttonBase =
  'rounded-md px-3 py-1.5 text-sm font-medium disabled:cursor-not-allowed disabled:opacity-50'

// The agent approves the draft as is or edited. A complaint that needs no
// answer at all (duplicate, spam, not our service) is closed instead.
// The actions arrive already bound to this ticket by the server page.
export function ReviewForm({
  draft,
  approveAction,
  closeAction,
}: {
  draft: string
  approveAction: Action
  closeAction: Action
}) {
  const [approveState, approve, approving] = useActionState(
    approveAction,
    initial,
  )
  const [closeState, close, closing] = useActionState(closeAction, initial)
  const busy = approving || closing

  return (
    <div className="space-y-4">
      <form action={approve} className="space-y-3">
        <textarea
          name="reply"
          defaultValue={draft}
          rows={8}
          className="w-full rounded-md border border-slate-300 p-3 text-sm leading-relaxed focus:border-slate-500 focus:outline-none"
        />
        <div className="flex items-center gap-3">
          <button
            type="submit"
            disabled={busy}
            className={`${buttonBase} bg-emerald-700 text-white hover:bg-emerald-800`}
          >
            {approving ? 'Approving…' : 'Approve reply'}
          </button>
          <span className="text-xs text-slate-500">
            Edit the text first to approve your version.
          </span>
        </div>
        <ErrorText message={approveState.error} />
      </form>

      <form action={close} className="space-y-2 border-t border-slate-100 pt-4">
        <p className="text-xs text-slate-500">
          No reply needed? Close the complaint. The customer gets no answer.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <select
            name="reason"
            required
            defaultValue=""
            className="rounded-md border border-slate-300 px-3 py-1.5 text-sm"
          >
            <option value="" disabled>
              Reason…
            </option>
            {CLOSE_REASONS.map((r) => (
              <option key={r} value={r}>
                {CLOSE_REASON_LABELS[r]}
              </option>
            ))}
          </select>
          <input
            name="note"
            placeholder="Note (optional)"
            className="min-w-0 flex-1 rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy}
            className={`${buttonBase} bg-white text-slate-700 ring-1 ring-slate-300 ring-inset hover:bg-slate-50`}
          >
            {closing ? 'Closing…' : 'Close without reply'}
          </button>
        </div>
        <ErrorText message={closeState.error} />
      </form>
    </div>
  )
}

export function PriorityForm({
  current,
  action: changeAction,
}: {
  current: Priority
  action: Action
}) {
  const [state, action, pending] = useActionState(changeAction, initial)

  return (
    <form action={action} className="space-y-3">
      <select
        name="priority"
        defaultValue={current}
        className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm"
      >
        {PRIORITIES.map((p) => (
          <option key={p} value={p}>
            {PRIORITY_LABELS[p]}
          </option>
        ))}
      </select>
      <input
        name="note"
        required
        placeholder="Reason for the change"
        className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none"
      />
      <button
        type="submit"
        disabled={pending}
        className={`${buttonBase} w-full bg-slate-900 text-white hover:bg-slate-800`}
      >
        {pending ? 'Saving…' : 'Change priority'}
      </button>
      <ErrorText message={state.error} />
    </form>
  )
}

// For a ticket closed by mistake: back to the review queue as it was.
// A single button that runs an action with no fields, like "Reopen ticket" or
// "Retry triage", and shows its error if it fails.
export function ActionButton({
  action: buttonAction,
  label,
  pendingLabel,
}: {
  action: () => Promise<FormState>
  label: string
  pendingLabel: string
}) {
  const [state, action, pending] = useActionState(buttonAction, initial)

  return (
    <form action={action} className="space-y-2">
      <button
        type="submit"
        disabled={pending}
        className={`${buttonBase} bg-slate-900 text-white hover:bg-slate-800`}
      >
        {pending ? pendingLabel : label}
      </button>
      <ErrorText message={state.error} />
    </form>
  )
}

function ErrorText({ message }: { message: string | null }) {
  if (!message) return null
  return <p className="text-sm text-red-700">{message}</p>
}
