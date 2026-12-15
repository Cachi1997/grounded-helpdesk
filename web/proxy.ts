import { NextResponse, type NextRequest } from 'next/server'

// Runs before every page. A quick check only: is there a session cookie at
// all? If not, the agent pages send you to the login page right away instead
// of rendering and then failing.
//
// It does not check that the session is valid; that would mean calling the
// API on every request, including prefetches. The API checks the token on
// every call anyway, so an expired or made-up cookie gets a 401 there and the
// page redirects to /login (see lib/auth.ts).

// Pages anyone can open without logging in.
const PUBLIC_PATHS = ['/login', '/tickets/new']

export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl
  if (PUBLIC_PATHS.includes(pathname)) return NextResponse.next()

  // Same name as SESSION_COOKIE in lib/session.ts.
  if (request.cookies.has('session')) return NextResponse.next()

  const login = new URL('/login', request.url)
  // Comes back to the page that was asked for after logging in.
  if (pathname !== '/') login.searchParams.set('from', pathname + search)
  return NextResponse.redirect(login)
}

export const config = {
  // Every page, but not Next.js' own files or the favicon.
  matcher: ['/((?!_next/|icon.svg|favicon.ico).*)'],
}
