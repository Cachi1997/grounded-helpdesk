import { pool } from '../db.js'
import type { EmbeddingProvider } from './embeddings.js'
import { MIN_RELEVANCE, RERANK_CANDIDATES, type Reranker } from './reranking.js'

export interface SearchResult {
  content: string
  documentId: string
  chunkIndex: number
  distance: number
  // The reranker's score, when one picked this chunk.
  relevance?: number
}

// How many chunks reach the model, at most.
export const SEARCH_LIMIT = 5

// Without a reranker, chunks farther than this from the question are dropped
// before building the prompt. Calibrated on the demo documents: matching
// chunks scored 0.30-0.53 and unrelated ones 0.62-0.83. It leans high on
// purpose: an unrelated chunk that slips through is still caught by the
// prompt, while a relevant chunk that gets dropped turns a real answer into
// "not found". On a long regulation it lets almost everything through (see
// api/eval/results.md), which is why the reranker exists.
export const MAX_DISTANCE = 0.6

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

// The chunks the model gets for a question: the ones that answer it, best
// first, or none.
//
// With a reranker, vector search picks the RERANK_CANDIDATES closest chunks,
// the reranker scores each one against the question, and the best
// SEARCH_LIMIT scoring at least MIN_RELEVANCE are kept. If the reranker
// fails (Voyage's rate limit, a timeout), the question is not lost: the
// closest chunks are filtered by distance, as without a reranker.
export async function findRelevantChunks(
  voyage: EmbeddingProvider,
  question: string,
  reranker?: Reranker,
): Promise<SearchResult[]> {
  if (!reranker) {
    return byDistance(await searchChunks(voyage, question))
  }

  const candidates = await searchChunks(voyage, question, RERANK_CANDIDATES)
  let scores: number[]
  try {
    scores = await reranker.rerank(
      question,
      candidates.map((chunk) => chunk.content),
    )
  } catch (err) {
    console.warn(
      JSON.stringify({
        level: 'warn',
        time: Date.now(),
        msg: 'reranker failed, filtering by distance instead',
        error: err instanceof Error ? err.message : String(err),
      }),
    )
    return byDistance(candidates.slice(0, SEARCH_LIMIT))
  }

  return candidates
    .map((chunk, i) => ({ ...chunk, relevance: scores[i] }))
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, SEARCH_LIMIT)
    .filter((chunk) => chunk.relevance >= MIN_RELEVANCE)
}

function byDistance(chunks: SearchResult[]): SearchResult[] {
  return chunks.filter((chunk) => chunk.distance <= MAX_DISTANCE)
}
