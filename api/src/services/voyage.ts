// Gives up on a request after this long instead of waiting forever. Voyage
// usually answers in under a second.
export const VOYAGE_TIMEOUT_MS = 30_000

export const VOYAGE_BASE_URL = 'https://api.voyageai.com/v1'

// Sends a request to one of Voyage's endpoints (embeddings, rerank) and
// returns the parsed JSON.
export async function postToVoyage<T>(
  apiKey: string,
  baseUrl: string,
  path: string,
  body: unknown,
): Promise<T> {
  const response = await fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(VOYAGE_TIMEOUT_MS),
  })

  if (!response.ok) {
    // Errors come as { "detail": "..." }. The detail alone is what an agent
    // sees on the documents page; the raw JSON is kept only if the body is
    // something else.
    const text = await response.text()
    let detail = text
    try {
      detail = JSON.parse(text).detail ?? text
    } catch {
      // Not JSON: keep the text as it came.
    }
    throw new Error(`Voyage API error ${response.status}: ${detail}`)
  }

  return (await response.json()) as T
}
