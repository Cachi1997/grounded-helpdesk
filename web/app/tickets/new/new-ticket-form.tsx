'use client'

import { useActionState, useState } from 'react'
import { submitTicket, type SubmitState } from '@/app/actions'

const initial: SubmitState = { error: null, id: null }

// A new key gives a fresh, empty form after "Send another complaint".
export function NewTicketForm() {
  const [key, setKey] = useState(0)
  return <Form key={key} onReset={() => setKey((k) => k + 1)} />
}

function Form({ onReset }: { onReset: () => void }) {
  const [state, action, pending] = useActionState(submitTicket, initial)

  // The customer gets a reference number, not the ticket: the triage and the
  // draft are internal until an agent approves a reply.
  if (state.id) {
    return (
      <div className="space-y-3 rounded-lg border border-emerald-200 bg-emerald-50 p-5 text-sm text-emerald-900">
        <p className="font-medium">We received your complaint.</p>
        <p>
          Your reference number is{' '}
          <span className="font-mono font-semibold">
            {state.id.slice(0, 8).toUpperCase()}
          </span>
          . An agent will review it and you will get a reply.
        </p>
        <button
          type="button"
          onClick={onReset}
          className="rounded-md border border-emerald-300 bg-white px-3 py-1.5 font-medium text-emerald-900 hover:bg-emerald-100"
        >
          Send another complaint
        </button>
      </div>
    )
  }

  return (
    <form
      action={action}
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
    >
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Subject</span>
        <input
          name="subject"
          required
          placeholder="My water was cut off without notice"
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Description</span>
        <textarea
          name="body"
          required
          rows={6}
          placeholder="Yesterday morning my water was cut off and nobody warned us…"
          className="mt-1 w-full rounded-md border border-slate-300 p-3 text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {pending ? 'Triaging…' : 'Submit complaint'}
        </button>
        {pending && (
          <span className="text-sm text-slate-500">
            Searching the regulations and drafting a reply. This can take a
            while.
          </span>
        )}
      </div>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </form>
  )
}
