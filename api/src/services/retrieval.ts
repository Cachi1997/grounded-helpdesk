import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'

export interface SearchResult {
  content: string
  documentId: string
  chunkIndex: number
  distance: number
}

// How many chunks a search returns, closest first. Answers and triage use
// these, after dropping the ones farther than MAX_DISTANCE (answering.ts).
export const SEARCH_LIMIT = 5

export async function searchChunks(
  voyage: EmbeddingProvider,
  question: string,
  limit = SEARCH_LIMIT,
): Promise<SearchResult[]> {
  const [vector] = await voyage.embed([question], 'query')

  const result = await pool.query(
    `SELECT
       c.content,
       c.document_id,
       c.chunk_index,
       c.embedding <=> $1 AS distance
     FROM chunks c
     JOIN documents d ON d.id = c.document_id
     WHERE d.status = 'ready'
     ORDER BY c.embedding <=> $1
     LIMIT $2`,
    [JSON.stringify(vector), limit],
  )

  return result.rows.map((row) => ({
    content: row.content,
    documentId: row.document_id,
    chunkIndex: row.chunk_index,
    distance: row.distance,
  }))
}
