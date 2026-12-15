import { redirect } from 'next/navigation'
import { api, ApiError } from './api'
import { getSessionToken } from './session'
import type { Agent } from './types'

// The logged-in agent, or null. The header uses it on every page, including the
// public ones, so it never redirects: a missing, expired or unverifiable
// session just shows the "Log in" link.
export async function getCurrentAgent(): Promise<Agent | null> {
  if (!(await getSessionToken())) return null
  try {
    return await api.me()
  } catch {
    return null
  }
}

// The API answers 401 when the session expired or was closed. The agent goes
// back to the login page instead of seeing an error.
export function redirectIfLoggedOut(err: unknown) {
  if (err instanceof ApiError && err.status === 401) redirect('/login')
}
