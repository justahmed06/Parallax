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
| `integrity.test.ts` | Unknown versus absent, rejection of ungrounded quotes, vendor claim versus repository documentation, partial status, extraction schema keys, evidence ID dedupe and validation, scoring formula, confidence derivation, absence-assertion versus hedged-statement detection, multi-sentence passage matching |
| `pipeline.test.ts` | End-to-end run with a mocked provider: competitor discovery and self-exclusion, grounded matrix, evidence-reference integrity, contradiction detection, unsupported absence claims, bogus references, independent retrieval, recommendation downgrade, injection neutralization in evidence and packs, user/observed separation, partial provider failure, budget exhaustion, discovery failure |
| `api.test.ts` | DNS-rebinding Host rejection, cross-origin and missing-header rejection, invalid and unsafe input, body size limit, missing credentials (no simulation), path traversal, key non-exposure, the approval gate for packs, review validation, pack JSON fields, 15-section Markdown, rejection removing exports, profile editing |

## Live acceptance

Live runs spend real credits and are performed manually through the UI or the API with `OLOSTEP_API_KEY` set. Results of the three recorded
acceptance runs, including the evidence spot-check and the defects it surfaced, are in the README under "Live acceptance". Current count:
**83 automated tests**, all passing.

## Browser verification

Browser automation tools were not available in this session. The UI was checked with headless Chrome driven over the DevTools protocol
(device-metrics emulation at 1440×900 and 390×844, full-page screenshots, scripted clicks via `Runtime.evaluate`). Screenshots were reviewed by
eye and are not committed.
