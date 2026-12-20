import type { Source } from '@/lib/types'

// The regulation fragments an answer or draft was based on. Their position
// matches the [n] citations in the text.
export function Sources({ sources }: { sources: Source[] }) {
  if (sources.length === 0) {
    return (
      <p className="text-sm text-slate-500">
        No relevant fragments were found in the loaded documents.
      </p>
    )
  }
  return (
    <ol className="space-y-2">
      {sources.map((source, i) => (
        <li key={`${source.documentId}-${source.chunkIndex}`}>
          <details className="group rounded-lg border border-slate-200 bg-white">
            <summary className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm">
              <span className="font-mono font-semibold text-slate-700">
                [{i + 1}]
              </span>
              <span className="truncate text-slate-600">
                {source.content.slice(0, 120)}
              </span>
              <span className="ml-auto shrink-0 font-mono text-xs text-slate-400">
                {source.relevance === undefined
                  ? `distance ${source.distance.toFixed(2)}`
                  : `relevance ${source.relevance.toFixed(2)}`}
              </span>
            </summary>
            <p className="border-t border-slate-100 px-3 py-2 text-sm whitespace-pre-wrap text-slate-700">
              {source.content}
            </p>
          </details>
        </li>
      ))}
    </ol>
  )
}
