// Settings shared by the worker's two queues: complaints waiting for triage
// (triage-queue.ts) and documents waiting to be indexed (indexing-queue.ts).

// How long to wait before each retry. Gemini's and Voyage's free tiers fail
// now and then with a 503 or a rate limit that clears in a minute or two, so
// the first retry is soon and the later ones further apart. After the last
// one the job is marked as failed and an agent sees it.
export const RETRY_DELAYS_MINUTES = [1, 5, 15]
export const MAX_ATTEMPTS = RETRY_DELAYS_MINUTES.length + 1

// How long a worker may hold a job. A triage takes about 10 seconds and an
// indexing batch about one, so 5 minutes only runs out if the worker crashed
// or hung; then another worker can take the job.
export const LOCK_MINUTES = 5
