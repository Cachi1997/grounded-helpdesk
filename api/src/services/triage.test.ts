import { describe, expect, it } from 'vitest'
import type { SearchResult } from './retrieval.js'
import {
  buildTriagePrompt,
  computePriority,
  parseTriageResult,
  type Category,
  type TriageFacts,
} from './triage.js'

const chunk = (content: string): SearchResult => ({
  content,
  documentId: '00000000-0000-0000-0000-000000000000',
  chunkIndex: 0,
  distance: 0.3,
})

// What a well-behaved model returns, in the field names the prompt asks for.
const validResponse = {
  category: 'service_outage',
  service_interrupted: true,
  affected_scope: 'single_customer',
  health_or_safety_risk: false,
  reason: 'The customer has had no water since yesterday.',
  reply: 'We are sorry for the inconvenience [1].',
}

const expectedResult = {
  category: 'service_outage',
  facts: {
    serviceInterrupted: true,
    affectedScope: 'single_customer',
    healthOrSafetyRisk: false,
  },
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

  it('asks for the facts and never for a priority', () => {
    const prompt = buildTriagePrompt('Subject', 'Body', [])

    expect(prompt).toContain('"service_interrupted"')
    expect(prompt).toContain('"affected_scope"')
    expect(prompt).toContain('"health_or_safety_risk"')
    expect(prompt).not.toContain('"priority"')
  })

  it('says there are no fragments instead of leaving the section empty', () => {
    const prompt = buildTriagePrompt('Subject', 'Body', [])

    expect(prompt).toContain('FRAGMENTS:\n(none)')
  })
})

describe('parseTriageResult', () => {
  it('reads a plain JSON response', () => {
    expect(parseTriageResult(JSON.stringify(validResponse))).toEqual(
      expectedResult,
    )
  })

  it('reads JSON wrapped in a code block with text around it', () => {
    const text = `Here is the triage:\n\`\`\`json\n${JSON.stringify(validResponse)}\n\`\`\``

    expect(parseTriageResult(text)).toEqual(expectedResult)
  })

  it('rejects a category that is not on the list', () => {
    const text = JSON.stringify({ ...validResponse, category: 'complaints' })

    expect(() => parseTriageResult(text)).toThrow(
      'unknown category: complaints',
    )
  })

  it('rejects an affected scope that is not on the list', () => {
    const text = JSON.stringify({ ...validResponse, affected_scope: 'city' })

    expect(() => parseTriageResult(text)).toThrow(
      'unknown affected_scope: city',
    )
  })

  it('rejects facts given as text instead of true or false', () => {
    const text = JSON.stringify({
      ...validResponse,
      service_interrupted: 'yes',
    })

    expect(() => parseTriageResult(text)).toThrow('service_interrupted')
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

describe('computePriority', () => {
  const facts = (overrides: Partial<TriageFacts> = {}): TriageFacts => ({
    serviceInterrupted: false,
    affectedScope: 'single_customer',
    healthOrSafetyRisk: false,
    ...overrides,
  })

  it.each([
    {
      when: 'there is a health or safety risk, whatever else is true',
      category: 'billing' as Category,
      facts: facts({ healthOrSafetyRisk: true }),
      expected: { priority: 'urgent', rule: 'health_or_safety_risk' },
    },
    {
      when: 'the service is down for a whole area',
      category: 'service_outage' as Category,
      facts: facts({ serviceInterrupted: true, affectedScope: 'area' }),
      expected: { priority: 'urgent', rule: 'area_outage' },
    },
    {
      when: 'the service is down for one customer',
      category: 'service_outage' as Category,
      facts: facts({ serviceInterrupted: true }),
      expected: { priority: 'high', rule: 'customer_outage' },
    },
    {
      when: 'an issue needs action but nothing is interrupted',
      category: 'billing' as Category,
      facts: facts(),
      expected: { priority: 'medium', rule: 'needs_action' },
    },
    {
      when: 'an area is affected but nothing is interrupted',
      category: 'billing' as Category,
      facts: facts({ affectedScope: 'area' }),
      expected: { priority: 'medium', rule: 'needs_action' },
    },
    {
      when: 'it is only a question',
      category: 'other' as Category,
      facts: facts(),
      expected: { priority: 'low', rule: 'informational' },
    },
  ])('is $expected.priority when $when', ({ category, facts, expected }) => {
    expect(computePriority(category, facts)).toEqual(expected)
  })
})
