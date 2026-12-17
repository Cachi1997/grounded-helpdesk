import multipart from '@fastify/multipart'
import type { FastifyPluginAsync } from 'fastify'
import {
  createDocument,
  DocumentStateError,
  listDocuments,
  retryIndexing,
} from '../services/documents.js'
import { DOCX_MIME_TYPE, DocxError, extractDocxText } from '../services/docx.js'

// A regulation of a hundred pages is well under 1 MB as .docx. The limit
// leaves room for pasted images while keeping one upload from filling the
// server's memory, since the whole file is read into memory to be converted.
export const MAX_UPLOAD_MB = 5

// Adding a document only stores it and answers at once. The worker indexes
// it afterwards (indexing-queue.ts), so these routes never call Voyage.
export const documentRoutes: FastifyPluginAsync = async (fastify) => {
  // Lets the routes below read multipart/form-data, the format browsers use
  // to send files. Registered inside this plugin, it only applies here.
  await fastify.register(multipart, {
    limits: {
      fileSize: MAX_UPLOAD_MB * 1024 * 1024,
      files: 1,
      fields: 1, // the title
      fieldSize: 1000,
    },
  })

  // Every document with its indexing progress, newest first.
  fastify.get('/documents', async () => ({ documents: await listDocuments() }))

  // Pasted text, sent as JSON.
  fastify.post<{ Body: { title: string; text: string } }>(
    '/documents',
    {
      schema: {
        body: {
          type: 'object',
          required: ['title', 'text'],
          properties: {
            title: { type: 'string', minLength: 1 },
            text: { type: 'string', minLength: 1 },
          },
        },
      },
    },
    async (req, reply) => {
      const { title, text } = req.body
      const document = await createDocument(title, text)
      return reply.code(201).send({ id: document.id })
    },
  )

  // A Word file, sent as multipart/form-data with a "file" part and an
  // optional "title" part. The title has to come before the file in the form:
  // the request is read in order, and the file is read last.
  fastify.post('/documents/upload', async (req, reply) => {
    const file = await req.file()
    if (!file) {
      return reply.code(400).send({ message: 'Choose a .docx file to upload.' })
    }

    const filename = file.filename.toLowerCase()
    if (!filename.endsWith('.docx')) {
      // Drain the file so the request can finish.
      file.file.resume()
      return reply.code(400).send({
        message: filename.endsWith('.doc')
          ? 'Old Word files (.doc) are not supported. Open it in Word and save it as .docx.'
          : 'Only Word documents (.docx) are supported.',
      })
    }

    let buffer: Buffer
    try {
      buffer = await file.toBuffer()
    } catch (error) {
      if (error instanceof fastify.multipartErrors.RequestFileTooLargeError) {
        return reply
          .code(413)
          .send({ message: `The file is larger than ${MAX_UPLOAD_MB} MB.` })
      }
      throw error
    }

    let text: string
    try {
      text = await extractDocxText(buffer)
    } catch (error) {
      if (error instanceof DocxError) {
        return reply.code(400).send({ message: error.message })
      }
      throw error
    }

    // Without a title, the file name: "Reglamento de agua.docx" becomes
    // "Reglamento de agua".
    const titleField = file.fields.title
    const typedTitle =
      titleField && !Array.isArray(titleField) && titleField.type === 'field'
        ? String(titleField.value).trim()
        : ''
    const title = typedTitle || file.filename.replace(/\.docx$/i, '')

    const document = await createDocument(title, text, DOCX_MIME_TYPE)
    return reply.code(201).send({ id: document.id, title })
  })

  // Sends a document whose indexing failed back to the worker.
  fastify.post<{ Params: { id: string } }>(
    '/documents/:id/retry-indexing',
    {
      schema: {
        params: {
          type: 'object',
          required: ['id'],
          properties: { id: { type: 'string', format: 'uuid' } },
        },
      },
    },
    async (req, reply) => {
      try {
        const document = await retryIndexing(req.params.id)
        if (!document) {
          return reply.code(404).send({ error: 'Document not found' })
        }
        return document
      } catch (error) {
        if (error instanceof DocumentStateError) {
          return reply.code(409).send({ error: error.message })
        }
        throw error
      }
    },
  )
}
