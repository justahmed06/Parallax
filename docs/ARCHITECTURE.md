# Architecture

One repository and one Node process. Express serves the JSON API and the React client (Vite middleware in development, static `dist/client` in
production). Shared Zod schemas in `shared/schemas.ts` are the contract between the server, the UI and the exports.

```
shared/schemas.ts           Zod schemas + types: input, evidence, profile, matrix, findings, recommendations, run, execution pack, URL safety
server/
  index.ts                  Process entry: config, static/Vite serving, localhost bind
  app.ts                    API routes, localhost/origin/header guards, security headers
  config.ts                 Env loading (.env), bounded numeric settings
  store.ts                  JSON-file persistence (data/runs/<id>.json, atomic writes)
  olostep/client.ts         Typed Olostep REST client (scrapes, searches, answers, credits)
  research/
    gateway.ts              Budget reservation, request limits, concurrency, retries, dedupe, cancellation, usage log
    evidence.ts             Central evidence registry (stable IDs, dedupe, reference validation)
    text.ts                 Sanitization, injection neutralization, quote grounding, lexical support, domain keys
    understand.ts           Stage A
    discover.ts             Stage B
    investigate.ts          Stage C (+ matrix cell rules)
    evaluate.ts             Stage D
    verify.ts               Stage E
    pipeline.ts             Orchestrator, run lifecycle, progress, persistence
  decisions/scoring.ts      Transparent priority formula, confidence from grounding
  decisions/recommend.ts    Stage F: matrix-rule + synthesis recommendations, downgrades, ranking
  execution/packs.ts        Stage H: execution pack JSON + Markdown
src/                        React UI (Overview, Landscape, Evidence, Decisions, Execution)
tests/                      Vitest suites; tests/fixtures.ts holds SYNTHETIC mocked provider responses
```

## Pipeline and Olostep usage

| Stage | Olostep call | Est. credits | What it produces |
|---|---|---|---|
| A. Understand | `POST /v1/scrapes` on the product website and on the GitHub README (`raw.githubusercontent.com/<o>/<r>/HEAD/README.md`) | 1 + 1 | Observed purpose statements (lead paragraphs), with sources recorded |
| B. Discover | `POST /v1/answers` with a `json_format` asking for category, competitors (with URLs), 5–7 capability dimensions and public pain points | 20 | Candidate competitors and dimensions (provider-attributed) |
| B. Discover | `POST /v1/searches` (`"<category> alternatives"`, limit 10) | 15 | Independent listings that corroborate competitors (`search_and_answer`) |
| C. Investigate | `POST /v1/scrapes` with `llm_extract.schema` (per dimension: `<key>_supporting_quotes[]` and `<key>_non_support_quotes[]`, verbatim sentences only) for the product and up to N competitors (default 3) | ~11 each (10 actual) | Matrix cells. Status is derived by Parallax from quotes grounded against the same response's `markdown_content` |
| D. Evaluate | `POST /v1/answers` given the profile, matrix digest and evidence register (IDs + untrusted excerpts) | 20 | Findings and candidate recommendations citing evidence IDs |
| E. Verify | `POST /v1/scrapes` on up to 3 provider-cited sources | 1 each | Independent passages that support or refute provider-attributed claims |

A typical run reserves about **110–130 estimated credits** with 3 competitors, against a default cap of **150**. Without Olostep, nothing is
discovered, retrieved or synthesized: the server answers `503 missing_credentials` and does not fall back to mock data.

### Evidence integrity rules (the core of the design)

1. **Grounding.** The extractor only *locates* sentences; it never assigns a status. A matrix cell is non-`unknown` only if at least one
   extracted quote is found in the retrieved page text, either verbatim after normalization or with at least 85% of its distinctive terms
   inside a local window (`groundQuote`). Quotes that can't be found are counted and ignored. A grounded supporting quote plus a grounded
   limiting quote gives `partial`. (Live testing showed `llm_extract` does not reliably fill nested status objects, while flat quote arrays
   work well.) The pairing of a quote with a capability is the extractor's, and evidence records say so.
2. **Unknown ≠ absent.** `absent` requires a grounded quote that explicitly states non-support. "Not mentioned" is always `unknown`.
3. **Source honesty.** Vendor marketing pages yield `claimed`. Repository documentation yields `confirmed`, with the caveat that it is
   self-published and untested. Search snippets are `listing`. Answers-cited URLs are `provider_attributed` until Parallax retrieves them itself.
4. **Reference integrity.** Evidence IDs that don't exist are removed from every finding, recommendation and cell.
5. **Verification.** Each finding is checked for lexical support against its grounded citations (≥35% of key terms is `supported`, lower is
   `partially_supported`). Explicit absence assertions (not hedged "not established" statements) are checked against the matrix: a
   `confirmed`/`claimed` cell makes the finding `contradicted`, and an `unknown` cell makes it `unsupported`. Provider-attributed sources are
   checked against pages already retrieved (free), or scraped again (at most 3). The best 1–3 sentence window must share ≥50% of key terms
   for `supported`, or ≥30% for `partially_supported`. Otherwise the finding is `unsupported` / `assumption`.
6. **Decision downgrade.** A synthesis recommendation with no grounded evidence becomes `INVESTIGATE`. Confidence comes from grounding counts
   and never from model self-assessment.

These checks are lexical and mechanical. They catch fabricated quotes, broken references and unsupported absence claims. They cannot establish
that a page's own statements are true.

### Decisions

- **Matrix rules** (deterministic): differentiators → PRESERVE; majority-competitor capabilities that are explicitly absent (or not part of an
  idea) → ADD; `unknown` on your side → INVESTIGATE; partial → IMPROVE.
- **Synthesis recommendations**: validated, deduplicated against the matrix rules, then scored.
- **Score**: `2×relevance + 2×impact + 2×evidence − effort − risk` (P1 ≥ 11, P2 ≥ 7). All inputs are 1–3 ordinal estimates; evidence is
  0–3 from confidence.

### Human review and execution

Recommendations start as `pending`. Only `approved` ones can be exported (the API returns 403 otherwise). Packs are rebuilt at export time
from the stored run, so they always reflect the current review status and note.

## Persistence

`data/runs/<run_id>.json` (git-ignored). This file holds the complete run record: input, profile, evidence, matrix, findings, decisions, usage
log and progress. Writes are atomic (temp file + rename, retried on Windows file locks). Page bodies are kept in memory only during a run and
are not persisted.

## Key decisions

- **Olostep Answers as the only LLM.** No other model provider is needed. Answers handles synthesis, `llm_extract` handles structured
  extraction, and Parallax's own code does the verification.
- **Polling instead of SSE.** The UI polls `GET /api/runs/:id` every 1.2 s during a run. This is simpler and robust enough locally.
- **Single active run.** This protects the credit budget from accidental parallel runs.
- **No database.** JSON files are enough for local single-user history.
