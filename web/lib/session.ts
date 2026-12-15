// The agent's session lives in a cookie that holds the token the API gave at
// login. The API checks the token on every request; this file only stores it.

import { cookies } from 'next/headers'

// proxy.ts reads the same cookie by name.
export const SESSION_COOKIE = 'session'

export async function getSessionToken(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null
}

export async function saveSession(token: string, expiresAt: Date) {
  ;(await cookies()).set(SESSION_COOKIE, token, {
    // Page scripts cannot read it, so an injected script cannot steal it.
    httpOnly: true,
    // Only sent over HTTPS in production. Browsers treat localhost as secure,
    // so it still works when the production build runs locally.
    secure: process.env.NODE_ENV === 'production',
    // Not sent when another site posts a form to this one.
    sameSite: 'lax',
    path: '/',
    expires: expiresAt,
  })
}

export async function clearSession() {
  ;(await cookies()).delete(SESSION_COOKIE)
}
