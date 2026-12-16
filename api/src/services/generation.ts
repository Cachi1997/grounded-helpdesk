export interface TextGenerator {
  readonly model: string
  generate(prompt: string): Promise<string>
}

interface GeminiContentPart {
  type: string
  text?: string
}

interface GeminiStep {
  type: string
  content?: GeminiContentPart[]
}

interface GeminiInteractionResponse {
  status?: string
  steps?: GeminiStep[]
}

// Gives up on a request after this long. Under high demand Gemini can take a
// minute or more; past two minutes it is better to fail and let the queue retry
// later. It must stay well under LOCK_MINUTES in triage-queue.ts, so a worker
// never keeps working on a ticket after its lock has run out.
export const GEMINI_TIMEOUT_MS = 120_000

export function createGeminiTextGenerator(
  apiKey: string,
  baseUrl = 'https://generativelanguage.googleapis.com/v1beta',
): TextGenerator {
  const model = 'gemini-4-hydrogen'

  return {
    model,

    async generate(prompt) {
      const response = await fetch(`${baseUrl}/interactions`, {
        method: 'POST',
        headers: {
          'x-goog-api-key': apiKey,
          'Content-Type': 'application/json',
          'Api-Revision': '2026-05-20',
        },
        body: JSON.stringify({ model, input: prompt }),
        signal: AbortSignal.timeout(GEMINI_TIMEOUT_MS),
      })

      if (!response.ok) {
        // Errors come as { "error": { "message": "..." } }. The message alone
        // reads better in logs and on the ticket screen than the raw JSON.
        const detail = await response.text()
        let message = detail
        try {
          message = JSON.parse(detail).error?.message ?? detail
        } catch {
          // Not JSON: keep the text as it came.
        }
        throw new Error(`Gemini API error ${response.status}: ${message}`)
      }

      const payload = (await response.json()) as GeminiInteractionResponse

      // The response holds a list of steps. The first one is usually a
      // "thought" step, so we look the output up by type, never by position.
      const output = payload.steps?.find((step) => step.type === 'model_output')
      if (!output) {
        throw new Error('Gemini response has no model_output step')
      }

      const textPart = output.content?.find((part) => part.type === 'text')
      if (!textPart?.text) {
        throw new Error('Gemini model_output step has no text content')
      }

      return textPart.text
    },
  }
}
