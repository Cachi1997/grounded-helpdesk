import { AskForm } from './ask-form'

export default function AskPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          Ask the regulations
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Answers come only from the loaded documents, with a citation for every
          claim. Ask in any language.
        </p>
      </div>
      <AskForm />
    </div>
  )
}
