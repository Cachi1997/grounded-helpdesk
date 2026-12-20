import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import type { Reranker } from './reranking.js'
import { findRelevantChunks, type SearchResult } from './retrieval.js'

export interface Answer {
  answer: string
  sources: SearchResult[]
}

export function buildAnswerPrompt(
  question: string,
  chunks: SearchResult[],
): string {
  const context = chunks
    .map((chunk, i) => `[${i + 1}] ${chunk.content}`)
    .join('\n\n')

  return [
    'You answer questions about regulations and policies.',
    'Answer using ONLY the information in the fragments below.',
    'If the answer is not in the fragments, say that the information is not in the loaded documents.',
    'Do not make up deadlines, numbers or articles.',
    'Cite the number of each fragment you use in square brackets, for example [1].',
    'Answer in the same language as the question, briefly and clearly.',
    '',
    'FRAGMENTS:',
    context,
    '',
    `QUESTION: ${question}`,
  ].join('\n')
}

// Used when retrieval finds nothing. The model only has to say so in the
// user's language; it gets no fragments and is told not to answer, so it has
// nothing to build an invented answer from.
export function buildNotFoundPrompt(question: string): string {
  return [
    'No document fragments matched the question below.',
    'Tell the user, in the same language as the question, that the information is not in the loaded documents.',
    'Do not answer the question itself.',
    '',
    `QUESTION: ${question}`,
  ].join('\n')
}

export async function answerQuestion(
  voyage: EmbeddingProvider,
  generator: TextGenerator,
  question: string,
  reranker?: Reranker,
): Promise<Answer> {
  const chunks = await findRelevantChunks(voyage, question, reranker)

  if (chunks.length === 0) {
    const answer = await generator.generate(buildNotFoundPrompt(question))
    return { answer, sources: [] }
  }

  const answer = await generator.generate(buildAnswerPrompt(question, chunks))
  return { answer, sources: chunks }
}
