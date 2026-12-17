import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import { answerQuestion } from './answering.js'
import type { EmbeddingProvider } from './embeddings.js'
import type { TextGenerator } from './generation.js'
import { addIndexedDocument } from '../test-helpers.js'

const fakeEmbeddings: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => Array(1024).fill(0.1))
  },
}

// Vectors with half their numbers flipped sit at distance 1 from the question,
// far beyond the relevance threshold.
const unrelatedEmbeddings: EmbeddingProvider = {
  model: 'fake-embedding-model',
  async embed(texts) {
    return texts.map(() => [...Array(512).fill(0.1), ...Array(512).fill(-0.1)])
  },
}

// Stand-in for Gemini: remembers every prompt it receives and always replies
// with the same text, so tests can inspect what would have been sent.
function recordingGenerator() {
  const prompts: string[] = []
  const generator: TextGenerator = {
    model: 'fake-text-model',
    async generate(prompt) {
      prompts.push(prompt)
      return 'fake answer'
    },
  }
  return { generator, prompts }
}

beforeEach(async () => {
  await pool.query('TRUNCATE documents CASCADE')
})

afterAll(async () => {
  await pool.end()
})

describe('answerQuestion', () => {
  it('sends the retrieved fragments and the question to the model', async () => {
    await addIndexedDocument(
      fakeEmbeddings,
      'Water regulation',
      'Supply cuts must be announced 48 hours in advance.',
    )
    const { generator, prompts } = recordingGenerator()

    const result = await answerQuestion(
      fakeEmbeddings,
      generator,
      'How much notice is needed?',
    )

    expect(result.answer).toBe('fake answer')
    expect(result.sources).toHaveLength(1)

    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain(
      '[1] Supply cuts must be announced 48 hours in advance.',
    )
    expect(prompts[0]).toContain('QUESTION: How much notice is needed?')
    expect(prompts[0]).toContain('same language as the question')
  })

  it('asks the model only to report that nothing was found when there are no fragments', async () => {
    const { generator, prompts } = recordingGenerator()

    const result = await answerQuestion(
      fakeEmbeddings,
      generator,
      '¿Cuánto cuesta el agua?',
    )

    expect(result.sources).toEqual([])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain('Do not answer the question itself.')
    expect(prompts[0]).not.toContain('FRAGMENTS:')
  })

  it('leaves out fragments farther than the relevance threshold', async () => {
    await addIndexedDocument(
      fakeEmbeddings,
      'Close',
      'Fragment about water cuts.',
    )
    await addIndexedDocument(
      unrelatedEmbeddings,
      'Far',
      'Fragment about something else.',
    )
    const { generator, prompts } = recordingGenerator()

    const result = await answerQuestion(
      fakeEmbeddings,
      generator,
      'How much notice is needed?',
    )

    expect(result.sources.map((s) => s.content)).toEqual([
      'Fragment about water cuts.',
    ])
    expect(prompts[0]).not.toContain('Fragment about something else.')
  })

  it('treats a question with only distant fragments as not found', async () => {
    await addIndexedDocument(
      unrelatedEmbeddings,
      'Far',
      'Fragment about something else.',
    )
    const { generator, prompts } = recordingGenerator()

    const result = await answerQuestion(
      fakeEmbeddings,
      generator,
      'How much does water cost?',
    )

    expect(result.sources).toEqual([])
    expect(prompts[0]).toContain('Do not answer the question itself.')
  })
})
