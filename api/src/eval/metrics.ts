// The arithmetic of the retrieval evaluation, kept apart from Voyage and the
// file system so it can be unit-tested.

// The same distance pgvector's <=> operator computes: 0 for vectors pointing
// the same way, 1 for unrelated ones, 2 for opposite ones.
export function cosineDistance(a: number[], b: number[]): number {
  let dot = 0
  let normA = 0
  let normB = 0
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i]
    normA += a[i] * a[i]
    normB += b[i] * b[i]
  }
  return 1 - dot / (Math.sqrt(normA) * Math.sqrt(normB))
}

export interface Retrieved {
  content: string
  distance: number
  // The reranker's score, when one reordered the results.
  relevance?: number
}

// Reorders retrieved chunks by the reranker's scores, highest first, and
// keeps the best `limit`.
export function byRelevance(
  retrieved: Retrieved[],
  scores: number[],
  limit: number,
): Retrieved[] {
  return retrieved
    .map((r, i) => ({ ...r, relevance: scores[i] }))
    .sort((a, b) => b.relevance - a.relevance)
    .slice(0, limit)
}

// The chunks closest to the question, closest first, the way searchChunks()
// returns them from the database.
export function closest(
  question: number[],
  chunks: { content: string; vector: number[] }[],
  limit: number,
): Retrieved[] {
  return chunks
    .map((chunk) => ({
      content: chunk.content,
      distance: cosineDistance(question, chunk.vector),
    }))
    .sort((a, b) => a.distance - b.distance)
    .slice(0, limit)
}

// Line breaks inside the regulation should not decide whether a quote is
// "in" a chunk.
function normalize(text: string): string {
  return text.replace(/\s+/g, ' ')
}

// Position (1 = first) of the first retrieved chunk that contains the whole
// evidence quote, or null if none does. A chunk with only half the quote does
// not count: the model would not see the full answer either.
export function rankOf(
  evidence: string,
  retrieved: Retrieved[],
): number | null {
  const quote = normalize(evidence)
  const index = retrieved.findIndex((r) => normalize(r.content).includes(quote))
  return index === -1 ? null : index + 1
}

export interface QuestionResult {
  id: number
  answerable: boolean
  // Where the evidence was among the top chunks, before the threshold.
  rank: number | null
  // Whether the evidence survived the relevance threshold, so the model
  // would actually get it.
  keptEvidence: boolean
  // How many chunks, and how much text, survived the threshold and would be
  // sent to the model.
  keptChunks: number
  keptChars: number
  closestDistance: number
  // The best reranker score, when there was a reranker.
  topRelevance: number | null
}

// `keep` is the relevance filter the app applies before building the
// prompt: a maximum distance, or a minimum reranker score.
export function scoreQuestion(
  id: number,
  evidence: string | null,
  retrieved: Retrieved[],
  keep: (r: Retrieved) => boolean,
): QuestionResult {
  const kept = retrieved.filter(keep)
  return {
    id,
    answerable: evidence !== null,
    rank: evidence === null ? null : rankOf(evidence, retrieved),
    keptEvidence: evidence !== null && rankOf(evidence, kept) !== null,
    keptChunks: kept.length,
    keptChars: kept.reduce((sum, r) => sum + r.content.length, 0),
    closestDistance: Math.min(...retrieved.map((r) => r.distance)),
    topRelevance: retrieved[0]?.relevance ?? null,
  }
}

export interface Summary {
  answerable: number
  unanswerable: number
  // Share of answerable questions whose evidence was the first chunk.
  hitAt1: number
  // Share whose evidence was anywhere in the top chunks.
  hitAtLimit: number
  // Mean reciprocal rank: 1 if always first, 0.5 if always second, 0 if never
  // found. One number for "how high up the answer usually is".
  mrr: number
  // Share whose evidence reached the model after the threshold.
  reachedModel: number
  // Share of answerable questions left with no chunk at all, which the app
  // would answer with "not in the loaded documents".
  wronglyRejected: number
  // Share of unanswerable questions left with no chunk at all, as they
  // should be.
  correctlyRejected: number
  // Average text sent to the model per answerable question.
  avgContextChars: number
}

export function summarize(results: QuestionResult[]): Summary {
  const answerable = results.filter((r) => r.answerable)
  const unanswerable = results.filter((r) => !r.answerable)
  const share = (
    list: QuestionResult[],
    test: (r: QuestionResult) => boolean,
  ) => (list.length === 0 ? 0 : list.filter(test).length / list.length)

  return {
    answerable: answerable.length,
    unanswerable: unanswerable.length,
    hitAt1: share(answerable, (r) => r.rank === 1),
    hitAtLimit: share(answerable, (r) => r.rank !== null),
    mrr:
      answerable.length === 0
        ? 0
        : answerable.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) /
          answerable.length,
    reachedModel: share(answerable, (r) => r.keptEvidence),
    wronglyRejected: share(answerable, (r) => r.keptChunks === 0),
    correctlyRejected: share(unanswerable, (r) => r.keptChunks === 0),
    avgContextChars:
      answerable.length === 0
        ? 0
        : answerable.reduce((sum, r) => sum + r.keptChars, 0) /
          answerable.length,
  }
}
