import { postToVoyage, VOYAGE_BASE_URL } from './voyage.js'

export type EmbeddingInputType = 'document' | 'query'

export interface EmbeddingProvider {
  readonly model: string
  embed(texts: string[], inputType: EmbeddingInputType): Promise<number[][]>
}

interface VoyageEmbeddingResponse {
  data: { embedding: number[]; index: number }[]
}

export function createVoyageEmbeddingProvider(
  apiKey: string,
  baseUrl = VOYAGE_BASE_URL,
): EmbeddingProvider {
  const model = 'voyage-4'

  return {
    model,

    async embed(texts, inputType) {
      const payload = await postToVoyage<VoyageEmbeddingResponse>(
        apiKey,
        baseUrl,
        '/embeddings',
        { input: texts, model, input_type: inputType },
      )

      return payload.data
        .sort((a, b) => a.index - b.index)
        .map((item) => item.embedding)
    },
  }
}
