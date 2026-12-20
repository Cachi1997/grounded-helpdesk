import { afterEach, describe, expect, it, vi } from 'vitest'
import { createVoyageReranker } from './reranking.js'

// Replaces fetch with one that answers every request with `body`, and
// records what was sent.
function fakeVoyage(status: number, body: unknown) {
  const fetchMock = vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json' },
      }),
  )
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createVoyageReranker', () => {
  it('returns the scores in the order the texts were sent', async () => {
    // Voyage sorts its answer by score, highest first.
    fakeVoyage(200, {
      data: [
        { index: 2, relevance_score: 0.81 },
        { index: 0, relevance_score: 0.37 },
        { index: 1, relevance_score: 0.24 },
      ],
    })

    const scores = await createVoyageReranker('key').rerank('¿Plan de pagos?', [
      'Art. 81',
      'Art. 17',
      'Art. 80',
    ])

    expect(scores).toEqual([0.37, 0.24, 0.81])
  })

  it('sends the question, the texts and the model', async () => {
    const fetchMock = fakeVoyage(200, { data: [] })

    await createVoyageReranker(
      'key',
      'rerank-3-lite',
      'http://voyage.test',
    ).rerank('¿Plan de pagos?', ['Art. 80'])

    expect(fetchMock).toHaveBeenCalledWith(
      'http://voyage.test/rerank',
      expect.objectContaining({ method: 'POST' }),
    )
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(init.body as string)).toEqual({
      query: '¿Plan de pagos?',
      documents: ['Art. 80'],
      model: 'rerank-3-lite',
    })
  })

  it('does not call Voyage when there is nothing to score', async () => {
    const fetchMock = fakeVoyage(200, { data: [] })

    expect(await createVoyageReranker('key').rerank('¿Algo?', [])).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it("reports Voyage's error detail", async () => {
    fakeVoyage(429, { detail: 'You have exceeded your rate limit.' })

    await expect(
      createVoyageReranker('key').rerank('¿Algo?', ['Art. 1']),
    ).rejects.toThrow(
      'Voyage API error 429: You have exceeded your rate limit.',
    )
  })
})
