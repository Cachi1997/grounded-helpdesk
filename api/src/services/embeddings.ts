export type EmbeddingInputType = 'document' | 'query'

export interface EmbeddingProvider {
  readonly model: string
  embed(texts: string[], inputType: EmbeddingInputType): Promise<number[][]>
}

interface VoyageEmbeddingResponse {
  data: { embedding: number[]; index: number }[]
}

// Gives up on a request after this long instead of waiting forever. Voyage
// usually answers in under a second.
export const VOYAGE_TIMEOUT_MS = 30_000

export function createVoyageEmbeddingProvider(
  apiKey: string,
  baseUrl = 'https://api.voyageai.com/v1',
): EmbeddingProvider {
  const model = 'voyage-4'

  return {
    model,

    async embed(texts, inputType) {
      const response = await fetch(`${baseUrl}/embeddings`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          input: texts,
          model,
          input_type: inputType,
        }),
        signal: AbortSignal.timeout(VOYAGE_TIMEOUT_MS),
      })

      if (!response.ok) {
        // Errors come as { "detail": "..." }. The detail alone is what an
        // agent sees on the documents page; the raw JSON is kept only if the
        // body is something else.
        const body = await response.text()
        let detail = body
        try {
          detail = JSON.parse(body).detail ?? body
        } catch {
          // Not JSON: keep the text as it came.
        }
        throw new Error(`Voyage API error ${response.status}: ${detail}`)
      }

      const payload = (await response.json()) as VoyageEmbeddingResponse

      return payload.data
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding)
    },
  }
}
