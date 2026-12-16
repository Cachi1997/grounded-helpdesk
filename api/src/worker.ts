// The triage worker: a separate process from the API that empties the triage
// queue. It loops forever: take the next pending ticket, triage it, repeat;
// when there is nothing to do, wait a little and ask again.
//
//   npm run dev:worker -w api      (development)
//   node dist/worker.js            (production, the "worker" container)
//
// One worker triages one ticket at a time. To go faster, run more of them:
// claimNextTicket() makes sure two workers never take the same ticket.

import { setTimeout as sleep } from 'node:timers/promises'
import { pool } from './db.js'
import { createProviders } from './providers.js'
import { processNextTicket } from './services/triage-queue.js'

// How often to look for work when the queue is empty. A new complaint waits
// at most this long before its triage starts.
const POLL_INTERVAL_MS = 2000

const { voyage, generator } = createProviders()

// Set when docker stop (SIGTERM) or Ctrl+C (SIGINT) arrives. The worker
// finishes the ticket in hand instead of abandoning it halfway, then exits.
const stopping = new AbortController()
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    log('info', `${signal} received, stopping after the current ticket`)
    stopping.abort()
  })
}

// One JSON object per line, the same shape of log the API writes, so both can
// be read with the same tools.
function log(level: 'info' | 'warn' | 'error', msg: string, extra = {}) {
  console.log(JSON.stringify({ level, time: Date.now(), msg, ...extra }))
}

// Waits, but wakes up at once if the worker is told to stop.
async function pause() {
  await sleep(POLL_INTERVAL_MS, undefined, { signal: stopping.signal }).catch(
    () => {},
  )
}

log('info', 'triage worker started')

while (!stopping.signal.aborted) {
  try {
    const ticket = await processNextTicket(voyage, generator)
    if (!ticket) {
      await pause()
      continue
    }
    if (ticket.status === 'awaiting_review') {
      log('info', 'ticket triaged', {
        ticketId: ticket.id,
        priority: ticket.priority,
        attempt: ticket.triageAttempts,
      })
    } else if (ticket.status === 'triage_failed') {
      log('error', 'ticket triage failed for good', {
        ticketId: ticket.id,
        error: ticket.errorMessage,
        attempts: ticket.triageAttempts,
      })
    } else {
      log('warn', 'ticket triage failed, will retry', {
        ticketId: ticket.id,
        error: ticket.errorMessage,
        attempt: ticket.triageAttempts,
        nextAttemptAt: ticket.nextAttemptAt,
      })
    }
  } catch (error) {
    // Something outside a single triage broke, most likely the database is
    // unreachable. Keep the worker alive and try again after a pause.
    log('error', 'worker loop error', {
      error: error instanceof Error ? error.message : String(error),
    })
    await pause()
  }
}

await pool.end()
log('info', 'triage worker stopped')
