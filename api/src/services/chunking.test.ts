import { describe, expect, it } from 'vitest'
import { chunkText } from './chunking.js'

describe('chunkText', () => {
  it('returns an empty list when the text is empty', () => {
    expect(chunkText('')).toEqual([])
  })

  it('returns a single chunk when the text is shorter than the chunk size', () => {
    const result = chunkText('Los cortes deben avisarse con 48 horas.')

    expect(result).toHaveLength(1)
    expect(result[0]).toEqual({
      content: 'Los cortes deben avisarse con 48 horas.',
      index: 0,
    })
  })

  it('splits long text into chunks of at most maxChars', () => {
    // 20 characters, chunks of 10, step of 7 (10 - 3).
    const result = chunkText('ABCDEFGHIJKLMNOPQRST', {
      maxChars: 10,
      overlapChars: 3,
    })

    expect(result.map((chunk) => chunk.content)).toEqual([
      'ABCDEFGHIJ', // 0-9
      'HIJKLMNOPQ', // 7-16
      'OPQRST', // 14-19, shorter because the text ends
    ])
  })

  it('numbers the chunks in order starting at zero', () => {
    const result = chunkText('ABCDEFGHIJKLMNOPQRST', {
      maxChars: 10,
      overlapChars: 3,
    })

    expect(result.map((chunk) => chunk.index)).toEqual([0, 1, 2])
  })

  it('repeats the last overlapChars characters at the start of the next chunk', () => {
    const result = chunkText('ABCDEFGHIJKLMNOPQRST', {
      maxChars: 10,
      overlapChars: 3,
    })

    for (let i = 0; i < result.length - 1; i++) {
      const tail = result[i].content.slice(-3)
      const head = result[i + 1].content.slice(0, 3)
      expect(head).toBe(tail)
    }
  })

  it('does not emit a trailing chunk already contained in the previous one', () => {
    // 17 characters, chunks of 10, step of 7. The third iteration would start
    // at 14 and only repeat text the second chunk already covers.
    const result = chunkText('ABCDEFGHIJKLMNOPQ', {
      maxChars: 10,
      overlapChars: 3,
    })

    expect(result.map((chunk) => chunk.content)).toEqual([
      'ABCDEFGHIJ',
      'HIJKLMNOPQ',
    ])
  })

  it('throws when the overlap is not smaller than the chunk size', () => {
    expect(() =>
      chunkText('cualquier texto', { maxChars: 10, overlapChars: 10 }),
    ).toThrow('overlapChars must be smaller than maxChars')

    expect(() =>
      chunkText('cualquier texto', { maxChars: 10, overlapChars: 15 }),
    ).toThrow()
  })
})
