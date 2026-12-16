'use client'

import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

// Asks the server for fresh data every few seconds while it is on the page.
// Used on a ticket the worker is still triaging: the page updates by itself
// when the draft is ready, without the agent reloading. It renders nothing.
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter()

  useEffect(() => {
    const timer = setInterval(() => router.refresh(), seconds * 1000)
    // Stops when the component leaves the page, e.g. once the ticket is
    // triaged and this box is no longer shown.
    return () => clearInterval(timer)
  }, [router, seconds])

  return null
}
