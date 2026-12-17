import { Suspense } from 'react'
import { retryIndexing } from '@/app/actions'
import { ActionButton } from '@/components/action-button'
import { AutoRefresh } from '@/components/auto-refresh'
import { LocalTime } from '@/components/local-time'
import { api } from '@/lib/api'
import { redirectIfLoggedOut } from '@/lib/auth'
import type { Document, DocumentStatus } from '@/lib/types'
import { DocumentForm } from './document-form'

export default function DocumentsPage() {
  return (
    <div className="max-w-3xl space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
        <p className="mt-1 text-sm text-slate-600">
          Upload a regulation as a Word file, or paste its text. It is split
          into fragments and indexed in the background, and once it is ready
          answers and draft replies can cite it.
        </p>
      </div>
      <DocumentForm />
      <section className="space-y-3">
        <h2 className="text-lg font-semibold tracking-tight">
          Loaded documents
        </h2>
        <Suspense
          fallback={
            <p className="text-sm text-slate-500">Loading documents…</p>
          }
        >
          <DocumentList />
        </Suspense>
      </section>
    </div>
  )
}

async function DocumentList() {
  const documents = await api.listDocuments().catch((err) => {
    redirectIfLoggedOut(err)
    throw err
  })

  if (documents.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
        No documents yet. Upload one above.
      </div>
    )
  }

  return (
    <>
      {/* While the worker is indexing, the progress updates by itself. */}
      {documents.some((d) => d.status === 'pending') && (
        <AutoRefresh seconds={5} />
      )}
      <ul className="divide-y divide-slate-200 overflow-hidden rounded-lg border border-slate-200 bg-white">
        {documents.map((document) => (
          <DocumentRow key={document.id} document={document} />
        ))}
      </ul>
    </>
  )
}

const STATUS_STYLES: Record<DocumentStatus, { label: string; style: string }> =
  {
    pending: { label: 'Indexing', style: 'bg-amber-50 text-amber-800' },
    ready: { label: 'Ready', style: 'bg-emerald-50 text-emerald-800' },
    failed: { label: 'Failed', style: 'bg-red-50 text-red-800' },
  }

function DocumentRow({ document }: { document: Document }) {
  const { label, style } = STATUS_STYLES[document.status]
  const source =
    document.mimeType === 'text/plain' ? 'Pasted text' : 'Word document'
  const percent =
    document.chunkCount > 0
      ? Math.floor((document.indexedChunks / document.chunkCount) * 100)
      : 0

  return (
    <li className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="font-medium text-slate-900">{document.title}</p>
          <p className="text-xs text-slate-500">
            {source} · {document.chunkCount} fragments · added{' '}
            <LocalTime iso={document.createdAt} />
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-medium ${style}`}
        >
          {label}
        </span>
      </div>

      {document.status === 'pending' && (
        <div className="space-y-1.5">
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
            <div
              className="h-full rounded-full bg-amber-500 transition-all"
              style={{ width: `${percent}%` }}
            />
          </div>
          <p className="text-xs text-slate-600">
            {document.indexedChunks} of {document.chunkCount} fragments indexed.
            {document.errorMessage ? (
              <>
                {' '}
                Attempt {document.indexAttempts} failed ({document.errorMessage}
                ). Trying again at <LocalTime iso={document.nextAttemptAt} />.
              </>
            ) : (
              ' It cannot be cited until every fragment is indexed.'
            )}
          </p>
        </div>
      )}

      {document.status === 'failed' && (
        <div className="space-y-2 rounded-md bg-red-50 p-3 text-sm text-red-900">
          <p>
            Indexing failed
            {document.indexAttempts > 0 &&
              ` after ${document.indexAttempts} attempts`}
            : {document.errorMessage}
          </p>
          {document.chunkCount > 0 && (
            <ActionButton
              action={retryIndexing.bind(null, document.id)}
              label="Retry indexing"
              pendingLabel="Retrying…"
            />
          )}
        </div>
      )}
    </li>
  )
}
