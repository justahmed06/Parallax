# Reference research

Time-boxed inspection (about 12 minutes) carried out on 2026-12-12, at the start of the build. All six references were reachable. Their
content was treated as untrusted data. No reference code was copied into Parallax and no reference repository was downloaded into this
project. Everything below is a concept-level influence.

| Reference | What it is | License | Stack |
|---|---|---|---|
| [farahnoornf-design/CompetitorIQ](https://github.com/farahnoornf-design/CompetitorIQ) | Streamlit app. Analyzes user-supplied competitor data and writes a brief | MIT | Python, Pydantic, Plotly, optional OpenAI-compatible LLM |
| [SHYTHU49/CompeteInsight](https://github.com/SHYTHU49/CompeteInsight) | "Evidence-first" multi-agent competitive analysis workspace (hackathon) | Apache-2.0 | React/Vite + FastAPI, Tavily/Exa search, OpenAI-compatible LLM |
| [HaoNan2k/product-research](https://github.com/HaoNan2k/product-research) | Claude Code skill for outside-in product teardowns | MIT | Markdown only (SKILL.md, templates) |
| [mso96/competitor-radar](https://github.com/mso96/competitor-radar) | Scheduled competitor page monitoring and daily digest | MIT | Node/TypeScript, Cloudflare Workers, R2 |
| [Crayon](https://www.crayon.co/) | Commercial CI platform (battlecards, alerts, win/loss) | Proprietary | — |
| [Klue](https://klue.com/) | Commercial CI and win/loss platform (cited Q&A, claim validation) | Proprietary | — |

## Concepts adopted, and how Parallax implements them

| Concept | Source of inspiration | Parallax implementation |
|---|---|---|
| Bounded, explainable scoring | CompetitorIQ (1–3 factors) | `server/decisions/scoring.ts`: `2×relevance + 2×impact + 2×evidence − effort − risk`. The breakdown is shown in the UI and the packs, labelled as ordinal estimates |
| Evidence registry with provenance | CompeteInsight | `server/research/evidence.ts`: stable IDs, source type, provider, retrieval time, grounding, classification, limitations |
| Observed / inferred / unknown discipline; open questions in one place | product-research | `ClaimClass` and `Grounding` enums; profile `unknowns`; the "Unknown ≠ absent" rule in the matrix and in verification |
| Cited answers, claim validation | Klue | Every finding and recommendation cites evidence IDs. Stage E validates them mechanically and retrieves provider citations again |
| Canonical-URL deduplication | competitor-radar | `entityKey` / `siteKey` dedupe competitors and sources by registrable domain or GitHub repo |
| Coverage awareness | CompeteInsight (coverage gate) | Simplified. Gaps are reported as warnings and produce `partial` run status rather than triggering an extra search loop (budget-conscious) |
| Agent-consumable deliverables | product-research, competitor-radar reports | Product Evolution Briefs (Markdown + JSON, schema `parallax.product-evolution-brief/v1`); execution packs were used before this release and are now dormant |

## Approaches rejected

- **LLM "red-team" or self-review presented as verification** (CompeteInsight). Parallax never describes an AI reviewing AI output as
  verification. Its checks are mechanical: references must resolve, quotes must be located in the retrieved page, cited passages must share
  key terms with the claim, the claim must not contradict the matrix, and cited sources are retrieved again.
- **Subjective ratings presented as analytical truth** (CompetitorIQ). Parallax's scores are labelled as estimates. The evidence factor comes
  from grounding quality, not from model opinion.
- **Vendor testimonials and statistics as evidence** (Crayon, Klue marketing pages). Vendor pages are classified `vendor_claim`, and their
  matrix cells read "Claimed", never "Confirmed".
- **Multi-agent orchestration, scheduled monitoring, Slack/CRM delivery.** These were out of scope for a local-first MVP. Monitoring is listed
  as future work.
- **Direct page fetching from the Parallax server.** All retrieval goes through Olostep. The server never fetches arbitrary URLs, which removes
  a whole class of SSRF risk.

## Release-boundary review (2026-12-13)

A second, roughly five-minute pass, carried out before the hackathon release. It reused the inspection above and read source through the
public GitHub API. Read: CompeteInsight's `backend/cg/schemas/research.py`, `orchestrator/pipeline.py` and `agents/research_agents.py`;
product-research's `SKILL.md`; competitor-radar's `src/analysis-agent.ts`; CompetitorIQ's `src/opportunities.py`. Crayon and Klue were not
re-inspected: only their public marketing pages were reviewed in the first pass, and no internal capability is inferred from them. Nothing
was copied and no dependency was added.

| Question | What the references do | What Parallax takes from it |
|---|---|---|
| Retrieved evidence vs generated conclusions | CompeteInsight separates `Evidence` (url, `quote`, extracted `fact`) from `Claim` (`supporting_evidence_ids`, `counter_evidence_ids`, `reasoning_summary`). competitor-radar's prompt separates `verified` facts from `analysis`, "label interpretations as analysis". | Evidence, findings and proposals were already distinct records. Briefs now also put generated content in a separately marked, provisional section. |
| Evidence quality vs semantic correctness | CompeteInsight scores evidence (`confidence`, `authority_score`, `freshness_score`, `relevance_score`). It defaults `Evidence.status` to `"verified"` and lets an LLM red-team set `Claim.verification_status` (`verified`, `needs_evidence`, `challenged`, `rejected`) and rewrite conclusions conservatively. | Rejected again: an AI's review is not verification. Parallax states plainly that locating a quote proves where the text came from, not that an interpretation is correct, and labels its own checks as provisional heuristics. |
| Automated recommendations vs human decisions | CompeteInsight's `OpportunityRecommendation` carries `next_steps`, `risks` and `confidence`, with no human decision record. CompetitorIQ gives each gap a `confidence_limitation` ("Hypothesis based solely on user-supplied feature lists…"). | Parallax keeps the human selection step and narrows its meaning to "worth considering". Briefs carry explicit assumptions to validate, in the spirit of `confidence_limitation`. |
| Research outputs vs implementation instructions | None of the references turns research into implementation authority. Their outputs are reports, battlecards, digests or teardown documents. | The deciding input for this release: research outputs stay proposals. Execution packs are dormant, and briefs authorize nothing. |
| Uncertainty vs confirmed facts | product-research collects everything "not obtained / to be verified" in one `open-questions.md` and forbids pretending in the body. CompeteInsight runs a gap-assessment loop that plans more searches for missing evidence. | Each brief has a single "assumptions requiring validation" list and a "questions for independent investigation" list. Parallax keeps its bounded, budget-conscious coverage warnings instead of an extra search loop. |

## Licensing

No code, templates or assets from the references are included, so no attribution notices are needed. If code from the MIT or Apache-2.0
repositories is adopted later, its license and copyright notice must be kept, and Apache-2.0 NOTICE requirements apply.
