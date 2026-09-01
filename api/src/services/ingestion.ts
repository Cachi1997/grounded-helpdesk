import { pool } from '../db.js'
import { chunkText } from './chunking.js'
import type { EmbeddingProvider } from './embeddings.js'

export async function ingestDocument(
  voyage: EmbeddingProvider,
  title: string,
  text: string,
): Promise<string> {
  const inserted = await pool.query(
    `INSERT INTO documents (title, mime_type, status)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [title, 'text/plain', 'pending'],
  )

  const documentId: string = inserted.rows[0].id

  try {
    // We split the text here
    const chunks = chunkText(text)

    // Here we create vectors for each text splitted
    const vectors = await voyage.embed(
      chunks.map((c) => c.content),
      'document',
    )

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i]

      await pool.query(
        `INSERT INTO chunks
           (document_id, chunk_index, content, token_count, embedding, embedding_model)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          documentId,
          chunk.index,
          chunk.content,
          // Estimation: roughly 4 characters per token. Used for prompt budgeting only.
          Math.ceil(chunk.content.length / 4),
          // pg does not know the pgvector type, so the vector travels as text.
          JSON.stringify(vectors[i]),
          voyage.model,
        ],
      )
    }

    await pool.query(
      `UPDATE documents
       SET status = 'ready', updated_at = now()
       WHERE id = $1`,
      [documentId],
    )
    return documentId
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)

    await pool.query(
      `UPDATE documents
       SET status = 'failed', error_message = $2, updated_at = now()
       WHERE id = $1`,
      [documentId, message],
    )

    throw error
  }
}
