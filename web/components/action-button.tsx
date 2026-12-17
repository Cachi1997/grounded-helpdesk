'use client'

import { useActionState } from 'react'
import type { FormState } from '@/app/actions'

const initial: FormState = { error: null }

// A single button that runs a Server Action, shows a label while it runs, and
// the error if it fails. Used for "Reopen", "Retry triage" and "Retry
// indexing". The action arrives already bound to its ticket or document.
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
        className="rounded-md bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {pending ? pendingLabel : label}
      </button>
      {state.error && <p className="text-sm text-red-700">{state.error}</p>}
    </form>
  )
}
