// Talks to the Fastify API. Only imported from Server Components and Server
// Actions, so the browser never calls the API directly: no CORS setup is
// needed and the API address is not exposed to the client.
//
// Every request carries the logged-in agent's token, read from the session
// cookie. Without a valid one the API answers 401.

import { getSessionToken } from './session'
import type {
  Agent,
  Answer,
  Document,
  Session,
  Ticket,
  TicketStatus,
} from './types'

const API_URL = process.env.API_URL ?? 'http://localhost:3001'

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {}
  // JSON bodies are sent as strings. A FormData body (a file upload) sets its
  // own Content-Type, with the boundary that separates its parts.
  if (typeof init?.body === 'string')
    headers['Content-Type'] = 'application/json'
  const token = await getSessionToken()
  if (token) headers.Authorization = `Bearer ${token}`

  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, { ...init, headers })
  } catch {
    throw new ApiError(
      503,
      `Could not reach the API at ${API_URL}. Is it running?`,
    )
  }

  if (res.status === 204) return undefined as T
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    // Fastify errors look like { statusCode, error, message }.
    throw new ApiError(
      res.status,
      data?.message ?? `API responded ${res.status}`,
    )
  }
  return data as T
}

function post<T>(path: string, body?: unknown): Promise<T> {
  return request<T>(path, {
    method: 'POST',
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export const api = {
  login: (email: string, password: string) =>
    post<Session>('/auth/login', { email, password }),
  logout: () => post<void>('/auth/logout'),
  me: () => request<Agent>('/auth/me'),
  listTickets: (status: TicketStatus) =>
    request<{ tickets: Ticket[] }>(`/tickets?status=${status}`).then(
      (r) => r.tickets,
    ),
  getTicket: (id: string) => request<Ticket>(`/tickets/${id}`),
  // Public: the API only answers with the new ticket's id.
  submitTicket: (subject: string, body: string) =>
    post<{ id: string }>('/tickets', { subject, body }),
  approveTicket: (id: string, reply?: string) =>
    post<Ticket>(
      `/tickets/${id}/approve`,
      reply === undefined ? undefined : { reply },
    ),
  closeTicket: (id: string, reason: string, note?: string) =>
    post<Ticket>(`/tickets/${id}/close`, { reason, note }),
  reopenTicket: (id: string) => post<Ticket>(`/tickets/${id}/reopen`),
  retryTriage: (id: string) => post<Ticket>(`/tickets/${id}/retry-triage`),
  changePriority: (id: string, priority: string, note: string) =>
    post<Ticket>(`/tickets/${id}/priority`, { priority, note }),
  ask: (question: string) => post<Answer>('/ask', { question }),
  listDocuments: () =>
    request<{ documents: Document[] }>('/documents').then((r) => r.documents),
  retryIndexing: (id: string) =>
    post<Document>(`/documents/${id}/retry-indexing`),
  addDocument: (title: string, text: string) =>
    post<{ id: string }>('/documents', { title, text }),
  uploadDocument: (title: string, file: File) => {
    const form = new FormData()
    // The title goes first: the API reads the parts in order, the file last.
    form.append('title', title)
    form.append('file', file)
    return request<{ id: string; title: string }>('/documents/upload', {
      method: 'POST',
      body: form,
    })
  },
}
