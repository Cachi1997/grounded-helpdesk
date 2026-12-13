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

    // The chunks and the 'ready' status are saved as one unit: either all of
    // them are written or none is. A transaction needs every statement on the
    // same connection, so we take one from the pool instead of pool.query.
    // The connection is taken only now, after the call to Voyage, so it is not
    // held idle while waiting on the network.
    const client = await pool.connect()
    try {
      await client.query('BEGIN')

      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i]

        await client.query(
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

      await client.query(
        `UPDATE documents
         SET status = 'ready', updated_at = now()
         WHERE id = $1`,
        [documentId],
      )

      await client.query('COMMIT')
    } catch (error) {
      // Undo every chunk written so far, then let the outer catch mark the
      // document as failed.
      await client.query('ROLLBACK')
      throw error
    } finally {
      // Always hand the connection back, or the pool runs out of them.
      client.release()
    }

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
