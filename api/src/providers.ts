import {
  createVoyageEmbeddingProvider,
  type EmbeddingProvider,
} from './services/embeddings.js'
import {
  createGeminiTextGenerator,
  type TextGenerator,
} from './services/generation.js'
import { createVoyageReranker, type Reranker } from './services/reranking.js'

// The real Voyage and Gemini clients, built from the API keys in the
// environment. Shared by the API (index.ts) and the worker (worker.ts), so
// both fail at startup, with a clear message, if a key is missing.
export function createProviders(): {
  voyage: EmbeddingProvider
  generator: TextGenerator
  reranker: Reranker
} {
  const voyageKey = process.env.VOYAGE_API_KEY
  if (!voyageKey) {
    throw new Error('VOYAGE_API_KEY is not set')
  }
  const geminiKey = process.env.GEMINI_API_KEY
  if (!geminiKey) {
    throw new Error('GEMINI_API_KEY is not set')
  }
  return {
    voyage: createVoyageEmbeddingProvider(voyageKey),
    generator: createGeminiTextGenerator(geminiKey),
    reranker: createVoyageReranker(voyageKey),
  }
}
