// Talks to the Fastify API. Only imported from Server Components and Server
// Actions, so the browser never calls the API directly: no CORS setup is
// needed and the API address is not exposed to the client.

import type { Answer, Ticket, TicketStatus } from './types'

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
  let res: Response
  try {
    res = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
    })
  } catch {
    throw new ApiError(
      503,
      `Could not reach the API at ${API_URL}. Is it running?`,
    )
  }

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
  listTickets: (status: TicketStatus) =>
    request<{ tickets: Ticket[] }>(`/tickets?status=${status}`).then(
      (r) => r.tickets,
    ),
  getTicket: (id: string) => request<Ticket>(`/tickets/${id}`),
  submitTicket: (subject: string, body: string) =>
    post<Ticket>('/tickets', { subject, body }),
  approveTicket: (id: string, reply?: string) =>
    post<Ticket>(
      `/tickets/${id}/approve`,
      reply === undefined ? undefined : { reply },
    ),
  closeTicket: (id: string, reason: string, note?: string) =>
    post<Ticket>(`/tickets/${id}/close`, { reason, note }),
  reopenTicket: (id: string) => post<Ticket>(`/tickets/${id}/reopen`),
  changePriority: (id: string, priority: string, note: string) =>
    post<Ticket>(`/tickets/${id}/priority`, { priority, note }),
  ask: (question: string) => post<Answer>('/ask', { question }),
  addDocument: (title: string, text: string) =>
    post<{ id: string }>('/documents', { title, text }),
}
