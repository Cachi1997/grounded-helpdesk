import { readFile } from 'node:fs/promises'
import { describe, expect, it } from 'vitest'
import { DocxError, extractDocxText } from './docx.js'

// The fixtures are real .docx files. regulation.docx has a heading, three
// articles with blank paragraphs between them, a table, a page break, and a
// header and a footer with the page number on every page. empty.docx has
// only blank paragraphs.
function fixture(name: string): Promise<Buffer> {
  return readFile(new URL(`../../test-fixtures/${name}`, import.meta.url))
}

describe('extractDocxText', () => {
  it('returns the text in reading order, one table row per line', async () => {
    const text = await extractDocxText(await fixture('regulation.docx'))

    expect(text).toBe(
      [
        'REGLAMENTO DEL SERVICIO DE AGUA POTABLE',
        '',
        'ARTÍCULO 1. La prestadora debe responder todo reclamo por escrito.',
        '',
        'ARTÍCULO 2. Los plazos máximos de respuesta son los siguientes:',
        '',
        'Tipo de reclamo | Plazo',
        'Falta de servicio | 24 horas',
        'Facturación | 10 días hábiles',
        '',
        'ARTÍCULO 3. El usuario puede recurrir al Ente (Agua & Cloacas) si no recibe respuesta.',
      ].join('\n'),
    )
  })

  it('leaves out headers and footers, which repeat on every page', async () => {
    const text = await extractDocxText(await fixture('regulation.docx'))

    expect(text).not.toContain('Uso interno')
    expect(text).not.toContain('Página')
  })

  it('rejects a document with no text', async () => {
    await expect(extractDocxText(await fixture('empty.docx'))).rejects.toThrow(
      new DocxError('The document has no text.'),
    )
  })

  it('rejects a file that is not a Word document', async () => {
    const notADocx = Buffer.from('ARTÍCULO 1. Plain text renamed to .docx')

    await expect(extractDocxText(notADocx)).rejects.toThrow(
      new DocxError('This file could not be read as a Word document.'),
    )
  })
})
