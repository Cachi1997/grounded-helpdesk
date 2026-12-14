import { DocumentForm } from './document-form'

export default function DocumentsPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Add a document
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Paste the text of a regulation. It is split into fragments and
          indexed, and from then on answers and draft replies can cite it.
        </p>
      </div>
      <DocumentForm />
    </div>
  )
}
