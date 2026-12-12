# AGENTS.md — guidance for coding agents working on Parallax

Parallax is a local-first product-evolution intelligence app: React + Vite + Tailwind client, Express API, shared Zod schemas, and Olostep as
the research provider. Read `docs/ARCHITECTURE.md` before changing the pipeline.

## Commands

- `npm install` · `npm run dev` (Express + Vite middleware on http://localhost:8787) · `npm run build` · `npm start`
- `npm run check` = typecheck + lint + tests + build. Run it before every commit.

## Invariants (do not break)

1. **No fabricated evidence.** A matrix cell may be non-`unknown` only if its passage is located in the retrieved page (`locateQuote`) and
   classified as relevant to that capability and subject (`classifyRelation` in `server/research/semantics.ts`). Store the page's own
   passage, never the extractor's paraphrase. Never insert synthetic results into runs or fall back to mocks when live research fails.
2. **Unknown ≠ absent.** Only an explicit, located, relevant non-support passage produces `absent`. Contradictory passages produce `disputed`.
3. **Provider citations are not verification.** URLs returned by Olostep Answers stay `provider_attributed` until Parallax retrieves them itself.
   Never describe AI self-review as verification.
4. **Every evidence ID must resolve.** Run `registry.validate()` on anything a model returns.
5. **Budget first.** Every Olostep call goes through `ResearchGateway.call` (reserve → request → log). No direct `client.*` calls from stages.
6. **Untrusted content stays untrusted.** Third-party text goes through `safeExcerpt` before storage and `mdEscape` before Markdown export. The
   UI renders it only as plain text.
7. **Human approval gates execution packs, scope by scope.** Approval binds the hash of the effective scope (`server/execution/scope.ts`);
   packs are built only from a still-valid approval snapshot. Never export a stale or legacy approval, and never manufacture approval
   snapshots for historical records.
10. **Provenance.** Provider syntheses and citations have `retrievedAt: null`. Reused pages keep their original retrieval time.
11. **History is preserved.** Never rewrite stored Genesis records except through `RunStore` (which backs them up first); interpret them at
    read time (`server/compat.ts`).
12. **Egress.** Pasted documentation is not sent to Olostep unless `egress.sharePastedContext` is true; strategic context respects
    `egress.shareStrategicContext`.
8. **Secrets.** `OLOSTEP_API_KEY` is server-side only. Never log it, return it, or commit `.env`.
9. **Localhost.** Keep the loopback bind check, the `loopbackPeer` socket check and the `localOnly` guard (Host allowlist, Origin check,
   `X-Parallax-Client` header) on all API routes.

## Testing

- Automated tests use the synthetic fixtures in `tests/fixtures.ts` (mocked `fetch`). Keep them deterministic and clearly labelled synthetic.
- Live runs spend credits. Do not run them in CI or without the Product Owner's approval.

## Style

Strict TypeScript, no `any` in production code, small pure functions for anything testable (grounding, scoring, cell rules). Keep UI copy
honest: label estimates as estimates and label provenance explicitly.
