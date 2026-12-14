'use client'

import { useActionState } from 'react'
import { submitTicket, type FormState } from '@/app/actions'

const initial: FormState = { error: null }

export function NewTicketForm() {
  const [state, action, pending] = useActionState(submitTicket, initial)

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
