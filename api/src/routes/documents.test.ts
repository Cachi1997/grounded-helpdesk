import { readFile } from 'node:fs/promises'
import Fastify from 'fastify'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { pool } from '../db.js'
import { createAgent, login } from '../services/auth.js'
import { DOCX_MIME_TYPE } from '../services/docx.js'
import { addAuthentication, authRoutes } from './auth.js'
import { documentRoutes, MAX_UPLOAD_MB } from './documents.js'

const app = Fastify()
addAuthentication(app)
app.register(authRoutes)
app.register(documentRoutes)

let token: string

const regulation = await readFile(
  new URL('../../test-fixtures/regulation.docx', import.meta.url),
)

// Sends a form the way a browser does, as multipart/form-data. Response
// builds the body and its Content-Type (with the boundary that separates the
// parts) from a FormData, so no extra library is needed.
async function upload(
  file: { name: string; content: Buffer } | null,
  title?: string,
  authorization = `Bearer ${token}`,
) {
  const form = new FormData()
  if (title !== undefined) form.append('title', title)
  if (file)
    form.append('file', new Blob([new Uint8Array(file.content)]), file.name)
  const encoded = new Response(form)

  return app.inject({
    method: 'POST',
    url: '/documents/upload',
    headers: {
      authorization,
      'content-type': encoded.headers.get('content-type')!,
    },
    payload: Buffer.from(await encoded.arrayBuffer()),
  })
}

async function storedDocuments() {
  const result = await pool.query(
    'SELECT title, mime_type, status FROM documents ORDER BY created_at',
  )
  return result.rows
}

beforeAll(async () => {
  await app.ready()
})

beforeEach(async () => {
  await pool.query('TRUNCATE documents, agents CASCADE')
  await createAgent('ana@example.test', 'Ana', 'a long test password')
  token = (await login('ana@example.test', 'a long test password'))!.token
})

afterAll(async () => {
  await app.close()
  await pool.end()
})

describe('POST /documents/upload', () => {
  it('stores a Word document for the worker, named after the file', async () => {
    const response = await upload({
      name: 'Reglamento de agua.docx',
      content: regulation,
    })

    expect(response.statusCode).toBe(201)
    expect(response.json()).toMatchObject({ title: 'Reglamento de agua' })
    expect(await storedDocuments()).toEqual([
      {
        title: 'Reglamento de agua',
        mime_type: DOCX_MIME_TYPE,
        status: 'pending',
      },
    ])

    // Indexing is the worker's job; the text is already split into chunks,
    // one per article, and the table rows reach them whole, so they can be
    // cited.
    const chunks = await pool.query(
      'SELECT content FROM chunks ORDER BY chunk_index',
    )
    expect(chunks.rows.map((row) => row.content)).toContainEqual(
      expect.stringContaining('Facturación | 10 días hábiles'),
    )
  })

  it('uses the title typed in the form over the file name', async () => {
    const response = await upload(
      { name: 'reglamento-v3-final.docx', content: regulation },
      'Reglamento del servicio de agua',
    )

    expect(response.json().title).toBe('Reglamento del servicio de agua')
  })

  it('accepts the extension in capitals', async () => {
    const response = await upload({
      name: 'REGLAMENTO.DOCX',
      content: regulation,
    })

    expect(response.statusCode).toBe(201)
    expect(response.json().title).toBe('REGLAMENTO')
  })

  it('explains how to convert an old .doc file', async () => {
    const response = await upload({ name: 'viejo.doc', content: regulation })

    expect(response.statusCode).toBe(400)
    expect(response.json().message).toBe(
      'Old Word files (.doc) are not supported. Open it in Word and save it as .docx.',
    )
    expect(await storedDocuments()).toEqual([])
  })

  it('rejects other kinds of files', async () => {
    const response = await upload({
      name: 'reglamento.pdf',
      content: regulation,
    })

    expect(response.statusCode).toBe(400)
    expect(response.json().message).toBe(
      'Only Word documents (.docx) are supported.',
    )
  })

  it('rejects a file that only has the .docx name', async () => {
    const response = await upload({
      name: 'renamed.docx',
      content: Buffer.from('plain text'),
    })

    expect(response.statusCode).toBe(400)
    expect(response.json().message).toBe(
      'This file could not be read as a Word document.',
    )
    expect(await storedDocuments()).toEqual([])
  })

  it(`rejects files larger than ${MAX_UPLOAD_MB} MB`, async () => {
    const response = await upload({
      name: 'huge.docx',
      content: Buffer.alloc(MAX_UPLOAD_MB * 1024 * 1024 + 1),
    })

    expect(response.statusCode).toBe(413)
    expect(response.json().message).toBe(
      `The file is larger than ${MAX_UPLOAD_MB} MB.`,
    )
  })

  it('asks for a file when the form has none', async () => {
    const response = await upload(null, 'Only a title')

    expect(response.statusCode).toBe(400)
    expect(response.json().message).toBe('Choose a .docx file to upload.')
  })

  it('requires a logged-in agent', async () => {
    const response = await upload(
      { name: 'reglamento.docx', content: regulation },
      undefined,
      'Bearer not-a-real-token',
    )

    expect(response.statusCode).toBe(401)
    expect(await storedDocuments()).toEqual([])
  })
})

describe('POST /documents', () => {
  it('stores pasted text for the worker', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/documents',
      headers: { authorization: `Bearer ${token}` },
      payload: { title: 'Pegado', text: 'ARTÍCULO 1. Texto pegado.' },
    })

    expect(response.statusCode).toBe(201)
    expect(await storedDocuments()).toEqual([
      { title: 'Pegado', mime_type: 'text/plain', status: 'pending' },
    ])
  })
})

describe('GET /documents', () => {
  it('lists the documents with their indexing progress', async () => {
    await upload({ name: 'Reglamento.docx', content: regulation })

    const response = await app.inject({
      method: 'GET',
      url: '/documents',
      headers: { authorization: `Bearer ${token}` },
    })

    expect(response.statusCode).toBe(200)
    expect(response.json().documents).toMatchObject([
      {
        title: 'Reglamento',
        status: 'pending',
        // The title, then one chunk per article.
        chunkCount: 4,
        indexedChunks: 0,
      },
    ])
  })
})

describe('POST /documents/:id/retry-indexing', () => {
  async function retry(id: string) {
    return app.inject({
      method: 'POST',
      url: `/documents/${id}/retry-indexing`,
      headers: { authorization: `Bearer ${token}` },
    })
  }

  it('sends a failed document back to the worker', async () => {
    const { id } = (
      await upload({ name: 'R.docx', content: regulation })
    ).json()
    await pool.query(`UPDATE documents SET status = 'failed' WHERE id = $1`, [
      id,
    ])

    const response = await retry(id)

    expect(response.statusCode).toBe(200)
    expect(response.json()).toMatchObject({ id, status: 'pending' })
  })

  it('answers 409 for a document that did not fail', async () => {
    const { id } = (
      await upload({ name: 'R.docx', content: regulation })
    ).json()

    expect((await retry(id)).statusCode).toBe(409)
  })

  it('answers 404 for a document that does not exist', async () => {
    const response = await retry('00000000-0000-0000-0000-000000000000')

    expect(response.statusCode).toBe(404)
  })
})
