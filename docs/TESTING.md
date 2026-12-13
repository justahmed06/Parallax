# Testing

## Commands

```bash
npm run typecheck   # tsc --noEmit (strict)
npm run lint        # eslint (typescript-eslint, react-hooks)
npm test            # vitest run — deterministic, no network, no credits
npm run build       # vite client build + esbuild server bundle
npm run check       # all of the above
```

## Automated suites (`tests/`)

All provider responses in automated tests are **synthetic fixtures** (`tests/fixtures.ts`), served through an injected `fetch`. They are not
live research and never appear in the app.

| Suite | Covers |
|---|---|
| `schemas.test.ts` | Product input validation, list parsing, size and budget limits, URL safety (schemes, private/loopback/link-local/encoded IPs, credentials, ports) |
| `text.test.ts` | Quote grounding (verbatim / near / fabricated / too short), lexical support, injection neutralization, HTML/Markdown sanitization, domain and repo keys |
| `olostep-client.test.ts` | Documented request shapes and auth header, stringified `json_content` parsing, sources and credits, 402/429/5xx mapping, retryability, no key leakage |
| `gateway.test.ts` | Credit reservation before requests, request limits, retries counted against the budget, non-retryable errors, deduplication, bounded concurrency, cancellation, actual-credit capture |
| `integrity.test.ts` | Evidence semantics (topical mismatch, unrelated negation, changed negatives and numbers, page wording stored for approximate matches, numeric limits, conditional, disputed, polarity-unclear, other-entity passages; retired capabilities — removed, discontinued, formerly offered, deprecated — never counted as support; passages naming several products classified as ambiguous), clause-level assessment and order independence, publisher counting, confidence propagation, unknown versus absent, rejection of ungrounded quotes, vendor claim versus repository documentation, extraction schema keys, evidence ID dedupe and validation, scoring formula, confidence derivation, absence-assertion versus hedged-statement detection, multi-sentence passage matching; compound capabilities (run-4 E35 and unrelated equivalents), advice and instructions (run-4 E30 and equivalents), synonym and positive controls, downstream findings and confidence, publisher ownership (GitHub repo/raw/Pages, GitLab, docs subdomains, shared hosts, mislabelled independence; only identified owners count toward thresholds), compound denials (negative-only, affirmative-only, mixed, contradictory, unknown, retired component, whole-capability denial), polarity-aware verification and recommendations (explicit denial, affirmative support, mixed and contradictory evidence, hedged and conditional statements, six negation variants, unrelated negatives, independent-retrieval aggregation, synthesized proposals presuming a capability), distinctive-term verification (generic words never verify a clause), quantity conflicts (10 against 500 rows, 100 against 1,000) never verify a claim |
| `pipeline.test.ts` | End-to-end run with a mocked provider: competitor discovery and self-exclusion, grounded matrix, evidence-reference integrity, contradiction detection, unsupported absence claims, bogus references, independent retrieval, recommendation downgrade, injection neutralization in evidence and packs, partial-basis routing (incomplete evidence → INVESTIGATE, stated limit → IMPROVE, component denial without affirmative evidence → INVESTIGATE), the auditor's data-mapping scenario end to end (denial → unknown cell, contradicted finding, synthesized IMPROVE downgraded) and its affirmative control (IMPROVE kept), the existing-capability invariant on final `decide()` output (affirmative and negative clauses in either order, shared generic vocabulary, compound components, denial/retirement/planned/deprecated/hedged/conditional/hypothetical/question wording, other-entity clauses, conflicts across passages, misleading upstream verdicts and linked findings, unidentifiable targets, user-supplied and provider-attributed text, and legitimate IMPROVE, PRESERVE, REMOVE and ADD controls), first-party attribution (independent coverage, user reviews, vendor comparisons and marketplaces never establish an existing capability) and presumed quantities, user/observed separation, discontinued and comparison passages kept out of matrix cells, partial provider failure, budget exhaustion, discovery failure |
| `omega.test.ts` | Phase II regressions: provenance (no retrieval stamp on provider citations, stable retrieval times, legacy interpretation), estimate ledger (policy ceiling, over-estimate halt, unreported and uncertain settlement, queued cancellation, Retry-After), scope-bound approval (stale hash 409, profile edit invalidates export 403, revision conflict 409, serialized concurrent reviews, legacy approvals not exportable), directive screening (every reported bypass phrasing, plus false-positive guards) and pack boundaries, the release authority boundary (policy frozen off; pack builder refuses by default; adoption refused on every review status; pack routes 403 in every format, case and HEAD variant; title-versus-scope mismatches, unsupported acceptance criteria and provider instructions confined to the escaped generated section of a brief; earlier-release adoptions listed as history only; tampered snapshots ignored; forged markers in reviewer notes and evidence escaped; source attribution labels; research-export notice; bundle skipping legacy, stale and evidence-insufficient selections), the existing-capability invariant at selection (409 `evidence_insufficient`) and at brief export, the dormant execution-pack model exercised only with an explicit future policy: authority isolation (dimension and decision text never authorized, injected titles refused, marker/heading injection escaped, investigation-only adoption refused, zero-adoption refused, tampered template/owner/adoption snapshots refused at export, previous-model approvals stale; JSON and Markdown), loopback bind/peer checks, egress capture of every outbound body, provider envelope/size/Retry-After/redaction, simultaneous run admission, unreadable records, orphan recovery, byte-for-byte legacy backup, coverage |
| `api.test.ts` | DNS-rebinding Host rejection, cross-origin and missing-header rejection, invalid and unsafe input, body size limit, missing credentials (no simulation), path traversal, key non-exposure, the selection gate for briefs, adoption refused, execution packs refused in every format, review validation, brief JSON fields and trust levels, 8-section Markdown with trust markers, rejection removing exports, profile editing |

## Live acceptance

Live runs spend real credits and are performed manually through the UI or the API with `OLOSTEP_API_KEY` set. Results of the three recorded
acceptance runs, including the evidence spot-check and the defects it surfaced, are in the README under "Live acceptance". Current count:
**359 automated tests**, all passing.

## Browser verification (Phase II)

The production build was served on a spare port with `OLOSTEP_API_KEY` empty and `PARALLAX_DATA_DIR` pointing at **copies** of the historical
records. Headless Chrome (DevTools protocol) captured every view at 320, 390, 768, 1024 and 1440 px. Overflow was measured as elements whose
box extends past the viewport outside their own scroll container (the page clips horizontal overflow, so `scrollWidth` alone is not
trusted): zero at every width after one fix. Scripted checks: the skip link is the first Tab stop, focuses `main` and leaves the hash
route unchanged; onboarding validation moves to the tab containing the first error and focuses it; the mobile menu exposes
`aria-expanded` and returns focus on Escape; a scoped approval on the copy exported a pack whose preview enabled Copy, while the legacy
approval returned 403 and a stale hash returned 409; the v1 backup matched the original byte for byte. The original records' SHA-256
hashes were unchanged afterwards.

## Browser verification (Genesis)

Browser automation tools were not available in that session. The UI was checked with headless Chrome driven over the DevTools protocol
(device-metrics emulation at 1440×900 and 390×844, full-page screenshots, scripted clicks via `Runtime.evaluate`). Screenshots were reviewed by
eye and are not committed.
