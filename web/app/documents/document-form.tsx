'use client'

import { useActionState, useState, type FormEvent } from 'react'
import { addDocument, type DocumentState } from '@/app/actions'

const initial: DocumentState = { error: null, id: null, title: '' }

// The API's limit. Checked here too, so a big file is turned down at once
// instead of after uploading it.
const MAX_UPLOAD_MB = 5

const inputClass =
  'mt-1 w-full rounded-md border border-slate-300 px-3 py-2 text-sm focus:border-slate-500 focus:outline-none'

export function DocumentForm() {
  const [state, action, pending] = useActionState(addDocument, initial)
  const [tooBig, setTooBig] = useState<string | null>(null)

  function checkSize(event: FormEvent<HTMLFormElement>) {
    const file = new FormData(event.currentTarget).get('file')
    if (file instanceof File && file.size > MAX_UPLOAD_MB * 1024 * 1024) {
      event.preventDefault()
      setTooBig(`The file is larger than ${MAX_UPLOAD_MB} MB.`)
    } else {
      setTooBig(null)
    }
  }

  const error = tooBig ?? state.error

  return (
    <form
      action={action}
      onSubmit={checkSize}
      className="space-y-4 rounded-lg border border-slate-200 bg-white p-5"
    >
      <label className="block">
        <span className="text-sm font-medium text-slate-700">
          Word document (.docx)
        </span>
        <input
          type="file"
          name="file"
          accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className="mt-1 block w-full text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-2 file:text-sm file:font-medium file:text-slate-800 hover:file:bg-slate-200"
        />
      </label>
      <label className="block">
        <span className="text-sm font-medium text-slate-700">Title</span>
        <input
          name="title"
          placeholder="Defaults to the file name"
          className={inputClass}
        />
      </label>
      <details className="rounded-md border border-slate-200 p-3">
        <summary className="cursor-pointer text-sm text-slate-700">
          Or paste the text instead
        </summary>
        <textarea
          name="text"
          rows={12}
          placeholder="ARTICLE 1. …"
          className={`${inputClass} font-mono`}
        />
      </details>
      <button
        type="submit"
        disabled={pending}
        className="rounded-md bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
      >
        {pending ? 'Uploading…' : 'Add document'}
      </button>
      {error && <p className="text-sm text-red-700">{error}</p>}
      {state.id && !pending && !tooBig && (
        <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-900">
          “{state.title}” was added. It is being indexed in the background;
          follow its progress below.
        </p>
      )}
    </form>
  )
}
