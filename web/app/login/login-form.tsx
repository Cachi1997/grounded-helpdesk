'use client'

import { useActionState } from 'react'
import { login, type LoginState } from '@/app/actions'

const initial: LoginState = { error: null, email: '' }

export function LoginForm({ from }: { from: string }) {
  const [state, action, pending] = useActionState(login, initial)

  return (
    <form
      action={action}
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
    >
      {/* Where to go after logging in, e.g. the ticket the agent opened. */}
      <input type="hidden" name="from" value={from} />
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Email</span>
        <input
          name="email"
          type="email"
          required
          autoComplete="username"
          // Kept after a failed attempt, so only the password is typed again.
          defaultValue={state.email}
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Password</span>
        <input
          name="password"
          type="password"
          required
          autoComplete="current-password"
          className="mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none"
        />
      </label>
      <button
        type="submit"
        disabled={pending}
        className="w-full rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {pending ? 'Logging in…' : 'Log in'}
      </button>
      {state.error && (
        <p role="alert" className="text-sm text-red-700">
          {state.error}
        </p>
      )}
    </form>
  )
}
