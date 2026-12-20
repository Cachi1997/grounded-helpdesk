// The worker: a separate process from the API that does the slow work, with
// two queues. It loops forever: triage the next pending complaint, or else
// index the next batch of a pending document; when there is nothing to do,
// wait a little and ask again.
//
//   npm run dev:worker -w api      (development)
//   node dist/worker.js            (production, the "worker" container)
//
// Complaints go first: a customer is waiting for them, while a document can
// take a few more minutes. A long document is indexed one batch per step, so
// complaints that arrive meanwhile are triaged between batches.
//
// One worker does one job at a time. To go faster, run more of them: two
// workers never take the same ticket or document, and the indexing pace is
// shared between them through the database.

import { setTimeout as sleep } from 'node:timers/promises'
import { pool } from './db.js'
import { createProviders } from './providers.js'
import {
  DEFAULT_TOKENS_PER_MINUTE,
  processNextDocument,
  type IndexingStep,
} from './services/indexing-queue.js'
import { processNextTicket } from './services/triage-queue.js'

// How often to look for work when the queue is empty. A new complaint waits
// at most this long before its triage starts.
const POLL_INTERVAL_MS = 2000

const { voyage, generator, reranker } = createProviders()

// How many tokens per minute to send to Voyage when indexing documents. See
// DEFAULT_TOKENS_PER_MINUTE for why the default is what it is.
const tokensPerMinute =
  Number(process.env.VOYAGE_TOKENS_PER_MINUTE) || DEFAULT_TOKENS_PER_MINUTE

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

function logIndexing({ document, indexed }: IndexingStep) {
  const progress = {
    documentId: document.id,
    indexed: document.indexedChunks,
    chunks: document.chunkCount,
  }
  if (document.status === 'ready') {
    log('info', 'document indexed', progress)
  } else if (document.status === 'failed') {
    log('error', 'document indexing failed for good', {
      ...progress,
      error: document.errorMessage,
    })
  } else if (indexed > 0) {
    log('info', 'document batch indexed', progress)
  } else {
    log('warn', 'document batch failed, will retry', {
      ...progress,
      error: document.errorMessage,
      attempt: document.indexAttempts,
      nextAttemptAt: document.nextAttemptAt,
    })
  }
}

log('info', 'worker started', { tokensPerMinute })

while (!stopping.signal.aborted) {
  try {
    const ticket = await processNextTicket(voyage, generator, reranker)
    if (!ticket) {
      const step = await processNextDocument(voyage, { tokensPerMinute })
      if (step) logIndexing(step)
      else await pause()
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
log('info', 'worker stopped')
