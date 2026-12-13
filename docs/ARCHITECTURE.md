# Architecture

One repository and one Node process. Express serves the JSON API and the React client (Vite middleware in development, static `dist/client` in
production). Shared Zod schemas in `shared/schemas.ts` are the contract between the server, the UI and the exports.

```
shared/schemas.ts           Zod schemas + types: input, evidence, profile, matrix, findings, recommendations, run, execution pack (dormant), URL safety
server/
  index.ts                  Process entry: loopback bind check (fails otherwise), orphan recovery, static/Vite serving
  compat.ts                 Read-time interpretation of stored runs (legacy notes, approval states, effective scopes, coverage)
  app.ts                    API routes, localhost/origin/header guards, security headers
  config.ts                 Env loading (.env), bounded numeric settings
  store.ts                  JSON-file persistence: atomic writes, validated reads, serialized per-run updates with revisions,
                            bounded failure-isolated history, orphan recovery, byte-for-byte backup of v1 records
  olostep/client.ts         Typed Olostep REST client (scrapes, searches, answers, credits)
  research/
    gateway.ts              Budget reservation, request limits, concurrency, retries, dedupe, cancellation, usage log
    evidence.ts             Central evidence registry (stable IDs, dedupe, reference validation)
    text.ts                 Sanitization, injection neutralization, lexical support, domain keys
    semantics.ts            Quote location (exact / normalized / approximate) and capability-relation classification
    provenance.ts           Page records, publishers, source roles, retrieval-problem detection, diagnostic redaction
    coverage.ts             Coverage assessment, separate from pipeline completion
    understand.ts           Stage A
    discover.ts             Stage B
    investigate.ts          Stage C (+ matrix cell rules)
    evaluate.ts             Stage D
    verify.ts               Stage E
    pipeline.ts             Orchestrator, run lifecycle, progress, persistence
  decisions/scoring.ts      Transparent priority formula, confidence from grounding
  decisions/recommend.ts    Stage F: matrix-rule + synthesis recommendations, downgrades, ranking
  execution/policy.ts       Release authority policy: implementation authority OFF in this release (frozen; a code change to alter)
  execution/scope.ts        Effective scope, scope hash, directive screening, selection (approval) state
  execution/brief.ts        Stage H: Product Evolution Brief JSON + Markdown (trusted / generated / untrusted research), source attribution
  execution/packs.ts        Dormant: execution pack v3 (implementation authority). Refuses under the release policy; no route reaches it
src/                        React UI (Overview, Landscape, Evidence, Decisions, Briefs)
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

### Evidence integrity rules (Phase II)

1. **Location.** Each extracted quote is located in the cleaned page text: exactly, after normalization, or approximately (a window of 1–3
   segments covering ≥85% of stemmed terms). An approximate match is rejected if negation differs or any number is missing, and the stored
   passage is always the page's own text; the extractor's wording is kept separately as `extractorText`.
2. **Relation.** `classifyRelation` decides whether the located passage is about another known entity (`other_entity`), unrelated to the
   capability (too few name or description terms; quantitative capabilities need a quantity), negative, conditional (plan/edition/release),
   limited, or supporting. A negative passage offered as support is `polarity_unclear`: kept as evidence, listed as rejected, never counted.
3. **Status.** At most two supporting and two negating passages per cell. Support and denial together give `disputed`; only negation gives
   `absent`; limits give `partial`; conditions give `conditional`; support from the subject's own repository gives `confirmed` (shown as
   *documented*), from vendor pages `claimed`. Nothing else leaves a cell `unknown`.
4. **Provenance.** Every record carries source role, publisher, requested and provider-reported URL, content hash, quote match and location.
   Provider syntheses and citations have no retrieval time (`citedAt` instead). Reused pages keep their first retrieval time.
5. **Findings.** A finding is split into clauses; each must be supported by a single cited passage (≥0.5 key-term coverage, ≥0.3 partial).
   Results are independent of citation order. Weak-only roles cap at partial; comparative claims supported only by one subject's pages cap at
   partial; several excerpts from one publisher are one source. Absence assertions are checked against the matrix, including disputed cells.
5b. **Components and statement type.** A compound capability ("Email personalization and Gmail delivery") needs every component
   established (named products such as Gmail must appear literally); a passage covering only some is `incomplete` (partial cell, basis
   `incomplete_evidence`, routed to INVESTIGATE rather than IMPROVE). A passage denying only some components is `denies_component`:
   negative evidence that affirms nothing (alone the cell stays unknown; with affirmative evidence for another component it is a stated
   limit; with full support it is disputed). IMPROVE requires grounded affirmative evidence of the product's own capability.
5c. **Polarity (shared).** `semantics.ts` scopes a negative cue to its clause segment (`polarityToward`, `evidencePolarity`), so an
   unrelated negative ("No account is required") neither denies a capability nor flips support. The same interpretation drives the
   matrix (negate-mode denials), finding verification (a passage denying what a clause affirms — or affirming what it denies —
   contradicts it; hedged or mixed passages support only partially; independent retrieval likewise) and recommendations
   (synthesized IMPROVE/PRESERVE/MODIFY/REMOVE need affirmative evidence from the product's own sources and a matrix cell that is not
   absent or disputed; otherwise they are downgraded to INVESTIGATE with the reason recorded). Usage instructions are `instruction` (partial at most); advice ("send a
   test to yourself first") is `recommendation` and is not counted. Claim classes distinguish `documented` (the product's own docs or
   repository), `vendor_claim`, `third_party_claim`, `provider_synthesis` and `observed` (only what Parallax itself verified).
6. **Confidence** comes from an evidence profile. Publishers are counted by **owner**, not hostname (a GitHub repository, its raw files and
   its `*.github.io` site are one owner; shared hosts such as medium.com or netlify.app, marketplaces and URL-less items have unknown
   ownership: they remain evidence but are never counted as an owner or as independent).
   High requires two owners including an independent one; partial, disputed, unsupported
   or contradicted linked results lower it.
7. **Downgrades.** Unsupported or contradicted synthesis proposals become investigation-only scopes; the original is kept as
   `originalProposal`, outside any approvable scope.
8. **Existing-capability invariant (final boundary).** A recommendation that presumes an existing capability (IMPROVE, PRESERVE, MODIFY,
   REMOVE) needs affirmative, attributable evidence for the specific capability or component it would change. `existingCapabilityCheck`
   (`decisions/recommend.ts`) enforces this on every final recommendation, whatever its origin (matrix rule or provider synthesis), and
   ignores upstream verdicts, confidence and finding statuses. Selection and brief export run the same check (409/403
   `evidence_insufficient`), so neither a reviewer nor a stored record can bypass it. The check:
   - **Identifies the target.** The target is the capability dimension the proposal names (only the components named in its title), and
     any residual distinctive words in the title ("… and deploy to production") are a further target. Without a dimension, the title
     must carry at least two distinctive words, and then the whole title is the target. Generic verbs, nouns and modifiers ("provides",
     "app", "data", "workflow", "core") never identify, affirm or deny a capability. A single distinctive word is not enough to identify
     a component: the component's other words must appear in the same clause.
   - **Takes attributable evidence.** Only verbatim or near-verbatim passages from the product's own first-party sources (its repository
     or website: `self_documentation`, `vendor_marketing`) are used, and all of them are checked, so a denial cannot hide in an uncited
     passage. Third-party pages about the product (reviews, comparisons, marketplaces, unknown publishers), passages about another or an
     ambiguous entity, user-supplied text and provider citations are excluded. The product's matrix cell must not be absent or disputed.
   - **Quantities.** A quantity the proposal presumes ("Improve 500-row import") must be stated by a first-party passage; otherwise it fails.
   - **Requires, per target.** At least one clause containing every one of the target's words, stated affirmatively. A denying clause
     (negation, retirement) blocks the proposal. So does an uncertain one: hedged, planned, deprecated, conditional or hypothetical
     wording, a request or wish, a question, another entity in the clause, or a subject-less negative fragment in the same sentence
     ("Gmail delivery: no."). One component's affirmation never counts for another.
   - **Fails safe.** A failing proposal becomes INVESTIGATE, and the reason and the original proposal are recorded. It is a conservative
     abstention, not a natural-language reading: wording it cannot confirm is treated as unconfirmed.
   Finding verification uses distinctive terms only, so generic words cannot verify a clause, and a passage stating a different quantity
   than a clause (10 against 500 rows) counts against it, never for it. Parallax does not reason about units or ranges. A finding status can
   only lower confidence; it never authorizes an existing-capability recommendation.

### Trust model: evidence, interpretation, proposal, human judgment, implementation

| Layer | What it is | How Parallax represents it |
|---|---|---|
| A. Retrieved evidence | A passage actually obtained from a source | Evidence records with URL, page hash, quote location (`verbatim`/`near_verbatim`/…); provider citations are never "retrieved" |
| B. Source attribution | Who published it, relative to the product | `sourceRole`, owner-based publisher identity; briefs label each item `target_product`, `competitor`, `independent_publisher`, `unknown_publisher`, `provider_generated` or `owner_provided` |
| C. Proposed interpretation | What research and AI synthesis suggest it means | Findings, matrix cells, proposals: always labelled as generated or rule-derived |
| D. Evidence assessment | What deterministic checks establish, and what remains uncertain | Verification statuses, confidence basis, existing-capability check. **Provisional and heuristic**: locating a quote proves where the text came from, not that an interpretation is right |
| E. Human decision | Whether a reviewer thinks a proposal is worth pursuing | Selection bound to a scope hash. It certifies nothing and authorizes no implementation |
| (F. Implementation) | Changing the product | Outside Parallax in this release, after independent validation |

### Evidence integrity rules (Genesis, historical)

The rules below describe how Genesis records were produced. They are kept so legacy records can be interpreted.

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

### Human review and Product Evolution Briefs (release policy)

`execution/policy.ts` sets `RELEASE_POLICY.implementationAuthority = false` (a frozen object; enabling it is a reviewed code change, not a
setting). Under it:

- **Selection.** The review action `approved` is stored as before but means *selected for further consideration* (`approval.meaning`). It
  must quote the scope hash the reviewer saw (409 if it changed). Any `adopt` list, on any status, is refused (400 `authority_unavailable`).
- **Briefs.** `GET /api/runs/:id/briefs[/:rid]` (JSON or Markdown) builds a Product Evolution Brief from the **current** scope for a selection
  whose hash still matches (403 `not_selected`, `rereview_required`, `scope_changed` or `evidence_insufficient` otherwise). A brief has three
  trust levels: `trusted` (Parallax's constant handling rules, the owner's constraints, philosophy and objectives, the reviewer's note),
  `generated` (title, problem, rationale, candidate improvements, acceptance considerations, non-goals, risks: provisional, labelled with
  their origin) and `evidence` (untrusted excerpts with attribution and quote check). It also lists assumptions to validate, questions for
  independent investigation and template evaluation criteria. Nothing is read from the stored approval snapshot except its hash, date, note
  and (as history only) lines adopted under the earlier release, so a tampered snapshot cannot inject content. Markdown wraps the three
  levels in `<!-- parallax:trusted-instructions -->`, `parallax:generated-proposal` and `parallax:untrusted-research` markers; the heading
  carries no generated text and all generated and research text is escaped.
- **Execution packs.** `GET /api/runs/:id/packs[/:rid]` returns 403 `implementation_authority_disabled` in every format. `buildPack` and
  `approvedPacks` throw the same code unless explicitly given a future policy; only tests do that.
- **Research export.** `GET /api/runs/:id/export` carries a `releasePolicy` notice: approvals in it are selections, and scope or adopted
  lines are not instructions.

The implementation-authority model below is kept, and tested, for a future release.

#### Dormant implementation-authority model

Recommendations start as `pending`. The effective scope has three parts: `authorized` (fixed Parallax templates for the decision's authority
mode, plus the owner's onboarding constraints), `proposals` (every research- or provider-derived action line, keyed, screened and
non-authoritative) and `context` (decision title, problem, rationale, product context, evidence digests). INVESTIGATE/AVOID map to authority
mode `investigate` (no adoption possible, template acceptance only); other categories to `implement`, where approval must adopt at least one
implementation or in-scope proposal (400 `nothing_authorized`; investigate adoption → 400 `investigation_only`). The scope is canonicalised and hashed. The UI shows that
scope; approval must quote its hash (409 if it changed) and stores an immutable snapshot plus review history. Packs are built only from a
snapshot whose hash still equals the current scope's hash (403 `scope_changed` otherwise); approvals recorded before snapshots existed are
`legacy` and require re-review (403 `rereview_required`); approvals recorded under the earlier authority model are `stale`. At export
`assertAuthority` re-checks every authorized line (template text for this mode, the owner's own input, or an adopted proposal key) and the
recorded authorized-scope hash (403 `authority_violation`). Pack v3 Markdown wraps the authorized scope, context and untrusted research in
`<!-- parallax:… -->` markers; the heading carries no research text and all research text is escaped.

### Expenditure

`ResearchGateway` keeps an estimate ledger per run: `inFlightCredits` (reserved, unsettled), `committedCredits` (reported charges, or the
estimate when unreported or uncertain), counters for unreported, uncertain and over-estimate attempts, and `halted` once a reported charge
removes the remaining headroom. Admission requires `committed + inFlight + estimate ≤ ceiling`. The ceiling is `min(user, policy)` where the
policy is `PARALLAX_MAX_CREDITS_PER_RUN`.

## Persistence

`data/runs/<run_id>.json` (git-ignored). This file holds the complete run record: input, profile, evidence, matrix, findings, decisions, usage
log and progress. New records carry `schemaVersion: 2`, a `revision` counter and recorded coverage. Writes are atomic (temp file + rename,
retried on Windows file locks) and serialized per run. Reads are validated against the schema; malformed files are listed as unreadable
and left untouched. At startup, runs left `queued`/`running` by a previous process are marked `interrupted` (never resumed). Genesis (v1)
records are never migrated in place: `server/compat.ts` adds a read-time `compat` block, and before Parallax first modifies one it writes a
verified copy to `data/runs/.backup/<id>.v1.json`. Page bodies are kept in memory only during a run and are not persisted.

## Key decisions

- **Olostep Answers as the only LLM.** No other model provider is needed. Answers handles synthesis, `llm_extract` handles structured
  extraction, and Parallax's own code does the verification.
- **Polling instead of SSE.** The UI polls `GET /api/runs/:id` every 1.2 s during a run. This is simpler and robust enough locally.
- **Single active run.** This protects the credit budget from accidental parallel runs.
- **No database.** JSON files are enough for local single-user history.
