import { NewTicketForm } from './new-ticket-form'

export default function NewTicketPage() {
  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">New complaint</h1>
        <p className="mt-1 text-sm text-slate-600">
          It is classified, prioritized and given a suggested reply based on the
          loaded regulations, then it waits in the review queue for an agent. No
          account needed.
        </p>
      </div>
      <div className="rounded-md border border-sky-200 bg-sky-50 p-3 text-sm text-sky-900">
        <span className="font-medium">Customer demo.</span> This form simulates
        what a customer would send. In a real deployment it would live in a
        separate public portal, and the customer would only see the approved
        reply.
      </div>
      <NewTicketForm />
    </div>
  )
}
