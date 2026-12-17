// Shared by tests only. Not part of the build (see tsconfig.build.json).

import { pool } from './db.js'
import { createDocument, getDocument } from './services/documents.js'
import type { EmbeddingProvider } from './services/embeddings.js'
import { processNextDocument } from './services/indexing-queue.js'

// Makes Voyage's budget available now, as if no call had been made recently.
// The budget lives in the database, so one test could otherwise leave it
// reserved for the next.
export async function resetVoyageBudget(): Promise<void> {
  await pool.query(
    `UPDATE rate_limits SET available_at = now() WHERE name = 'voyage'`,
  )
}

// Adds a document and indexes it right away, which the worker would do over
// several minutes. For tests that need a searchable document.
export async function addIndexedDocument(
  voyage: EmbeddingProvider,
  title: string,
  text: string,
): Promise<string> {
  const { id } = await createDocument(title, text)
  await resetVoyageBudget()

  // With no real limit, every batch fits and Voyage is never busy.
  const unlimited = { tokensPerMinute: Number.MAX_SAFE_INTEGER }
  for (let step = 0; step < 100; step++) {
    await processNextDocument(voyage, unlimited)
    const document = await getDocument(id)
    if (document?.status === 'ready') return id
    if (document?.status === 'failed') {
      throw new Error(`Indexing failed: ${document.errorMessage}`)
    }
  }
  throw new Error('Indexing did not finish')
}
