import { describe, expect, it } from 'vitest'
import {
  byRelevance,
  closest,
  cosineDistance,
  rankOf,
  scoreQuestion,
  summarize,
} from './metrics.js'

describe('cosineDistance', () => {
  it('is 0 for the same direction, 1 for unrelated and 2 for opposite', () => {
    expect(cosineDistance([1, 0], [3, 0])).toBeCloseTo(0)
    expect(cosineDistance([1, 0], [0, 1])).toBeCloseTo(1)
    expect(cosineDistance([1, 0], [-1, 0])).toBeCloseTo(2)
  })
})

describe('closest', () => {
  it('returns the nearest chunks first, up to the limit', () => {
    const chunks = [
      { content: 'far', vector: [0, 1] },
      { content: 'near', vector: [1, 0.1] },
      { content: 'middle', vector: [1, 1] },
    ]

    expect(closest([1, 0], chunks, 2).map((r) => r.content)).toEqual([
      'near',
      'middle',
    ])
  })
})

describe('byRelevance', () => {
  it('reorders by the reranker score and keeps the best ones', () => {
    const retrieved = [
      { content: 'closest', distance: 0.3 },
      { content: 'second', distance: 0.4 },
      { content: 'third', distance: 0.5 },
    ]

    expect(byRelevance(retrieved, [0.2, 0.9, 0.5], 2)).toEqual([
      { content: 'second', distance: 0.4, relevance: 0.9 },
      { content: 'third', distance: 0.5, relevance: 0.5 },
    ])
  })
})

describe('rankOf', () => {
  const retrieved = [
    { content: 'ARTÍCULO 1. Otra cosa.', distance: 0.3 },
    { content: 'deberá proveer un servicio\nde emergencia', distance: 0.4 },
  ]

  it('finds the quote across line breaks', () => {
    expect(rankOf('proveer un servicio de emergencia', retrieved)).toBe(2)
  })

  it('does not count a chunk that has only part of the quote', () => {
    expect(
      rankOf('proveer un servicio de emergencia a los usuarios', retrieved),
    ).toBeNull()
  })
})

describe('scoreQuestion and summarize', () => {
  it('counts what reached the model after the threshold', () => {
    const results = [
      // Found first and close enough.
      scoreQuestion(
        1,
        'plazo de 48 horas',
        [{ content: 'un plazo de 48 horas', distance: 0.4 }],
        (r) => r.distance <= 0.6,
      ),
      // Found second, but too far to pass the threshold.
      scoreQuestion(
        2,
        'tres (3) años',
        [
          { content: 'otra cosa', distance: 0.5 },
          { content: 'cada tres (3) años', distance: 0.7 },
        ],
        (r) => r.distance <= 0.6,
      ),
      // Not in the regulation, and nothing passed the threshold: correct.
      scoreQuestion(
        3,
        null,
        [{ content: 'algo', distance: 0.8 }],
        (r) => r.distance <= 0.6,
      ),
    ]

    expect(summarize(results)).toEqual({
      answerable: 2,
      unanswerable: 1,
      hitAt1: 0.5,
      hitAtLimit: 1,
      mrr: (1 + 1 / 2) / 2,
      reachedModel: 0.5,
      wronglyRejected: 0,
      correctlyRejected: 1,
      // 20 characters kept for the first question, 9 for the second.
      avgContextChars: (20 + 9) / 2,
    })
  })
})
