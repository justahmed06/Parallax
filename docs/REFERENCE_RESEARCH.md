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
| Agent-consumable deliverables | product-research, competitor-radar reports | Execution packs (Markdown + JSON, schema `parallax.execution-pack/v1`) |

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

## Licensing

No code, templates or assets from the references are included, so no attribution notices are needed. If code from the MIT or Apache-2.0
repositories is adopted later, its license and copyright notice must be kept, and Apache-2.0 NOTICE requirements apply.
