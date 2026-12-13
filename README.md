# grounded-helpdesk

[![CI](https://github.com/Cachi1997/grounded-helpdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/Cachi1997/grounded-helpdesk/actions/workflows/ci.yml)

AI helpdesk that answers questions from your own regulations, citing the exact fragment each answer comes from. The next step is triaging incoming complaints and drafting replies for a human to approve.

It grew out of work on a public-utility complaints system, where staff answer the same questions again and again by searching long regulations, and every answer has to be backed by the rule it comes from.

## What it does today

- **Ingests documents.** Text is split into overlapping chunks, each chunk is turned into a vector with Voyage AI, and everything is stored in PostgreSQL with pgvector.
- **Searches by meaning, not keywords.** A question about _"cutting the water"_ finds a rule about _"interruption of supply"_ even when they share no words.
- **Answers from the sources only.** The closest chunks are sent to Gemini with instructions to answer only from them, cite them, and say so when the answer is not there. Every response includes the chunks it was based on.

### Example

```http
POST /ask
{ "question": "How much notice do I have to give before cutting off the water?" }
```

```json
{
  "answer": "Supply cuts must be announced 48 hours in advance [1]. For scheduled cuts, users must be notified no less than 48 hours beforehand [2].",
  "sources": [
    {
      "content": "Water is an essential service. Supply cuts must be announced 48 hours in advance.",
      "documentId": "1dfd725a-ea46-4dfe-ba9e-0a332bd77dc2",
      "chunkIndex": 0,
      "distance": 0.3
    },
    {
      "content": "ARTICLE 1. ... ARTICLE 2. Users must be notified of scheduled supply cuts no less than 48 hours in advance. ...",
      "documentId": "53fb1cea-d350-4aeb-8aed-3c22d97f1670",
      "chunkIndex": 0,
      "distance": 0.43
    }
  ]
}
```

Asked something the documents do not cover (_"how much does a cubic meter of water cost?"_), it replies that the information is not in the loaded documents instead of inventing a price.

> The demo documents are in Spanish; their fragments are translated here for readability. Answers follow the language of the question, so this English question gets an English answer built from Spanish sources.

## Architecture

Two independent pipelines share the same embedding model:

```mermaid
flowchart LR
    subgraph ingestion ["Ingestion · once per document"]
        A["POST /documents"] --> B["Split into chunks"]
        B --> C["Embed chunks<br/>Voyage · input_type=document"]
        C --> D[("PostgreSQL<br/>+ pgvector")]
    end

    subgraph query ["Query · every question"]
        Q["POST /ask"] --> E["Embed question<br/>Voyage · input_type=query"]
        E --> F["Rank chunks by<br/>cosine distance"]
        F --> G["Build grounded prompt"]
        G --> H["Gemini"]
        H --> R["Answer + sources"]
    end

    D -.-> F
```

| Path                             | Responsibility                                               |
| -------------------------------- | ------------------------------------------------------------ |
| `api/src/index.ts`               | HTTP routes and request validation. No business logic.       |
| `api/src/services/chunking.ts`   | Splits text into fixed-size, overlapping chunks.             |
| `api/src/services/embeddings.ts` | `EmbeddingProvider` interface and the Voyage implementation. |
| `api/src/services/ingestion.ts`  | Chunk, embed and store a document in one transaction.        |
| `api/src/services/retrieval.ts`  | Embed a question and rank stored chunks by distance.         |
| `api/src/services/generation.ts` | `TextGenerator` interface and the Gemini implementation.     |
| `api/src/services/answering.ts`  | Retrieval + grounded prompt + generation.                    |
| `api/migrations/`                | Database schema, managed with node-pg-migrate.               |
| `db/init/`                       | Runs once when the database volume is created.               |

## Design decisions

- **Model providers sit behind interfaces.** `EmbeddingProvider` and `TextGenerator` hide Voyage and Gemini from the rest of the code. Swapping in Amazon Bedrock or Claude means writing one new implementation, and tests pass in fakes the same way.
- **Plain SQL instead of an ORM.** ORM support for the `vector` type is uneven, and the queries are the core of the project, so they stay visible. Schema changes go through versioned migrations.
- **No approximate index yet.** HNSW and IVFFlat trade accuracy for speed. With a few thousand chunks an exact scan takes milliseconds, so there is nothing to gain yet. The index comes when the data volume justifies it.
- **Fixed-size chunks as a baseline.** 2,000 characters with a 200-character overlap, so text cut at a boundary is repeated at the start of the next chunk and short sentences stay intact. Splitting by article is planned, since regulations have that structure built in.
- **The prompt is the guardrail.** The model is told to answer only from the supplied fragments, to cite them, and to say so when the answer is missing. If retrieval returns nothing, the model gets no fragments and is only asked to tell the user, in their language, that nothing was found.
- **A relevance threshold, calibrated on real distances.** Chunks farther than 0.6 from the question are dropped before the prompt is built. On the demo documents, matching chunks scored 0.30–0.53 and unrelated ones 0.62–0.83, in both Spanish and English. The value leans high on purpose: an unrelated chunk that slips through is still caught by the prompt, while a relevant chunk that gets dropped turns a real answer into "not found".
- **Ingestion is all-or-nothing.** Chunks and the `ready` status are written in a single transaction, and search only reads documents marked `ready`. A failed upload never leaks partial content into answers.
- **Each chunk records which model embedded it.** Vectors from different models are not comparable, so this column shows exactly what needs re-embedding after a model change.

## Getting started

Requirements: Node.js 22+, Docker, and API keys for [Voyage AI](https://www.voyageai.com) and [Google AI Studio](https://aistudio.google.com). Both offer free tiers. Until a payment method is added, Voyage limits requests to 3 per minute.

```bash
cp .env.example .env        # then fill in the API keys
docker compose up -d        # PostgreSQL 17 + pgvector on port 5433
npm install
npm run migrate:up -w api
npm run dev -w api          # API on http://localhost:3001
```

Port 5433 avoids clashing with a PostgreSQL already installed on the default 5432.

### Endpoints

| Method | Path         | Body                  | Returns                     |
| ------ | ------------ | --------------------- | --------------------------- |
| GET    | `/health`    |                       | API status                  |
| GET    | `/health/db` |                       | Database connectivity       |
| POST   | `/documents` | `{ "title", "text" }` | `201 { "id" }`              |
| POST   | `/search`    | `{ "question" }`      | Closest chunks, no LLM call |
| POST   | `/ask`       | `{ "question" }`      | `{ "answer", "sources" }`   |

`/search` is useful for debugging: it returns the closest chunks with their distances, before the relevance threshold that `/ask` applies.

## Tests

```bash
npm run migrate:test -w api   # once, creates the tables in the test database
npm test -w api
```

- **Unit tests** for chunking: sizes, overlap, ordering, and invalid options.
- **Integration tests** for ingestion and search, run against a real PostgreSQL test database with a fake embedding provider. The database is real on purpose: checks such as pgvector rejecting a vector of the wrong size, or the ordering of the distance operator, cannot be faked meaningfully. The embedding provider is fake so tests run offline, for free, in milliseconds.

The test database (`copilot_test`) is separate from the development one, so running the suite never deletes your documents. Docker must be running.

> The scripts in `db/init/` only run when the volume is first created. If your volume predates the test database, create it once with `docker compose exec db createdb -U <POSTGRES_USER> copilot_test`.

## Known limitations

- Accepts plain text only. There is no PDF or DOCX upload yet.
- No authentication.
- The relevance threshold was calibrated on a small demo set. It should be recalibrated against a larger set of real questions with known answers.
- Only chunks are stored, not the original document, so trying a new chunking strategy requires uploading again.
- On Gemini's free tier, Google may use prompts to improve its products. Do not send confidential documents with a free-tier key.

## Tech stack

TypeScript · Node.js · Fastify · PostgreSQL · pgvector · node-pg-migrate · Voyage AI · Google Gemini · Vitest · Docker Compose
