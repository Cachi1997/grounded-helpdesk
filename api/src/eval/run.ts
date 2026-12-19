// Measures how well retrieval finds the answer to real questions.
//
//   npm run eval -w api
//
// The corpus is a real regulation (api/eval/marco-regulatorio-agua.txt) and
// api/eval/questions.json holds questions about it, each with the exact quote
// that answers it, plus questions the regulation does not answer. For each
// chunking strategy, the text is split, every chunk and question is embedded
// with Voyage, and each question is checked: is the chunk with the quote among
// the ones search would return, and does it survive the relevance threshold?
//
// It runs in memory with the same model, the same distance, the same number of
// results and the same threshold as the app, so no database is touched.
// Vectors are cached in api/eval/.cache, so only the first run of a strategy
// calls Voyage (and waits for its rate limit); later runs take a second.

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAX_DISTANCE } from '../services/answering.js'
import { chunkByArticle, chunkText } from '../services/chunking.js'
import { estimateTokens } from '../services/documents.js'
import {
  createVoyageEmbeddingProvider,
  type EmbeddingInputType,
} from '../services/embeddings.js'
import { DEFAULT_TOKENS_PER_MINUTE } from '../services/indexing-queue.js'
import { SEARCH_LIMIT } from '../services/retrieval.js'
import {
  closest,
  scoreQuestion,
  summarize,
  type QuestionResult,
  type Summary,
} from './metrics.js'

interface Question {
  id: number
  question: string
  evidence: string | null
  source: string
}

// Each strategy turns the regulation's text into the chunks that would be
// stored. 'fixed' is what the app does today.
const STRATEGIES: Record<string, (text: string) => string[]> = {
  fixed: (text) => chunkText(text).map((chunk) => chunk.content),
  article: (text) => chunkByArticle(text).map((chunk) => chunk.content),
}

const dataDir = new URL('../../eval/', import.meta.url)
const corpus = readFileSync(
  new URL('marco-regulatorio-agua.txt', dataDir),
  'utf8',
)
const questions: Question[] = JSON.parse(
  readFileSync(new URL('questions.json', dataDir), 'utf8'),
)

const apiKey = process.env.VOYAGE_API_KEY
if (!apiKey) throw new Error('VOYAGE_API_KEY is not set')
const voyage = createVoyageEmbeddingProvider(apiKey)
const tokensPerMinute =
  Number(process.env.VOYAGE_TOKENS_PER_MINUTE) || DEFAULT_TOKENS_PER_MINUTE

// ---- Embedding cache ------------------------------------------------------
// One file per model: vectors from different models are not comparable.

const cacheDir = new URL('.cache/', dataDir)
const cacheFile = new URL(`embeddings-${voyage.model}.json`, cacheDir)
const cache: Record<string, number[]> = existsSync(cacheFile)
  ? JSON.parse(readFileSync(cacheFile, 'utf8'))
  : {}

function cacheKey(inputType: EmbeddingInputType, text: string): string {
  return createHash('sha256').update(`${inputType}\0${text}`).digest('hex')
}

// Embeds the texts not cached yet, in batches that fit the pace, waiting
// between batches the way the worker does. Saves after every batch, so an
// interrupted run continues where it stopped.
async function embedAll(
  texts: string[],
  inputType: EmbeddingInputType,
): Promise<number[][]> {
  const missing = [...new Set(texts)].filter(
    (text) => !cache[cacheKey(inputType, text)],
  )

  const batches: string[][] = []
  let batch: string[] = []
  let tokens = 0
  for (const text of missing) {
    const cost = estimateTokens(text)
    if (batch.length > 0 && tokens + cost > tokensPerMinute) {
      batches.push(batch)
      batch = []
      tokens = 0
    }
    batch.push(text)
    tokens += cost
  }
  if (batch.length > 0) batches.push(batch)

  for (let i = 0; i < batches.length; i++) {
    if (i > 0) {
      const previous = batches[i - 1].reduce((n, t) => n + estimateTokens(t), 0)
      const wait = Math.ceil((previous * 60) / tokensPerMinute)
      console.log(`  waiting ${wait} s for Voyage's rate limit...`)
      await sleep(wait * 1000)
    }
    console.log(
      `  embedding batch ${i + 1}/${batches.length} (${batches[i].length} ${inputType} texts)`,
    )
    const vectors = await voyage.embed(batches[i], inputType)
    batches[i].forEach((text, j) => {
      cache[cacheKey(inputType, text)] = vectors[j]
    })
    mkdirSync(cacheDir, { recursive: true })
    writeFileSync(cacheFile, JSON.stringify(cache))
  }

  return texts.map((text) => cache[cacheKey(inputType, text)])
}

// ---- Run ------------------------------------------------------------------

interface StrategyResult {
  name: string
  chunks: number
  avgChunkChars: number
  summary: Summary
  results: QuestionResult[]
}

const questionVectors = await embedAll(
  questions.map((q) => q.question),
  'query',
)

const runs: StrategyResult[] = []
for (const [name, split] of Object.entries(STRATEGIES)) {
  console.log(`Strategy "${name}"`)
  const contents = split(corpus)
  const vectors = await embedAll(contents, 'document')
  const chunks = contents.map((content, i) => ({ content, vector: vectors[i] }))

  const results = questions.map((q, i) =>
    scoreQuestion(
      q.id,
      q.evidence,
      closest(questionVectors[i], chunks, SEARCH_LIMIT),
      MAX_DISTANCE,
    ),
  )
  runs.push({
    name,
    chunks: contents.length,
    avgChunkChars: Math.round(
      contents.reduce((n, c) => n + c.length, 0) / contents.length,
    ),
    summary: summarize(results),
    results,
  })
}

// ---- Report ---------------------------------------------------------------

const percent = (x: number) => `${Math.round(x * 100)}%`
const lines: string[] = []

lines.push(
  '# Retrieval evaluation',
  '',
  'Generated by `npm run eval -w api`. Do not edit by hand.',
  '',
  `${questions.length} questions about the water and sewer Marco Regulatorio (Ley 26.221, Anexo 2): ` +
    `${runs[0].summary.answerable} it answers, each with the exact quote that answers it, and ` +
    `${runs[0].summary.unanswerable} it does not. Model \`${voyage.model}\`, top ${SEARCH_LIMIT} chunks, ` +
    `relevance threshold ${MAX_DISTANCE} (the app's settings).`,
  '',
  '| Strategy | Chunks | Avg. chunk | Found 1st | Found in top ' +
    SEARCH_LIMIT +
    ' | MRR | Reached the model | Wrongly "not found" | Unanswerable rejected | Text sent per question |',
  '| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: |',
)
for (const run of runs) {
  const s = run.summary
  lines.push(
    `| ${run.name} | ${run.chunks} | ${run.avgChunkChars} chars | ${percent(s.hitAt1)} | ${percent(s.hitAtLimit)} | ` +
      `${s.mrr.toFixed(2)} | ${percent(s.reachedModel)} | ${percent(s.wronglyRejected)} | ` +
      `${percent(s.correctlyRejected)} | ${Math.round(s.avgContextChars)} chars |`,
  )
}

lines.push(
  '',
  '- **Found 1st / in top N**: the chunk with the whole quote was the closest one / among the N closest.',
  '- **MRR**: mean reciprocal rank. 1.00 means always first, 0.50 always second, 0 never found.',
  '- **Reached the model**: the quote was in a chunk that also passed the relevance threshold.',
  '- **Wrongly "not found"**: answerable questions where no chunk passed the threshold.',
  '- **Unanswerable rejected**: questions the regulation does not answer where no chunk passed the threshold, as it should be.',
  '',
)

for (const run of runs) {
  lines.push(
    `## ${run.name}`,
    '',
    '| # | Question | Source | Rank | Closest distance |',
    '| --: | --- | --- | --: | --: |',
  )
  run.results.forEach((r, i) => {
    const q = questions[i]
    const rank = !r.answerable
      ? r.keptChunks === 0
        ? 'rejected ✓'
        : `${r.keptChunks} kept ✗`
      : r.rank === null
        ? 'missed ✗'
        : r.keptEvidence
          ? `${r.rank}`
          : `${r.rank} (over threshold ✗)`
    lines.push(
      `| ${q.id} | ${q.question} | ${q.source} | ${rank} | ${r.closestDistance.toFixed(2)} |`,
    )
  })
  lines.push('')
}

writeFileSync(new URL('results.md', dataDir), lines.join('\n'))

console.log()
console.table(
  runs.map((run) => ({
    strategy: run.name,
    chunks: run.chunks,
    'found 1st': percent(run.summary.hitAt1),
    [`top ${SEARCH_LIMIT}`]: percent(run.summary.hitAtLimit),
    mrr: run.summary.mrr.toFixed(2),
    'reached model': percent(run.summary.reachedModel),
    'unanswerable rejected': percent(run.summary.correctlyRejected),
    'chars sent': Math.round(run.summary.avgContextChars),
  })),
)
console.log('Details in api/eval/results.md')
