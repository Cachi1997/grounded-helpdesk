'use client'

import { useActionState } from 'react'
import { ask, type AskState } from '@/app/actions'
import { Sources } from '@/components/sources'

const initial: AskState = { error: null, question: '', result: null }

export function AskForm() {
  const [state, action, pending] = useActionState(ask, initial)

  return (
    <div className="space-y-6">
      <form action={action} className="flex gap-3">
        <input
          name="question"
          required
          defaultValue={state.question}
          placeholder="How much notice must be given before cutting off the water?"
          className="min-w-0 flex-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
        >
          {pending ? 'Thinking…' : 'Ask'}
        </button>
      </form>

      {state.error && <p className="text-sm text-red-700">{state.error}</p>}

      {state.result && !pending && (
        <div className="space-y-4">
          <section className="rounded-lg border border-slate-200 bg-white p-5">
            <p className="leading-relaxed whitespace-pre-wrap text-slate-800">
              {state.result.answer}
            </p>
          </section>
          <section>
            <h2 className="mb-2 text-sm font-semibold text-slate-900">
              Sources
            </h2>
            <Sources sources={state.result.sources} />
          </section>
        </div>
      )}
    </div>
  )
}
