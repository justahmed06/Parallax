<p align="center">
  <img src="public/favicon.svg" width="56" alt="" />
</p>

<h1 align="center">Parallax</h1>
<p align="center"><em>See beyond your product.</em><br/>Product Evolution Intelligence — evidence-backed decisions about what to build, preserve, change or avoid.</p>

---

Parallax researches a product and its competitive ecosystem on the live web through **Olostep**. It checks every claim against the pages it
actually retrieved, turns what survives into prioritized decisions, and produces implementation briefs ("execution packs") for Claude Code,
Codex or any engineering agent. Nothing becomes work until you approve it.

**Understand → Discover → Investigate → Evaluate → Verify → Decide → Human review → Execution packs → Re-evaluate**

## Quick start (Windows, macOS, Linux)

Requirements: Node.js ≥ 20 (developed on Node 24) and an [Olostep](https://www.olostep.com/) API key.

```bash
npm install
cp .env.example .env        # PowerShell: Copy-Item .env.example .env
# edit .env and set OLOSTEP_API_KEY=...
npm run dev                 # http://localhost:8787  (API + Vite dev middleware)
```

Production:

```bash
npm run build
npm start                   # serves dist/ on http://localhost:8787
```

Quality gate: `npm run check` (typecheck, lint, 75 tests, production build).

## What Olostep does in Parallax

Olostep is the research layer. Without it, Parallax discovers and retrieves nothing, and it shows a clear error rather than simulated output.

| Endpoint | Used for |
|---|---|
| `POST /v1/scrapes` | Reading the product website and GitHub README; re-retrieving provider-cited sources during verification |
| `POST /v1/scrapes` + `llm_extract` | Locating verbatim sentences per capability on product and competitor pages. Parallax then grounds every quote against the same response's Markdown |
| `POST /v1/searches` | Independent web search that corroborates discovered competitors |
| `POST /v1/answers` (`json_format`) | Landscape discovery (category, competitors, capability dimensions, pain points) and critical synthesis (findings and recommendations citing evidence IDs) |
| `GET /user/credits/info` | Optional balance check |

A run reserves credits before every request, retries included, and stops at the per-run cap (default **150 estimated credits**). The Evidence
tab logs every request and shows estimated and provider-reported credits.

## Integrity model, briefly

- **Grounding:** a capability counts only if its quote is located in the retrieved page text. Quotes that can't be found are rejected and counted.
- **Unknown ≠ absent:** "not found" is shown as *Unknown*. *Absent* requires an explicit, located statement.
- **Provenance labels:** observed, user-provided, vendor claim, public opinion, inference, unverified assumption, contradicted.
- **Verification:** reference integrity, lexical support against cited passages, matrix contradiction checks, and independent re-retrieval of
  provider-cited sources. These are mechanical checks; Parallax does not present AI self-review as verification.
- **Decisions without grounded evidence** are downgraded to INVESTIGATE.
- **Execution packs** label excerpts as untrusted data and neutralize instruction-like text.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/SECURITY.md`](docs/SECURITY.md), [`docs/TESTING.md`](docs/TESTING.md),
[`docs/PRODUCT.md`](docs/PRODUCT.md) and [`docs/REFERENCE_RESEARCH.md`](docs/REFERENCE_RESEARCH.md).

## Live acceptance

LIVE_ACCEPTANCE_PLACEHOLDER

## Limitations

- Local, single-user, no authentication. **Do not expose it publicly.**
- Investigation reads one page per entity (the README for GitHub projects, otherwise the given URL). Features documented elsewhere show as
  *Unknown*.
- Verification is lexical. It catches fabricated quotes, broken references and unsupported absence claims, but it cannot establish that a
  vendor's own statements are true.
- Answers responses do not report credits, so those costs are estimates (20 per call).
- Re-evaluation means running the research again. Run-to-run comparison is not implemented yet.

## License

MIT for Parallax's own code. Fonts (Cormorant Garamond, Inter, IBM Plex Mono) are bundled via Fontsource under the SIL Open Font License.
