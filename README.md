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

Quality gate: `npm run check` (typecheck, lint, 83 tests, production build).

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

Performed on 2026-12-12 against **Automation Desk** ([repo](https://github.com/justahmed06/automation-desk),
[site](https://justahmed06.github.io/automation-desk/)). The only inputs were the name, the two URLs and a one-line description. All results
below were retrieved live. Answers output varies between runs.

| Run | Pipeline state | Competitors investigated | Quotes located / extracted | Findings: supported / partial / unsupported | Decisions | Credits reserved |
|---|---|---|---|---|---|---|
| 1 | Initial | Certifier, Orshot, Smart Certificates | 5 / 5 (all 24 cells unknown) | 0 / 0 / 4 (+1 provider-only) | 4 × INVESTIGATE | 104 |
| 2 | Quote-location extraction | Orshot+n8n workflow, Gmail mail merge | 28 / 28 | 3 / 1 / 2 | 5 | 91 |
| 3 | All audit fixes | MailMyCertificate, GAS certificate generator (open source), Smart Certificates | **47 / 47** | **2 / 3 / 0** | **5** (3 PRESERVE, 1 IMPROVE, 1 INVESTIGATE) | 102 |

**What the audit of runs 1 and 2 found, and what changed as a result:**
- Olostep `llm_extract` left nested `{status, quote}` objects as `not_mentioned`. Extraction now asks only for flat arrays of verbatim quotes
  per capability, and Parallax derives cell status itself from the quotes it can locate in the page.
- Independent re-retrieval required a single sentence to cover ≥50% of a multi-clause claim. It now scores windows of 1–3 sentences and
  has a *partially supported* tier.
- Hedged statements ("the evidence does not establish whether…") were misread as absence claims. Detection now matches explicit absence
  assertions only.
- A matrix-rule decision duplicated a synthesis decision. Deduplication is now dimension-aware.
- Provider citations of pages already retrieved are now checked against that page at no credit cost.
- Discovery returned tutorials and help articles as "direct competitors". The prompt now asks for dedicated products with homepage URLs, and
  article links are reclassified as alternative approaches.

**Run 3 (final):** the top decision was *PRESERVE: keep the review-and-approval gate central to sending*, citing README passages E41 "Review
the PDF and email together.", E43 "Approval binds the recipient, headers, body and attachment." and E45. Others: preserve delivery controls;
improve roster mapping (MailMyCertificate's "Headers auto-detected." vs Automation Desk's explicit CSV mapping) without removing explicit
confirmation; investigate an optional Sheets/Forms intake; preserve the local Windows workflow and measure batch scale. Two decisions were
approved and one deferred **through the UI**. Their execution packs were exported (Markdown + JSON); the deferred pack returned 403.

**Evidence spot-check** (manual, 20 records across runs 2–3): every sampled quote appears verbatim in its source and is attributed to the
right URL. Weaknesses observed: (a) the extractor sometimes pairs a real quote with a loosely related capability, for example "Review the PDF
and email together." filed under *batch sending capacity*. Grounding proves the quote exists, not that it is relevant, and the evidence now
says so. (b) The lexical check is conservative and misses morphology ("automatic header detection" vs "Headers auto-detected"), so some
accurate findings are rated *partially supported*. (c) No competitor in run 3 was corroborated by the web search listings; all are labelled
*Synthesis only*.

**Credits:** 337 consumed in total (account balance 5,500 → 5,163): three runs (~95 each) plus 51 for live contract probes. Scrape and search
calls report actual credits; Answers calls do not, so their cost is estimated at 20 each.

## Limitations

- Local, single-user, no authentication. **Do not expose it publicly.**
- Investigation reads one page per entity (the README for GitHub projects, otherwise the given URL). Features documented elsewhere show as
  *Unknown*.
- Quote-to-capability association is made by the extractor. Parallax verifies that the quote exists, not that it fully demonstrates the capability.
- Discovery quality varies between runs, because it depends on Olostep Answers.
- Verification is lexical. It catches fabricated quotes, broken references and unsupported absence claims, but it cannot establish that a
  vendor's own statements are true.
- Answers responses do not report credits, so those costs are estimates (20 per call).
- Re-evaluation means running the research again. Run-to-run comparison is not implemented yet.

## License

MIT for Parallax's own code. Fonts (Cormorant Garamond, Inter, IBM Plex Mono) are bundled via Fontsource under the SIL Open Font License.
