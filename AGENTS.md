# AGENTS.md — guidance for coding agents working on Parallax

Parallax is a local-first product-evolution intelligence app: React + Vite + Tailwind client, Express API, shared Zod schemas, and Olostep as
the research provider. Read `docs/ARCHITECTURE.md` before changing the pipeline.

## Commands

- `npm install` · `npm run dev` (Express + Vite middleware on http://localhost:8787) · `npm run build` · `npm start`
- `npm run check` = typecheck + lint + tests + build. Run it before every commit.

## Invariants (do not break)

1. **No fabricated evidence.** A matrix cell may be non-`unknown` only if its quote is grounded in the retrieved page (`groundQuote`). Never
   insert synthetic results into runs, and never fall back to mocks when live research fails.
2. **Unknown ≠ absent.** Only an explicit, grounded non-support quote produces `absent`.
3. **Provider citations are not verification.** URLs returned by Olostep Answers stay `provider_attributed` until Parallax retrieves them itself.
   Never describe AI self-review as verification.
4. **Every evidence ID must resolve.** Run `registry.validate()` on anything a model returns.
5. **Budget first.** Every Olostep call goes through `ResearchGateway.call` (reserve → request → log). No direct `client.*` calls from stages.
6. **Untrusted content stays untrusted.** Third-party text goes through `safeExcerpt` before storage and `mdEscape` before Markdown export. The
   UI renders it only as plain text.
7. **Human approval gates execution packs.** The API returns 403 for packs of non-approved recommendations.
8. **Secrets.** `OLOSTEP_API_KEY` is server-side only. Never log it, return it, or commit `.env`.
9. **Localhost.** Keep the `localOnly` guard (Host allowlist, Origin check, `X-Parallax-Client` header) on all API routes.

## Testing

- Automated tests use the synthetic fixtures in `tests/fixtures.ts` (mocked `fetch`). Keep them deterministic and clearly labelled synthetic.
- Live runs spend credits. Do not run them in CI or without the Product Owner's approval.

## Style

Strict TypeScript, no `any` in production code, small pure functions for anything testable (grounding, scoring, cell rules). Keep UI copy
honest: label estimates as estimates and label provenance explicitly.
