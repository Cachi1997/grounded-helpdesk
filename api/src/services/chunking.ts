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
