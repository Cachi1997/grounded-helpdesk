import { postToVoyage, VOYAGE_BASE_URL } from './voyage.js'

// A reranker reads the question together with each text and scores how well
// the text answers it. Search by vectors compares a summary of the question
// with a summary of each chunk, made separately, so "recolección de basura"
// and an article on "residuos peligrosos" look alike; reading both together
// tells them apart. It is slower than comparing vectors, so it only reorders
// the chunks that vector search already found.
export interface Reranker {
  readonly model: string
  // One score per text, in the same order as the texts: higher is more
  // relevant.
  rerank(question: string, texts: string[]): Promise<number[]>
}

interface VoyageRerankResponse {
  data: { index: number; relevance_score: number }[]
}

export function createVoyageReranker(
  apiKey: string,
  model = 'rerank-3',
  baseUrl = VOYAGE_BASE_URL,
): Reranker {
  return {
    model,

    async rerank(question, texts) {
      if (texts.length === 0) return []

      const payload = await postToVoyage<VoyageRerankResponse>(
        apiKey,
        baseUrl,
        '/rerank',
        { query: question, documents: texts, model },
      )

      // Voyage returns the texts sorted by score; put them back in the order
      // they were sent.
      const scores = new Array<number>(texts.length)
      for (const item of payload.data) scores[item.index] = item.relevance_score
      return scores
    },
  }
}

// How many chunks vector search hands to the reranker. On the evaluation the
// chunk with the answer was always among the closest 10. More would leave
// room for messier documents, but every candidate costs tokens: 10 chunks of
// one article each is about 3,000 per question, so Voyage's free tier
// (10,000 tokens per minute) takes about three questions a minute.
export const RERANK_CANDIDATES = 10

// Chunks the reranker scores below this are dropped before building the
// prompt. On the evaluation (api/eval/results.md), the chunk with the answer
// scored 0.62-0.94 and the best chunk for questions the regulation does not
// answer 0.39-0.61. A minimum of 0.6 would reject more of those, but leaves
// only 0.02 below the lowest real answer; 0.5 keeps every answer with room to
// spare and still rejects some. As with the distance threshold, it leans low
// on purpose: an unrelated chunk that slips through is still caught by the
// prompt, while a dropped answer is lost.
export const MIN_RELEVANCE = 0.5
