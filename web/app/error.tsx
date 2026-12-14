'use client'

// Shown when a page fails to load, for example when the API is down.
export default function Error({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-6">
      <h2 className="font-semibold text-red-900">
        This page could not be loaded
      </h2>
      <p className="mt-1 text-sm text-red-800">
        The API may be down or unreachable. Check that it is running on the
        address in <code>API_URL</code>.
      </p>
      <button
        onClick={reset}
        className="mt-4 rounded-md bg-red-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-800"
      >
        Try again
      </button>
    </div>
  )
}
