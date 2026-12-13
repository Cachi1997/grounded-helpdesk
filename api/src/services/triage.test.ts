import { describe, expect, it } from 'vitest'
import type { SearchResult } from './retrieval.js'
import { buildTriagePrompt, parseTriageResult } from './triage.js'

const chunk = (content: string): SearchResult => ({
  content,
  documentId: '00000000-0000-0000-0000-000000000000',
  chunkIndex: 0,
  distance: 0.3,
})

const validResponse = {
  category: 'service_outage',
  priority: 'high',
  reason: 'The customer has had no water since yesterday.',
  reply: 'We are sorry for the inconvenience [1].',
}

describe('buildTriagePrompt', () => {
  it('numbers the fragments and includes the complaint', () => {
    const prompt = buildTriagePrompt('No water', 'Since yesterday.', [
      chunk('Cuts must be announced 48 hours in advance.'),
    ])

    expect(prompt).toContain('[1] Cuts must be announced 48 hours in advance.')
    expect(prompt).toContain('COMPLAINT SUBJECT: No water')
    expect(prompt).toContain('Since yesterday.')
  })

  it('lists the allowed categories and priorities', () => {
    const prompt = buildTriagePrompt('Subject', 'Body', [])

    expect(prompt).toContain('"service_outage"')
    expect(prompt).toContain('"urgent"')
  })

  it('says there are no fragments instead of leaving the section empty', () => {
    const prompt = buildTriagePrompt('Subject', 'Body', [])

    expect(prompt).toContain('FRAGMENTS:\n(none)')
  })
})

describe('parseTriageResult', () => {
  it('reads a plain JSON response', () => {
    expect(parseTriageResult(JSON.stringify(validResponse))).toEqual(
      validResponse,
    )
  })

  it('reads JSON wrapped in a code block with text around it', () => {
    const text = `Here is the triage:\n\`\`\`json\n${JSON.stringify(validResponse)}\n\`\`\``

    expect(parseTriageResult(text)).toEqual(validResponse)
  })

  it('rejects a category that is not on the list', () => {
    const text = JSON.stringify({ ...validResponse, category: 'complaints' })

    expect(() => parseTriageResult(text)).toThrow(
      'unknown category: complaints',
    )
  })

  it('rejects a priority that is not on the list', () => {
    const text = JSON.stringify({ ...validResponse, priority: 'critical' })

    expect(() => parseTriageResult(text)).toThrow('unknown priority: critical')
  })

  it('rejects a response without a reply', () => {
    const text = JSON.stringify({ ...validResponse, reply: '  ' })

    expect(() => parseTriageResult(text)).toThrow('no reply')
  })

  it('rejects a response that is not JSON', () => {
    expect(() => parseTriageResult('I cannot help with that.')).toThrow(
      'no JSON object',
    )
  })
})
