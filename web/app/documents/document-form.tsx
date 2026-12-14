'use client'

import { useActionState } from 'react'
import { addDocument, type DocumentState } from '@/app/actions'

const initial: DocumentState = { error: null, id: null, title: '' }

export function DocumentForm() {
  const [state, action, pending] = useActionState(addDocument, initial)

  return (
    <form
      action={action}
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
    >
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Title</span>
        <input
          name="title"
          required
          placeholder="Water service regulations"
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Text</span>
        <textarea
          name="text"
          required
          rows={12}
          placeholder="ARTICLE 1. …"
          className="mt-1 w-full rounded-md border border-slate-300 p-3 font-mono text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {pending ? 'Indexing…' : 'Add document'}
      </button>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
      {state.id && !pending && (
        <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          “{state.title}” was indexed and can now be cited.
        </p>
      )}
    </form>
  )
}
