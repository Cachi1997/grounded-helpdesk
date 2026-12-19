export interface Chunk {
  content: string
  index: number
}

export interface ChunkOptions {
  maxChars?: number
  overlapChars?: number
}

export function chunkText(text: string, options: ChunkOptions = {}): Chunk[] {
  const chunkSize = options.maxChars ?? 2000
  const overlap = options.overlapChars ?? 200
  // Without this the step would be zero or negative and the loop below
  // would never advance, growing the array until the process runs out of memory.
  if (overlap >= chunkSize) {
    throw new Error('overlapChars must be smaller than maxChars')
  }

  const step = chunkSize - overlap // si chunk es 2000 y overlap 200 arranca de 0 a 2000, despues de 1800 a 3800
  const chunks: Chunk[] = []

  for (let i = 0; i < text.length; i += step) {
    // Verificamos no estar guardando un ultimo chunk de mas, a lo mejor el chunk anterior ya era el ultimo
    if (i > 0 && text.length <= i + overlap) break
    chunks.push({
      content: text.slice(i, i + chunkSize),
      index: chunks.length,
    })
  }
  return chunks
}

// A line that starts an article: "ARTICULO 13º. — PRESION DE AGUA",
// "Artículo 5°.- La Concesionaria...", "Art. 122º.- CONTAMINACION HIDRICA".
// The punctuation after the number tells a heading apart from a sentence that
// merely starts by citing one ("Artículo 44 de la Ley...").
const ARTICLE_HEADING = /^\s*art(?:[ií]culo|\.)\s*\d+\s*[º°o]?\s*[.\-—–:]/i

// A short line that starts a larger part: "CAPITULO VII: DERECHOS Y
// OBLIGACIONES DE LOS USUARIOS", "ANEXO D.- LINEAMIENTOS BASICOS...".
const PART_HEADING = /^\s*(?:cap[ií]tulo|anexo|t[ií]tulo|secci[oó]n)\b/i
const MAX_PART_HEADING_CHARS = 150

// Whether a line carries text of its own, beyond a bare title. Titles are
// written in capitals ("ARTICULO 13º. — PRESION DE AGUA"); an article whose
// text starts on the heading line ("Artículo 5°.- La Concesionaria deberá...")
// has lowercase letters after the number.
function hasText(line: string): boolean {
  if (!isHeading(line)) return true
  const match = ARTICLE_HEADING.exec(line)
  return match !== null && /\p{Ll}/u.test(line.slice(match[0].length))
}

function isHeading(line: string): boolean {
  return (
    ARTICLE_HEADING.test(line) ||
    (PART_HEADING.test(line) && line.length <= MAX_PART_HEADING_CHARS)
  )
}

// Splits a regulation so that each chunk is one article, title included, so
// a search for "corte del servicio" lands on the whole article about it
// instead of on 2000 characters that start mid-sentence.
//
// - A heading with nothing under it (a chapter title right before its first
//   article, or a table of contents) stays with what follows.
// - An article longer than maxChars is split between paragraphs, and every
//   piece after the first starts with the article's heading again, so it still
//   says what it is about.
// - Text with no headings at all is cut by size, like chunkText().
export function chunkByArticle(
  text: string,
  options: ChunkOptions = {},
): Chunk[] {
  const maxChars = options.maxChars ?? 2000

  // 1. Group the lines into sections, each starting at a heading.
  const sections: string[][] = [[]]
  let hasBody = false
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    if (isHeading(line) && hasBody) {
      sections.push([])
      hasBody = false
    }
    if (hasText(line)) hasBody = true
    sections[sections.length - 1].push(line.trim())
  }

  if (sections.length === 1 && !sections[0].some(isHeading)) {
    return chunkText(text, options)
  }

  // 2. Each section is one chunk, or several if it is too long.
  const pieces = sections.flatMap((lines) => splitSection(lines, maxChars))
  return pieces.map((content, index) => ({ content, index }))
}

function splitSection(lines: string[], maxChars: number): string[] {
  const whole = lines.join('\n')
  if (whole.length <= maxChars) return [whole]

  // The heading repeated on every piece: the last heading before the body
  // ("ARTICULO 78º. — FACTURACION Y COBRO", not the chapter above it). A
  // section that is all headings, like a table of contents, gets none.
  const firstBody = lines.findIndex(hasText)
  const heading =
    firstBody === -1
      ? ''
      : isHeading(lines[firstBody])
        ? (ARTICLE_HEADING.exec(lines[firstBody])?.[0] ?? '')
        : firstBody > 0
          ? lines[firstBody - 1]
          : ''
  const prefix = heading.length < maxChars / 2 ? heading : ''

  const pieces: string[] = []
  let current = ''
  const flush = () => {
    if (current !== '') pieces.push(current)
    current = ''
  }

  for (const line of lines) {
    // Room left in a piece that starts with the prefix.
    const room = maxChars - (prefix ? prefix.length + 1 : 0)
    // A paragraph too long for any piece is cut by size.
    const parts =
      line.length > room
        ? chunkText(line, {
            maxChars: room,
            overlapChars: Math.floor(room / 10),
          }).map((chunk) => chunk.content)
        : [line]

    for (const part of parts) {
      if (current !== '' && current.length + 1 + part.length > maxChars) {
        flush()
      }
      if (current === '' && pieces.length > 0 && prefix) {
        current = prefix
      }
      current = current === '' ? part : `${current}\n${part}`
    }
  }
  flush()
  return pieces
}
