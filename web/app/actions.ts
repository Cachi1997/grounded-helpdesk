'use server'

// Server Actions: they run on the Next.js server when a form is submitted, and
// call the API from there. Each returns a small state object that the form
// shows (an error, or the result).

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { api, ApiError } from '@/lib/api'
import { redirectIfLoggedOut } from '@/lib/auth'
import { clearSession, saveSession } from '@/lib/session'
import type { Answer } from '@/lib/types'

export type FormState = { error: string | null }

function text(formData: FormData, name: string): string {
  const value = formData.get(name)
  return typeof value === 'string' ? value.trim() : ''
}

// Called from catch blocks. A 401 sends the agent to the login page (redirect()
// throws, so it must not run inside the try); anything else becomes a message
// for the form.
function errorMessage(err: unknown, what = 'ticket'): string {
  redirectIfLoggedOut(err)
  if (err instanceof ApiError) {
    if (err.status === 409) {
      return `This ${what} changed in the meantime. Reload to see its current state.`
    }
    return err.message
  }
  return 'Something went wrong. Please try again.'
}

// The queue and the ticket pages read fresh data on every request, but the
// browser keeps recently visited pages. This drops them so the change shows up
// everywhere.
function refreshTickets() {
  revalidatePath('/', 'layout')
}

// Only a page is allowed after login, never another site: "?from=//evil.com"
// would otherwise send the agent away right after typing their password.
function safeDestination(from: string): string {
  return from.startsWith('/') && !from.startsWith('//') && !from.includes('\\')
    ? from
    : '/tickets'
}

export type LoginState = { error: string | null; email: string }

export async function login(
  _prev: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = text(formData, 'email')
  // Not trimmed: spaces can be part of a password.
  const password = formData.get('password')
  if (!email || typeof password !== 'string' || !password) {
    return { error: 'Enter your email and password.', email }
  }

  let session
  try {
    session = await api.login(email, password)
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) {
      return { error: 'Wrong email or password.', email }
    }
    return { error: errorMessage(err), email }
  }
  await saveSession(session.token, new Date(session.expiresAt))
  // The header shows who is logged in, so the cached pages must be redrawn.
  refreshTickets()
  // redirect() works by throwing, so it must stay outside the try/catch.
  redirect(safeDestination(text(formData, 'from')))
}

export async function logout() {
  try {
    // Ends the session in the API too, so the token stops working even if
    // someone copied the cookie.
    await api.logout()
  } catch {
    // Already expired or the API is down: the cookie is removed anyway.
  }
  await clearSession()
  refreshTickets()
  redirect('/login')
}

export type SubmitState = { error: string | null; id: string | null }

export async function submitTicket(
  _prev: SubmitState,
  formData: FormData,
): Promise<SubmitState> {
  const subject = text(formData, 'subject')
  const body = text(formData, 'body')
  if (!subject || !body) {
    return { error: 'Subject and description are required.', id: null }
  }

  try {
    const { id } = await api.submitTicket(subject, body)
    refreshTickets()
    return { error: null, id }
  } catch (err) {
    return { error: errorMessage(err), id: null }
  }
}

export async function approveTicket(
  id: string,
  draft: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const reply = text(formData, 'reply')
  if (!reply) {
    return { error: 'The reply cannot be empty.' }
  }
  try {
    // Only send the reply if the agent edited the draft; otherwise the API
    // approves the draft as is.
    await api.approveTicket(id, reply === draft.trim() ? undefined : reply)
  } catch (err) {
    return { error: errorMessage(err) }
  }
  refreshTickets()
  return { error: null }
}

export async function closeTicket(
  id: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const reason = text(formData, 'reason')
  const note = text(formData, 'note')
  if (!reason) {
    return { error: 'Choose why the ticket is closed.' }
  }
  try {
    await api.closeTicket(id, reason, note || undefined)
  } catch (err) {
    return { error: errorMessage(err) }
  }
  refreshTickets()
  return { error: null }
}

export async function retryTriage(id: string): Promise<FormState> {
  try {
    await api.retryTriage(id)
  } catch (err) {
    return { error: errorMessage(err) }
  }
  refreshTickets()
  return { error: null }
}

export async function reopenTicket(id: string): Promise<FormState> {
  try {
    await api.reopenTicket(id)
  } catch (err) {
    return { error: errorMessage(err) }
  }
  refreshTickets()
  return { error: null }
}

export async function changePriority(
  id: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const priority = text(formData, 'priority')
  const note = text(formData, 'note')
  if (!note) {
    return { error: 'Explain why the priority changes.' }
  }
  try {
    await api.changePriority(id, priority, note)
  } catch (err) {
    return { error: errorMessage(err) }
  }
  refreshTickets()
  return { error: null }
}

export type AskState = {
  error: string | null
  question: string
  result: Answer | null
}

export async function ask(
  _prev: AskState,
  formData: FormData,
): Promise<AskState> {
  const question = text(formData, 'question')
  if (!question) {
    return { error: 'Write a question.', question, result: null }
  }
  try {
    return { error: null, question, result: await api.ask(question) }
  } catch (err) {
    return { error: errorMessage(err), question, result: null }
  }
}

export type DocumentState = {
  error: string | null
  id: string | null
  title: string
}

// Either a Word file or pasted text. With a file the title is optional: the
// API names the document after the file.
export async function addDocument(
  _prev: DocumentState,
  formData: FormData,
): Promise<DocumentState> {
  const title = text(formData, 'title')
  const body = text(formData, 'text')
  const file = formData.get('file')
  // With no file chosen, browsers still send the field, as an empty file.
  const hasFile = file instanceof File && file.size > 0

  if (hasFile && body) {
    return {
      error: 'Choose a file or paste text, not both.',
      id: null,
      title,
    }
  }
  if (!hasFile && !body) {
    return { error: 'Choose a Word file or paste the text.', id: null, title }
  }
  if (!hasFile && !title) {
    return { error: 'Give the pasted text a title.', id: null, title }
  }

  try {
    const added = hasFile
      ? await api.uploadDocument(title, file)
      : { ...(await api.addDocument(title, body)), title }
    // The list below the form shows the new document at once.
    revalidatePath('/documents')
    return { error: null, id: added.id, title: added.title }
  } catch (err) {
    return { error: errorMessage(err, 'document'), id: null, title }
  }
}

export async function retryIndexing(id: string): Promise<FormState> {
  try {
    await api.retryIndexing(id)
  } catch (err) {
    return { error: errorMessage(err, 'document') }
  }
  revalidatePath('/documents')
  return { error: null }
}
