import type { Metadata } from 'next'
import Link from 'next/link'
import { Suspense } from 'react'
import { Nav, NavLinks } from '@/components/nav'
import './globals.css'

export const metadata: Metadata = {
  title: 'Grounded Helpdesk',
  description:
    'Answers from your own regulations with citations, and a review queue for triaged complaints.',
}

export default function RootLayout({
  children,
}: {
  children: React.ReactNode
}) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-50 text-slate-900 antialiased">
        <header className="border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-5xl items-center gap-6 px-6 py-3">
            <Link href="/tickets" className="flex items-center gap-2">
              <span className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-xs font-bold text-white">
                GH
              </span>
              <span className="font-semibold tracking-tight">
                Grounded Helpdesk
              </span>
            </Link>
            <Suspense fallback={<NavLinks pathname="" />}>
              <Nav />
            </Suspense>
          </div>
        </header>
        <main className="mx-auto max-w-5xl px-6 py-8">{children}</main>
      </body>
    </html>
  )
}
