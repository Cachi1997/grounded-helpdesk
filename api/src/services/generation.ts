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
      })

      if (!response.ok) {
        const detail = await response.text()
        throw new Error(`Gemini API error ${response.status}: ${detail}`)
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
