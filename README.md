<p align="center">
  <img src="public/favicon.svg" width="56" alt="" />
</p>

<h1 align="center">Parallax</h1>
<p align="center"><em>See beyond your product.</em><br/>Product Evolution Intelligence — evidence-backed decisions about what to build, preserve, change or avoid.</p>

---

Parallax researches a product and its competitive ecosystem on the live web through **Olostep**. It checks claims against the pages it
actually retrieved, turns what survives into prioritized product-evolution proposals (PRESERVE, ADD, IMPROVE, MODIFY, REMOVE, INVESTIGATE,
AVOID), and exports the ones you select as **Product Evolution Briefs** for engineers, Claude Code, Codex or any coding agent.

**Understand → Discover → Investigate → Evaluate → Verify → Propose → Human review → Product Evolution Brief → Re-evaluate**

> **Release boundary.** This release is decision support, not implementation authorization. Parallax keeps four things apart:
> **evidence-grounded research** (passages actually retrieved, with source attribution), **provisional interpretation** (what the research
> and Parallax's heuristic checks suggest it means), **human-reviewed proposals** (a reviewer selected a proposal for further consideration;
> this does not certify the generated statements), and **independently authorized implementation**, which happens outside Parallax after
> someone inspects the product and validates the brief's assumptions. No generated text becomes an instruction through any route.

## Quick start (Windows, macOS, Linux)

Requirements: Node.js 24 (`.nvmrc`; `engines` allows `^24 || >=26`, the range every dependency supports; tested on 24.13) and an
[Olostep](https://www.olostep.com/) API key.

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

Quality gate: `npm run check` (typecheck, lint, 337 tests, production build). The server only binds to a loopback address and refuses to
start otherwise.

## What Olostep does in Parallax

Olostep is the research layer. Without it, Parallax discovers and retrieves nothing, and it shows a clear error rather than simulated output.

| Endpoint | Used for |
|---|---|
| `POST /v1/scrapes` | Reading the product website and GitHub README; re-retrieving provider-cited sources during verification |
| `POST /v1/scrapes` + `llm_extract` | Locating verbatim sentences per capability on product and competitor pages. Parallax then grounds every quote against the same response's Markdown |
| `POST /v1/searches` | Independent web search that corroborates discovered competitors |
| `POST /v1/answers` (`json_format`) | Landscape discovery (category, competitors, capability dimensions, pain points) and critical synthesis (findings and recommendations citing evidence IDs) |
| `GET /user/credits/info` | Optional balance check |

Every attempt (retries included) reserves its estimated cost before it is sent. Settlement replaces the estimate with the provider-reported
charge where one is reported; unreported and uncertain attempts (cancelled, timed out) keep the estimate as committed spend; a charge above
the estimate that uses up the headroom halts further work. The server's policy ceiling (default **150 estimated credits**,
`PARALLAX_MAX_CREDITS_PER_RUN`) can be lowered per run but never raised by the browser. **This is an estimate ceiling, not a billing
guarantee:** Olostep does not enforce a per-run cap, and your Olostep dashboard is the authority on charges.

## What leaves your computer

| Data | Sent to Olostep? |
|---|---|
| Product name, website/repo URLs, description, audience, capabilities, competitor names, URLs Parallax reads | Yes |
| Objectives, philosophy, constraints | Yes by default (toggle in onboarding; still used locally when off) |
| Pasted documentation | **No** by default; an excerpt only if you opt in |
| API key, research records, approvals, notes | No (server-side / `data/` on this computer) |

Olostep retains request results for about 7 days by default according to its documentation. Parallax does not request zero retention and
cannot guarantee deletion.

## Integrity model, briefly

- **Grounding and relevance:** a quote counts only if it is located in the retrieved page *and* passes deterministic checks that it is about the
  capability, about the subject (not a rival), and of the polarity claimed. Approximate matches store the page's own wording and are rejected
  if a negation or a number differs.
- **Cell states:** documented (own repository docs — documentation, not observed execution), claimed, partial (stated limit), conditional
  (plan/edition/release), disputed (both supported and denied), absent (explicit, relevant denial), unknown.
- **Unknown ≠ absent:** "not found" is shown as *Unknown*.
- **Provenance v2:** every record carries a source role (own documentation, vendor marketing, marketplace, independent coverage, user review,
  search listing, provider synthesis/citation, your input), publisher, page hash and quote location. Provider citations are labelled *cited*,
  never *retrieved*.
- **Verification:** each clause of a finding must be supported by a single cited passage; results do not depend on citation order; many
  excerpts from one publisher count as one source; comparative claims backed only by the product's own pages stay partial.
- **Confidence** derives from the evidence profile (publishers, independent sources, linked partial/disputed/contradicted results).
- **Proposals that presume an existing capability** (IMPROVE, PRESERVE, MODIFY, REMOVE) need affirmative wording from the product's own
  (first-party) pages for the named capability, and any quantity they presume. Otherwise they become INVESTIGATE, with the reason recorded.
  This is a conservative wording check, not proof that the product behaves that way. A different quantity (10 against a claimed 500 rows)
  never verifies a claim.
- **Selection** (the review "approve" action) means *selected for further consideration*. It binds a SHA-256 hash of the exact proposal
  shown; any change makes it stale. Generated lines cannot be adopted as instructions in this release, on any route.
- **Product Evolution Briefs** separate trusted content (Parallax's fixed rules, your own constraints and objectives) from provisional
  generated proposals and from untrusted research excerpts, with explicit markers. They list assumptions to validate, questions to
  investigate and proposed evaluation criteria, and label each source as first-party, competitor, third-party, unknown publisher or AI synthesis.
  Execution packs (implementation authority) are unavailable in this release.
- **Coverage** (insufficient / limited / adequate) is reported separately from pipeline completion.

See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md), [`docs/SECURITY.md`](docs/SECURITY.md), [`docs/TESTING.md`](docs/TESTING.md),
[`docs/PRODUCT.md`](docs/PRODUCT.md) and [`docs/REFERENCE_RESEARCH.md`](docs/REFERENCE_RESEARCH.md).

## Phase II (refinement)

Phase II resolved the fourteen findings of the independent audit (OMEGA-01…14): evidence semantics, clause-level verification, provenance,
the estimate ledger, scope-bound approvals, execution boundaries, loopback enforcement and egress controls, provider-adapter hardening,
race-free admission, validated persistence with orphan recovery, coverage reporting, accessibility fixes, licensing preparation and the
smoked-crystal interface. No live research was run in Phase II; it was verified with deterministic fixtures and copies of the historical
records. See [`docs/DESIGN.md`](docs/DESIGN.md) for the design system.

**Historical records** created by the Genesis build are read without being rewritten. They are shown as recorded, with a separate
read-time note describing what current rules would read differently. Their approvals stay visible but must be re-reviewed before a brief is exported,
because the exact approved scope was not recorded. Before Parallax first modifies such a record it saves a byte-for-byte copy in
`data/runs/.backup/`.

## Live acceptance (Genesis, historical)

The section below is preserved as recorded at the end of the Genesis build. Its figures were produced by the Genesis rules, which counted
excerpts rather than sources and did not check quote relevance; under the Phase II rules those records are labelled legacy.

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

- Local, single-user, no authentication. The server refuses non-loopback hosts. **Do not expose it publicly.**
- Investigation reads one page per entity (the README for GitHub projects, otherwise the given URL). Features documented elsewhere show as
  *Unknown*.
- Relevance and polarity checks are deterministic and lexical. They reject clear mismatches, negations and rival-attributed passages, but cannot
  prove that a relevant passage fully demonstrates a capability.
- Bounded extra retrieval to corroborate decisive claims beyond the one investigated page is not implemented; coverage reports the gap.
- Discovery quality varies between runs, because it depends on Olostep Answers.
- Verification is lexical. It catches fabricated quotes, broken references and unsupported absence claims, but it cannot establish that a
  vendor's own statements are true.
- Answers responses do not report credits, so those costs are estimates (20 per call). The credit ceiling is a local estimate, not a
  provider-enforced cap.
- Re-evaluation means running the research again. Run-to-run comparison is not implemented yet.

## Licence

[MIT](LICENSE) © 2026 Muhammad Ahmed Nasir. Bundled third-party assets (Poppins, Cormorant Garamond and IBM Plex Mono under the SIL OFL 1.1;
Material Symbols under Apache-2.0; React and Zod under MIT) are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md), and their licence texts ship in
`dist/client/licenses/`. Google Sans is not bundled.
