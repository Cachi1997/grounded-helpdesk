'use client'

// Dates are formatted in the browser, so they show in the user's time zone
// rather than the server's (a Docker container runs in UTC).
export function LocalTime({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} suppressHydrationWarning>
      {new Date(iso).toLocaleString(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
      })}
    </time>
  )
}
