# grounded-helpdesk

[![CI](https://github.com/Cachi1997/grounded-helpdesk/actions/workflows/ci.yml/badge.svg)](https://github.com/Cachi1997/grounded-helpdesk/actions/workflows/ci.yml)

- **What:** an AI helpdesk for public utilities. It answers questions from the organization's own regulations, citing the exact article each answer comes from.
- **Complaints:** each one is classified and prioritized, and gets a draft reply grounded in the regulations. A human agent reviews and approves every reply.
- **Measured:** on 47 questions about a real water regulation, the article with the answer ranks first 98% of the time, up from 57%, after splitting by article and adding a reranker ([evaluation](#retrieval-evaluation)).
- **Built to run:** a background worker with retries and rate limiting, 162 tests against a real PostgreSQL, CI, and Docker Compose.
- **Why:** it grew out of work on a public-utility complaints system, where staff search long regulations for the same answers every day.

![A resident writes a complaint; in the review queue it has a category, a priority and a draft reply citing the regulation; an agent opens a cited fragment and can edit or approve the reply](docs/demo.gif)

## What it does

- **Ingests documents.** Regulations are uploaded as Word files (.docx) or pasted as text. Text is split into one chunk per article and stored in PostgreSQL at once; the worker then turns each chunk into a vector with Voyage AI, in batches that respect Voyage's rate limit, and the document can be cited once every chunk has one.
- **Searches by meaning, not keywords.** A question about _"cutting the water"_ finds a rule about _"interruption of supply"_ even when they share no words.
- **Answers from the sources only.** Vector search finds the 10 closest chunks, a reranker reads each one with the question and scores it, and the best ones are sent to Gemini with instructions to answer only from them, cite them, and say so when the answer is not there. Every response includes the chunks it was based on.
- **Triages complaints for human review.** Each complaint gets a category, a priority computed by fixed rules from facts the model reads in the complaint, and a draft reply grounded in the regulations. The triage runs in a background worker, so the customer gets an answer at once and a failing model call is retried. Drafts wait in a queue, most urgent first, until an agent approves them as is or edited. Complaints that need no answer are closed with a reason, and can be reopened.
- **A web app for agents.** A review queue, a ticket screen that shows the facts and the rule behind each priority next to the AI-suggested reply, a page to ask the regulations, and a page to upload documents. A separate "customer demo" form stands in for the public portal where customers would submit complaints and only see approved replies.
- **Agents log in; customers do not.** Every API route requires an agent's session except submitting a complaint, and each approval, closure and priority change records which agent made it.

![Ticket review screen: the complaint, an editable AI-suggested reply with citations, the regulation fragments it used, and the facts and rule behind its priority](docs/review-screen.jpg)

### Asking a question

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

### Triaging a complaint

```http
POST /tickets
{
  "subject": "My water was cut off without notice",
  "body": "Yesterday morning my water was cut off and nobody warned us. I have two young kids and we have been without water for 24 hours."
}
```

The customer gets back `201 { "id": "..." }` right away: the complaint is stored as `pending_triage` and nothing else happens in the request. A few seconds later the worker has triaged it, and a logged-in agent sees the result with `GET /tickets/:id`:

```json
{
  "status": "awaiting_review",
  "category": "service_outage",
  "serviceInterrupted": true,
  "affectedScope": "single_customer",
  "healthOrSafetyRisk": false,
  "suggestedPriority": "high",
  "priorityRule": "customer_outage",
  "priority": "high",
  "triageReason": "Classified as a service outage because the customer reports no water at their home for 24 hours without notice, with no neighbours affected and no concrete risk to health or safety.",
  "draftReply": "We are very sorry for the trouble this is causing you and your family. Water is an essential service [1] whose continuity must be guaranteed [2], and scheduled cuts must be announced at least 48 hours in advance [1][2]. Complaints about lack of service must be resolved within 72 hours [2]; an agent will review your case shortly.",
  "sources": ["...the two fragments above..."]
}
```

The model only reported the facts. The priority came from the rules in code: the service is interrupted for one customer, so it is `high`. The same complaint from a whole neighbourhood comes back with `affectedScope: "area"` and becomes `urgent`. The deadlines in the draft come from the regulations, not from the model.

An agent then approves the draft as is or approves an edited version, and can change the priority with a note explaining why. The ticket records which agent did each. A complaint that needs no answer (a duplicate, spam, or a service the regulator does not cover) is closed with that reason instead, and can be reopened if it was closed by mistake.

> The demo documents and complaints are in Spanish and are translated here for readability. Answers, reasons and drafts follow the language of the question or complaint.

## Architecture

Three flows share the same embedding model and database:

```mermaid
flowchart LR
    subgraph ingestion ["Ingestion · once per document, in the worker"]
        A["POST /documents<br/>(.docx or text)"] --> B["Split into chunks,<br/>store as pending"]
        B --> C["Worker embeds a batch<br/>Voyage · input_type=document"]
        C -- "next batch when the<br/>rate limit allows" --> C
        C --> D[("PostgreSQL<br/>+ pgvector")]
    end

    subgraph query ["Query · every question"]
        Q["POST /ask"] --> E["Embed question<br/>Voyage · input_type=query"]
        E --> F["10 closest chunks<br/>by cosine distance"]
        F --> RR["Reranker scores each<br/>against the question"]
        RR --> G["Build grounded prompt<br/>from the best 5"]
        G --> H["Gemini"]
        H --> R["Answer + sources"]
    end

    subgraph triage ["Triage · every complaint, in the worker"]
        T["POST /tickets"] --> S["Store as<br/>pending_triage"]
        S --> W["Worker claims it<br/>SKIP LOCKED"]
        W --> TR["Retrieve and rerank<br/>regulation chunks"]
        TR --> TG["Gemini: category,<br/>facts, reason, draft"]
        TG --> V["Validate output"]
        V --> P["Priority rules<br/>in code"]
        P --> RQ["Review queue"]
        RQ --> AG["Agent approves,<br/>edits or closes"]
        TG -. "error: retry in<br/>1, 5, 15 min" .-> W
    end

    D -.-> F
    D -.-> TR
```

| Path                                 | Responsibility                                                     |
| ------------------------------------ | ------------------------------------------------------------------ |
| `api/src/index.ts`                   | Starts the server; question routes.                                |
| `api/src/worker.ts`                  | Starts the worker, a separate process that triages and indexes.    |
| `api/src/providers.ts`               | Builds the Voyage and Gemini clients from the API keys.            |
| `api/src/routes/auth.ts`             | Login routes, and the hook that requires a session on every route. |
| `api/src/routes/documents.ts`        | Adding documents: pasted text, or an uploaded Word file.           |
| `api/src/routes/tickets.ts`          | Ticket routes, as a Fastify plugin that tests can mount alone.     |
| `api/src/services/docx.ts`           | Extracts the text of a Word file, one table row per line.          |
| `api/src/services/chunking.ts`       | Splits a regulation into one chunk per article.                    |
| `api/src/services/embeddings.ts`     | `EmbeddingProvider` interface and the Voyage implementation.       |
| `api/src/services/documents.ts`      | Storing a document as chunks, listing documents, retrying.         |
| `api/src/services/indexing-queue.ts` | Indexing pending documents in batches at a pace Voyage allows.     |
| `api/src/services/retrieval.ts`      | Embed a question, find the closest chunks, keep the relevant ones. |
| `api/src/services/reranking.ts`      | `Reranker` interface and the Voyage implementation.                |
| `api/src/services/voyage.ts`         | Requests to Voyage's API and its error messages.                   |
| `api/src/services/generation.ts`     | `TextGenerator` interface and the Gemini implementation.           |
| `api/src/services/answering.ts`      | Retrieval + grounded prompt + generation.                          |
| `api/src/services/triage.ts`         | Triage prompt, allowed categories and priorities, output parsing.  |
| `api/src/services/queue.ts`          | Retry delays and lease length shared by both queues.               |
| `api/src/services/triage-queue.ts`   | Claiming pending tickets, triaging them and scheduling retries.    |
| `api/src/services/tickets.ts`        | Submitting, listing, approving, closing and reopening tickets.     |
| `api/src/services/auth.ts`           | Agents, login and sessions.                                        |
| `api/src/services/passwords.ts`      | Password hashing with scrypt.                                      |
| `api/src/scripts/create-agent.ts`    | Command to add an agent.                                           |
| `api/test-fixtures/`                 | Word files the tests upload.                                       |
| `api/migrations/`                    | Database schema, managed with node-pg-migrate.                     |
| `api/Dockerfile`                     | Production image of the API.                                       |
| `web/app/`                           | Next.js pages: review queue, ticket review, ask, documents.        |
| `web/app/actions.ts`                 | Server Actions: the only place the web app calls the API from.     |
| `web/lib/api.ts`                     | Typed client for the API; sends the agent's session token.         |
| `web/proxy.ts`                       | Sends visitors without a session cookie to the login page.         |
| `web/Dockerfile`                     | Production image of the web app.                                   |
| `db/init/`                           | Runs once when the database volume is created.                     |

## Design decisions

- **Model providers sit behind interfaces.** `EmbeddingProvider` and `TextGenerator` hide Voyage and Gemini from the rest of the code. Swapping in Amazon Bedrock or Claude means writing one new implementation, and tests pass in fakes the same way.
- **Plain SQL instead of an ORM.** ORM support for the `vector` type is uneven, and the queries are the core of the project, so they stay visible. Schema changes go through versioned migrations.
- **No approximate index yet.** HNSW and IVFFlat trade accuracy for speed. With a few thousand chunks an exact scan takes milliseconds, so there is nothing to gain yet. The index comes when the data volume justifies it.
- **One chunk per article, chosen by measuring.** The first version cut every 2,000 characters with a 200-character overlap. On a real regulation that left no chunk starting at an article heading, and one starting mid-word, so an article's title and its text often ended up in different chunks. Now each article is one chunk, title included; a chapter title stays with its first article, a long article is split between paragraphs with its heading repeated on every piece, and text without headings is still cut by size. On the evaluation below, the chunk with the answer came first for 75% of the questions instead of 57%, and the text sent to the model dropped by 30%.
- **The prompt is the guardrail.** The model is told to answer only from the supplied fragments, to cite them, and to say so when the answer is missing. If retrieval returns nothing, the model gets no fragments and is only asked to tell the user, in their language, that nothing was found.
- **A reranker decides what reaches the model, because distance could not.** A vector is made from the question alone and another from the chunk alone, so "¿recolectan la basura?" lands close to an article on "residuos peligrosos". On the evaluation, distance could not tell answerable questions from the rest (their closest chunks scored 0.35–0.61 and 0.49–0.61). Voyage's `rerank-3` reads the question and each chunk together: the chunk with the answer scored 0.62–0.94, and the best chunk for questions the regulation does not answer 0.39–0.61. It only reorders the 10 closest chunks, since reading every chunk for every question would be slow; the answer was always among those 10.
- **The minimum score leans low on purpose.** Chunks scoring under 0.5 are dropped. A minimum of 0.6 would reject more unanswerable questions on the evaluation, but the lowest real answer scored 0.62, too close for questions worded in ways the set does not cover. An unrelated chunk that slips through is still caught by the prompt's instruction; a dropped answer is lost.
- **If the reranker fails, the question does not.** On Voyage's free tier a reranker request (about 3,000 tokens) can hit the rate limit when questions come close together. The chunks are then filtered by distance (0.6), as before the reranker, and a warning is logged. Without a reranker, the 0.6 distance threshold is the whole filter; it was calibrated on the demo documents, where matching chunks scored 0.30–0.53 and unrelated ones 0.62–0.83.
- **`rerank-3` over `rerank-3-lite`.** Both ranked the answer first for 98% of the questions. At higher minimum scores `rerank-3` kept every answer longer (at 0.55, `lite` already lost one), so its scores leave more margin.
- **A document is indexed in the background, a batch at a time.** Voyage's free tier allows 10,000 tokens per minute, and an 80-page regulation is about 65,000. Sent in one request, it was rejected with a 429 (we tried). Now the upload only splits the text and stores the chunks without vectors, and answers at once. The worker sends the chunks to Voyage in batches that fit the pace, `VOYAGE_TOKENS_PER_MINUTE` (8,000 by default, leaving room for questions and triage, which also call Voyage), so that regulation takes about 8 minutes while the agent keeps working. With a paid Voyage account the same variable goes up and it takes seconds.
- **One pace for every worker, kept in the database.** Before each batch, a worker reserves Voyage with a single conditional update of a `rate_limits` row: it pushes `available_at` forward by the time the batch takes at the configured pace, only if that time has already passed. Two workers cannot both reserve the same moment, so running more workers does not break the limit (a test starts four at once and only one batch goes out). A worker that finds Voyage busy schedules the document for when it is free, without counting it as a failure, and triages complaints meanwhile; complaints always go first.
- **Progress survives failures, and half a document is never cited.** Chunks without a vector are the work left, so a failed batch is retried after 1, 5 and 15 minutes from where it stopped, not from the start. The last batch and the `ready` status are saved in one transaction, and search only reads documents marked `ready`. The full text is kept too, so a document can be indexed again without uploading it.
- **Word files first, PDF later.** A .docx stores real paragraphs, headings and table cells in reading order, so its text comes out exactly as written. A PDF only stores where each letter is drawn on the page: paragraphs, columns and tables have to be guessed back, and page numbers and headers get mixed into the text. mammoth reads the .docx and leaves headers and footers out. Old binary .doc files are turned down with a message on how to convert them.
- **Tables keep their rows.** mammoth's plain-text mode writes every table cell on a line of its own, which separates a deadline from the complaint type it belongs to. The upload asks for mammoth's HTML instead and writes each row as one line, `Facturación | 10 días hábiles`, so the row stays together in the chunk and in the citation.
- **Upload limits on both sides.** Files over 5 MB are refused by the API, which reads the whole file into memory to convert it, and by the form before uploading, so a big file is turned down at once. The file must also really be a Word document: a renamed text file is rejected, not indexed.
- **Each chunk records which model embedded it.** Vectors from different models are not comparable, so this column shows exactly what needs re-embedding after a model change.
- **A complaint is stored before any AI call, and triaged outside the request.** `POST /tickets` only inserts the row and answers. A separate worker process does the slow part, so a model that takes a minute or is down never makes the customer wait, and restarting the API never cuts a triage in half.
- **The tickets table is the queue.** A `pending_triage` ticket is a job waiting to run, so there is no Redis or message broker to operate, and a job and its ticket can never get out of sync. The worker claims one with `UPDATE ... WHERE id = (SELECT ... FOR UPDATE SKIP LOCKED LIMIT 1)`: each worker locks the row it picks and the others skip it instead of waiting, so several workers can share the queue without ever taking the same ticket (a test runs four claims at once to check it).
- **A claimed ticket has a lease, not a lock held open.** Claiming sets `locked_until` five minutes ahead and commits at once, instead of keeping a transaction open while Gemini thinks. If the worker crashes, the lease runs out and another worker takes the ticket. Calls to Gemini and Voyage time out well before that (2 minutes and 30 seconds), so a slow call can never outlive its lease.
- **Failures are retried with growing delays.** A failed attempt keeps the ticket in the queue with the error and pushes `next_attempt_at` 1, 5 and then 15 minutes ahead. The free tier's 503s and rate limits usually clear by then. After the fourth attempt the ticket becomes `triage_failed`, and an agent can send it back with "Retry triage" once the cause is fixed.
- **It maps one to one onto Amazon SQS.** Sending a message replaces the insert, the lease is SQS's visibility timeout, `next_attempt_at` is a delayed redelivery, and `triage_failed` after four attempts is a dead-letter queue with `maxReceiveCount: 4`. Moving there means replacing `claimNextTicket` and the retry update, while the triage itself stays the same.
- **Model output is validated, never trusted.** Gemini is asked for JSON, but the response is parsed defensively, and the category and priority must belong to fixed lists, which CHECK constraints also enforce in the database. Anything else marks the ticket as failed instead of putting bad data in the queue.
- **The model reads facts; code decides the priority.** Gemini answers narrow questions (is the service interrupted? one customer or a whole area? is there a concrete risk to health or safety?), and a plain function turns those answers into a priority. The same facts always give the same priority, the policy is unit-tested case by case, and every ticket stores the facts and the name of the rule that was applied, so its place in the queue can be explained. Changing the policy means changing tested code, not rewording a prompt.
- **Agents can override the priority, but must say why.** The override needs a note, and the suggested priority and its rule are kept next to the new one.
- **One model call per complaint.** Category, facts, reason and draft come back together, which saves latency and rate-limit usage compared with separate calls for classifying and drafting.
- **A small production image.** The Dockerfile compiles TypeScript in one stage and copies only the compiled code into a clean second stage, without the compiler, tests or dev dependencies. The server runs as a non-root user and, on `docker stop`, finishes requests in flight and closes its database connections before exiting.
- **Migrations run as their own step, not when the API boots.** A one-off `migrate` container uses the same image and exits when done; the API waits for it to succeed. A failing migration stops the rollout instead of crash-looping the API, and a slow one does not hold the server hostage.
- **The browser never calls the API.** Pages are Server Components that fetch on the server, and forms submit to Server Actions, which call the API from the Next.js server. The API needs no CORS setup and its address is never exposed to the browser, which is where authentication would sit once it exists.
- **The agent sees why, not just what.** The ticket screen shows the facts the model read, the rule that turned them into a priority, and the numbered fragments the draft cites, so a wrong priority or an unsupported claim is visible at a glance.
- **Closing a complaint is not the same as rejecting a draft.** A draft the agent disagrees with is edited and approved, so every complaint that needs an answer gets one. Closing without a reply needs a reason from a fixed list, enforced by the database, so closures can be counted and reviewed; a closure made by mistake can be undone.
- **Closed by default.** One Fastify hook requires a logged-in agent on every route; a route opts out with `config: { public: true }`, and only health checks, login and submitting a complaint do. A route someone forgets to mark stays protected instead of open. The check lives in the API, not only in the web app, so calling the API directly does not get around it.
- **Sessions in the database, not JWTs.** Login returns a random token; the API stores only its SHA-256 and checks it on each request. Logging out deletes the row, so the token stops working at once, which a self-contained JWT cannot do before it expires. The cost is one indexed lookup per request.
- **Passwords hashed with scrypt, from Node itself.** No native dependency to install. An unknown email still runs a hash check, so the response time does not reveal which emails belong to agents, and both cases return the same error.
- **Five failed logins lock the email for 15 minutes.** Attempts are counted per email, not per IP address, because every request reaches the API from the web app's server and they would all share one IP. They are stored in the database, so the count survives restarts and holds across several API instances. While locked, even the right password is refused (otherwise guessing would just continue), the API answers 429 with a `Retry-After` header, and unknown emails are locked the same way so a lock does not reveal which emails exist.
- **The cookie never reaches page scripts.** The web app keeps the token in an `httpOnly`, `sameSite=lax` cookie (`secure` in production) and forwards it to the API from the server. After login it only redirects to a path on the same site, so a link with `?from=//other-site` cannot send the agent elsewhere.
- **The public endpoint answers with an id only.** `POST /tickets` used to return the whole triaged ticket. Now that anyone can call it, it returns the id, and the draft and priority stay internal until an agent approves a reply.
- **A human approves every reply.** Approval is a single conditional `UPDATE ... WHERE status = 'awaiting_review'`, so two agents cannot both approve the same ticket: the second one gets a 409.

## Getting started

Requirements: Docker and API keys for [Voyage AI](https://www.voyageai.com) and [Google AI Studio](https://aistudio.google.com). Both offer free tiers. Until a payment method is added, Voyage limits requests to 3 and tokens to 10,000 per minute; documents are indexed slowly to fit, and `VOYAGE_TOKENS_PER_MINUTE` in `.env` raises the pace once that limit is lifted.

```bash
cp .env.example .env          # then fill in the API keys
docker compose up -d --build  # web app on http://localhost:3000, API on :3001
```

A one-off `migrate` container applies pending migrations first, and the API and the `worker` start only if they succeed, so there is no separate setup step. The worker uses the same image as the API with a different command; `docker compose up -d --scale worker=3` runs three of them.

There is no sign-up page: agents are staff, so they are added from the command line. The password is asked for in the terminal, without echoing it:

```bash
docker compose exec api node dist/scripts/create-agent.js ana@example.com "Ana Pérez"
```

Then log in at http://localhost:3000. The "New complaint" form works without logging in, like a customer would use it.

To work on the code with automatic reload, run only the database in Docker and the rest with Node.js 22+:

```bash
docker compose up -d db       # PostgreSQL 17 + pgvector on port 5433
npm install
npm run migrate:up -w api
npm run dev -w api            # API on http://localhost:3001
npm run dev:worker -w api     # triage worker, in a second terminal
npm run dev -w web            # web app on http://localhost:3000, in a third terminal
npm run agent:create -w api -- ana@example.com "Ana Pérez"   # once, to be able to log in
```

Port 5433 avoids clashing with a PostgreSQL already installed on the default 5432. Stop the containers first (`docker compose stop web api worker`), since they use the same ports and the same queue.

### Endpoints

| Method | Path                            | Body                      | Returns                                                                      |
| ------ | ------------------------------- | ------------------------- | ---------------------------------------------------------------------------- |
| GET    | `/health`                       |                           | API status. Public                                                           |
| GET    | `/health/db`                    |                           | Database connectivity. Public                                                |
| POST   | `/auth/login`                   | `{ "email", "password" }` | `{ "token", "agent", "expiresAt" }`; 401, or 429 when locked. Public         |
| POST   | `/auth/logout`                  |                           | `204`; the token stops working                                               |
| GET    | `/auth/me`                      |                           | The logged-in agent                                                          |
| POST   | `/documents`                    | `{ "title", "text" }`     | `201 { "id" }`                                                               |
| POST   | `/documents/upload`             | form: `title`?, `file`    | `201 { "id", "title" }`. A .docx up to 5 MB; title defaults to the file name |
| GET    | `/documents`                    |                           | Documents with their status and indexing progress, newest first              |
| POST   | `/documents/:id/retry-indexing` |                           | Sends a document whose indexing failed back to the worker                    |
| POST   | `/search`                       | `{ "question" }`          | Closest chunks, no LLM call                                                  |
| POST   | `/ask`                          | `{ "question" }`          | `{ "answer", "sources" }`                                                    |
| POST   | `/tickets`                      | `{ "subject", "body" }`   | `201 { "id" }`. Public                                                       |
| GET    | `/tickets?status=`              |                           | Tickets in a status, most urgent first. Default: under review                |
| GET    | `/tickets/:id`                  |                           | One ticket                                                                   |
| POST   | `/tickets/:id/priority`         | `{ "priority", "note" }`  | Overrides the computed priority                                              |
| POST   | `/tickets/:id/approve`          | optional `{ "reply" }`    | Approves the draft, or the edited reply if one is sent                       |
| POST   | `/tickets/:id/close`            | `{ "reason", "note"? }`   | Closes without a reply. Reason: `duplicate`, `spam`, `not_our_service`       |
| POST   | `/tickets/:id/retry-triage`     |                           | Sends a ticket whose triage failed back to the worker                        |
| POST   | `/tickets/:id/reopen`           |                           | Puts a closed ticket back in the queue                                       |

Every route not marked public needs an `Authorization: Bearer <token>` header with the token from `/auth/login`, and answers 401 without a valid one. Sessions last 8 hours.

`/search` is useful for debugging: it returns the closest chunks with their distances, before the relevance threshold that `/ask` applies.

Adding a document answers `201` once it is stored; the worker indexes it afterwards. Document statuses: `pending` while it is being indexed, then `ready`, or `failed` after four failed batches in a row.

Ticket statuses: `pending_triage` → `awaiting_review` → `approved` or `closed`. A closed ticket can be reopened, back to `awaiting_review`; an approved one cannot, since its reply may already have reached the customer. A ticket stays in `pending_triage` while the worker retries; after the last failed attempt it goes to `triage_failed`, and "Retry triage" puts it back.

## Retrieval evaluation

```bash
npm run eval -w api
```

Measures whether search finds the passage that answers a question, so a change to chunking, ranking or the threshold is judged by numbers rather than by trying a couple of questions. The corpus is a real regulation, the Marco Regulatorio for drinking water and sewers of the Buenos Aires area (Ley 26.221, Anexo 2, 220,000 characters; source and license in [api/eval/README.md](api/eval/README.md)). [api/eval/questions.json](api/eval/questions.json) holds 47 questions worded the way a resident would ask them: 40 with the exact quote of the regulation that answers them, and 7 the regulation does not answer.

The script runs in memory with the app's model, distance, top 5, reranker and thresholds, without touching the database. Vectors and reranker scores are cached on disk, so only the first run of a strategy calls Voyage. For each reranker it also prints what every minimum score from 0.30 to 0.80 would do, which is where 0.5 came from. The full report, question by question, is in [api/eval/results.md](api/eval/results.md).

| Search                          | Answer ranked 1st | Answer in top 5 | Answer reaches the model | Unanswerable questions left with no chunks | Text sent per question |
| ------------------------------- | ----------------: | --------------: | -----------------------: | -----------------------------------------: | ---------------------: |
| Chunks of 2,000 chars, distance |               57% |             93% |                      85% |                                        14% |            8,200 chars |
| One chunk per article, distance |               75% |             95% |                      93% |                                        14% |            5,700 chars |
| Per article + `rerank-3`        |               98% |            100% |                     100% |                                        43% |            5,200 chars |

What the numbers show:

- **Splitting by article was worth it**: the answer ranks first far more often, and the model gets less, more relevant text.
- **Distance alone cannot tell when the answer is missing.** On a long regulation about water, every question about water lands close to something: the closest chunk scored 0.35–0.61 for answerable questions and 0.49–0.61 for unanswerable ones.
- **The reranker fixed the order and separates the two.** The answer comes first in 39 of 40 questions, and scores leave a gap between answerable and unanswerable questions that distances did not. With the minimum at 0.5, three of the seven unanswerable questions get no chunks at all; the prompt's instruction handles the rest.
- **47 questions is a small set.** It is enough to compare strategies on the same questions, not to promise these percentages on other documents.

## Tests

```bash
npm run migrate:test -w api   # creates the tables in the test database
npm test -w api
```

- **Unit tests** for chunking, for reading Word files (reading order, table rows, headers and footers left out, empty and fake files rejected), for the priority rules (one case per rule), for parsing model output (malformed JSON, invented categories, facts given as text and missing fields are all rejected), for the Voyage reranker client with `fetch` replaced, and for the evaluation's metrics.
- **Queue tests** for the worker's steps: retries after 1, 5 and 15 minutes and then giving up, skipping a ticket another worker holds until its lease expires, and four claims at the same moment never getting the same ticket. For documents: batches sized to the pace, Voyage reserved for exactly as long as a batch takes, four workers at once sending a single batch, a failed batch resuming where it stopped, and a document staying out of search until its last chunk is indexed.
- **Integration tests** for storing documents, search (including a reranker that reorders chunks, drops low scores, sees beyond the closest five, and fails over to distance), answering and tickets, run against a real PostgreSQL test database with fake model providers. The database is real on purpose: checks such as pgvector rejecting a vector of the wrong size, the ordering of the distance operator, or the conditional update that prevents double approval cannot be faked meaningfully. The providers are fake so tests run offline, for free, in milliseconds.
- **Route tests** mount the routes on their own with the same login hook as the real app and send requests in memory with Fastify's `inject()`, checking validation, 401, 404 and 409 responses. Uploads are sent as real multipart forms, including files that are too large, `.doc` and renamed files.

The test database (`copilot_test`) is separate from the development one, so running the suite never deletes your data. Docker must be running.

> The scripts in `db/init/` only run when the volume is first created. If your volume predates the test database, create it once with `docker compose exec db createdb -U <POSTGRES_USER> copilot_test`.

## Known limitations

- Uploads accept Word files (.docx) only. PDF upload, and OCR for scanned documents, are not supported yet.
- Every agent can do everything; there are no roles such as supervisor or read-only.
- Anyone who knows an agent's email can lock that account for 15 minutes by failing five logins on purpose. That is the usual trade-off of per-account limits; adding a per-IP limit would need the web app to forward the visitor's address, since every request reaches the API from the web app's server.
- Agents cannot change their password or be disabled from the app; that is done in the database for now.
- The worker checks for new tickets and documents every 2 seconds. PostgreSQL's `LISTEN/NOTIFY` could wake it the moment a complaint arrives, if that delay ever matters.
- Categories and priority rules are written for a public utility. Other domains would need them configurable.
- Approving a reply records it but does not send it to the customer.
- The web app repeats the API's response types instead of sharing them from a common package, so both must be updated together.
- The reranker's minimum score rejects only some of the questions the documents do not answer (see [Retrieval evaluation](#retrieval-evaluation)); the model's instructions handle the rest.
- On Voyage's free tier the reranker takes about three questions a minute. Beyond that, questions fall back to the distance filter until the limit resets.
- The evaluation measures search only, not the answers Gemini writes from it.
- The text of each document is kept, but re-indexing it has no button or endpoint yet, so documents uploaded before the switch to article chunks keep their old chunks until uploaded again.
- Questions and complaint triage also call Voyage (embeddings and the reranker) but do not reserve the shared budget; they rely on the room `VOYAGE_TOKENS_PER_MINUTE` leaves below the real limit. A burst of questions during indexing can still go over it: the question then fails and has to be asked again, and an indexing batch that gets a 429 is retried.
- On Gemini's free tier, Google may use prompts to improve its products. Do not send confidential documents with a free-tier key.

## Tech stack

TypeScript · Node.js · Fastify · Next.js · React · Tailwind CSS · PostgreSQL · pgvector · node-pg-migrate · Voyage AI · Google Gemini · Vitest · Docker · GitHub Actions
