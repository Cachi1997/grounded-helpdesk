'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

// Two audiences: the agent's back office, and a stand-in for the customer so
// the app can be tried without a separate portal.
const GROUPS = [
  {
    label: 'Agent',
    links: [
      { href: '/tickets', label: 'Review queue' },
      { href: '/ask', label: 'Ask' },
      { href: '/documents', label: 'Documents' },
    ],
  },
  {
    label: 'Customer demo',
    links: [{ href: '/tickets/new', label: 'New complaint' }],
  },
]

function isActive(href: string, pathname: string): boolean {
  if (href === '/tickets') {
    // The queue and any ticket page, but not the new complaint form.
    return pathname === '/tickets' || /^\/tickets\/(?!new$)/.test(pathname)
  }
  return pathname.startsWith(href)
}

export function NavLinks({ pathname }: { pathname: string }) {
  return (
    <nav className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {GROUPS.map((group, i) => (
        <div
          key={group.label}
          className={`flex items-center gap-1 ${i > 0 ? 'border-l border-slate-200 pl-4' : ''}`}
        >
          <span className="mr-1 text-[11px] font-medium tracking-wide text-slate-400 uppercase">
            {group.label}
          </span>
          {group.links.map(({ href, label }) => (
            <Link
              key={href}
              href={href}
              className={`rounded-md px-3 py-1.5 text-sm font-medium ${
                isActive(href, pathname)
                  ? 'bg-slate-900 text-white'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {label}
            </Link>
          ))}
        </div>
      ))}
    </nav>
  )
}

// The current URL is only known at request time, so the layout renders this
// inside <Suspense>, with the links (none highlighted) as the fallback.
export function Nav() {
  return <NavLinks pathname={usePathname()} />
}
