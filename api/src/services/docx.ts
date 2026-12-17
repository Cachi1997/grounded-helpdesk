// Turns an uploaded Word document (.docx) into plain text for ingestion.
//
// A .docx is a zip of XML files where every paragraph, heading and table cell
// is marked as such, so the text comes out in reading order. That is why only
// .docx is accepted for now: a PDF only stores where each letter is drawn on
// the page, and the paragraphs have to be guessed back.

import mammoth from 'mammoth'

export const DOCX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'

export class DocxError extends Error {}

// mammoth converts the document to simple HTML (<h1>, <p>, <table>...). We
// ask for HTML instead of its plain-text mode because plain text puts every
// table cell on a line of its own, and a row like "Facturación | 10 días
// hábiles" would lose which deadline belongs to which complaint.
// Headers and footers (page numbers, "Internal use") are left out by mammoth.
export async function extractDocxText(buffer: Buffer): Promise<string> {
  let html: string
  try {
    const result = await mammoth.convertToHtml(
      { buffer },
      // Images are not indexed. Without this mammoth embeds each one in the
      // HTML as a long base64 string, only for us to throw it away.
      { convertImage: mammoth.images.imgElement(async () => ({ src: '' })) },
    )
    html = result.value
  } catch {
    // Not a zip, or a zip that is not a Word document.
    throw new DocxError('This file could not be read as a Word document.')
  }

  const text = htmlToText(html)
  if (!text) {
    throw new DocxError('The document has no text.')
  }
  return text
}

// mammoth writes this HTML itself, so its shape is known: no attributes worth
// keeping, no scripts, no comments. That makes a few replacements enough.
function htmlToText(html: string): string {
  return (
    html
      // One line per table row, cells (<td>, or <th> in header rows) separated
      // by " | ".
      .replace(/<tr>(.*?)<\/tr>/gs, (_, row: string) => {
        const cells = [...row.matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/gs)].map(
          ([, cell]) => stripTags(cell.replace(/<\/p>/g, ' ')).trim(),
        )
        return cells.join(' | ') + '\n'
      })
      // A blank line after each paragraph, heading, list item and table.
      .replace(/<\/(p|h[1-6]|li|table)>/g, '\n\n')
      .replace(/<br \/>/g, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      // Last, so "&amp;lt;" (the text "&lt;") does not become "<".
      .replace(/&amp;/g, '&')
      .replace(/\n{3,}/g, '\n\n')
      .trim()
  )
}

function stripTags(html: string): string {
  return html.replace(/<[^>]+>/g, '')
}
