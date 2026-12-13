import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { searchChunks, type SearchResult } from './retrieval.js'

export interface Answer {
  answer: string
  sources: SearchResult[]
}

const NOT_FOUND = 'No encontré esa información en los documentos cargados.'

function buildPrompt(question: string, chunks: SearchResult[]): string {
  const context = chunks
    .map((chunk, i) => `[${i + 1}] ${chunk.content}`)
    .join('\n\n')

  return [
    'Sos un asistente que responde preguntas sobre reglamentos y normativas.',
    'Respondé la pregunta usando SOLAMENTE la información de los fragmentos de abajo.',
    `Si la respuesta no está en los fragmentos, respondé exactamente: "${NOT_FOUND}"`,
    'No inventes plazos, números ni artículos.',
    'Citá entre corchetes el número del fragmento que usaste, por ejemplo [1].',
    'Respondé en español, de forma breve y clara.',
    '',
    'FRAGMENTOS:',
    context,
    '',
    `PREGUNTA: ${question}`,
  ].join('\n')
}

export async function answerQuestion(
  voyage: EmbeddingProvider,
  generator: TextGenerator,
  question: string,
): Promise<Answer> {
  const chunks = await searchChunks(voyage, question)

  // No documents indexed yet, or nothing matched: skip the model call.
  if (chunks.length === 0) {
    return { answer: NOT_FOUND, sources: [] }
  }

  const prompt = buildPrompt(question, chunks)
  const answer = await generator.generate(prompt)

  return { answer, sources: chunks }
}
