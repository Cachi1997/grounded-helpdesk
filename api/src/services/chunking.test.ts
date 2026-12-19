import { describe, expect, it } from 'vitest'
import { chunkByArticle, chunkText } from './chunking.js'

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

describe('chunkByArticle', () => {
  it('makes one chunk per article, heading included', () => {
    const text = [
      'ARTICULO 13º. — PRESION DE AGUA',
      'Se medirá antes de la llave de paso.',
      'ARTICULO 14º. — CAUDAL DE AGUA',
      'El caudal será suficiente.',
    ].join('\n')

    expect(chunkByArticle(text).map((chunk) => chunk.content)).toEqual([
      'ARTICULO 13º. — PRESION DE AGUA\nSe medirá antes de la llave de paso.',
      'ARTICULO 14º. — CAUDAL DE AGUA\nEl caudal será suficiente.',
    ])
  })

  it('recognizes the usual ways of writing an article heading', () => {
    const text = [
      'Artículo 5°.- La Concesionaria deberá informar.',
      'Art. 122º.- CONTAMINACION HIDRICA',
      'Texto.',
      'ARTICULO 1º.',
      'Texto.',
    ].join('\n')

    expect(chunkByArticle(text)).toHaveLength(3)
  })

  it('does not split where a sentence merely cites an article', () => {
    const text = [
      'ARTICULO 78º. — FACTURACION',
      'Las facturas tendrán fuerza ejecutiva, según',
      'Artículo 44 de la Ley Nº 13.577.',
    ].join('\n')

    expect(chunkByArticle(text)).toHaveLength(1)
  })

  it('keeps a chapter title with the first article under it', () => {
    const text = [
      'ARTICULO 57º. — OTRO',
      'Texto.',
      'CAPITULO VII: DERECHOS Y OBLIGACIONES DE LOS USUARIOS',
      'ARTICULO 58º. — DERECHOS',
      'Los usuarios tienen derechos.',
    ].join('\n')

    expect(chunkByArticle(text)[1].content).toBe(
      'CAPITULO VII: DERECHOS Y OBLIGACIONES DE LOS USUARIOS\n' +
        'ARTICULO 58º. — DERECHOS\nLos usuarios tienen derechos.',
    )
  })

  it('splits a long article between paragraphs and repeats its heading', () => {
    const text = [
      'ARTICULO 81º. — CORTE',
      'Primer párrafo del artículo.', // 28 characters
      'Segundo párrafo del artículo.', // 29 characters
    ].join('\n')

    expect(
      chunkByArticle(text, { maxChars: 55 }).map((chunk) => chunk.content),
    ).toEqual([
      'ARTICULO 81º. — CORTE\nPrimer párrafo del artículo.',
      'ARTICULO 81º. — CORTE\nSegundo párrafo del artículo.',
    ])
  })

  it('never makes a chunk longer than maxChars', () => {
    const text = `ARTICULO 1º. — LARGO\n${'palabra '.repeat(100)}`

    const chunks = chunkByArticle(text, { maxChars: 120 })

    expect(chunks.length).toBeGreaterThan(1)
    for (const chunk of chunks) {
      expect(chunk.content.length).toBeLessThanOrEqual(120)
    }
  })

  it('cuts by size when the text has no headings', () => {
    const text = 'Sin artículos. '.repeat(300)

    expect(chunkByArticle(text)).toEqual(chunkText(text))
  })

  it('numbers the chunks in order', () => {
    const text = 'ARTICULO 1º.\nUno.\nARTICULO 2º.\nDos.'

    expect(chunkByArticle(text).map((chunk) => chunk.index)).toEqual([0, 1])
  })
})
