import { Suspense } from 'react'
import { LoginForm } from './login-form'

type SearchParams = Promise<{ from?: string | string[] }>

export default function LoginPage({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  return (
    <div className="mx-auto max-w-sm space-y-6 pt-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Agent login</h1>
        <p className="mt-1 text-sm text-slate-600">
          For staff who review complaints. Customers do not need an account to
          send one.
        </p>
      </div>
      {/* The page to return to comes from the URL, which is only known at
          request time. The fallback is the same form without it. */}
      <Suspense fallback={<LoginForm from="" />}>
        <FormWithDestination searchParams={searchParams} />
      </Suspense>
    </div>
  )
}

async function FormWithDestination({
  searchParams,
}: {
  searchParams: SearchParams
}) {
  const { from } = await searchParams
  return <LoginForm from={typeof from === 'string' ? from : ''} />
}
