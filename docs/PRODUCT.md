# Parallax — product

**Category:** Product Evolution Intelligence · **Tagline:** See beyond your product.

Parallax helps founders, product managers, engineers and agencies decide what is worth building, improving, preserving, modifying, removing,
investigating or avoiding. It sits between external research and engineering execution. It gathers public evidence about a product and its
ecosystem, checks that evidence mechanically, turns it into prioritized proposals, and exports the proposals a human selects as Product
Evolution Briefs for engineers and coding agents. A brief is decision support: it authorizes no change, and whoever receives it validates
its assumptions against the product first.

It is not a chatbot, a scraper or a coding agent.

## Workflow

Understand → Discover → Investigate → Evaluate → Verify → Propose → **Human review** → Product Evolution Brief → Re-evaluate (re-run).

| Surface | Purpose |
|---|---|
| **Overview** | Executive assessment, editable product profile (user, observed and inferred statements kept distinct), unknowns, verified findings |
| **Landscape** | Discovered competitors with relevance and corroboration; capability matrix (documented / claimed / partial / conditional / disputed / absent / unknown), provisional and general-purpose candidates labelled |
| **Evidence** | Verification summary, searchable evidence registry, full provider request log with credits |
| **Decisions** | Ranked proposals with rationale, risks, invalidation conditions and score breakdown; review the exact proposal (generated lines labelled with their origin, flagged directives marked) and select it for consideration, defer or reject with notes; stale and historical selections are marked |
| **Briefs** | Product Evolution Briefs for current selections only; Markdown and JSON exports, individually or as a bundle; full research-record export |

## Principles in the product

- **Evidence before assumptions.** Every finding, cell and decision cites evidence IDs that resolve in the registry.
- **Unknown is not absent.** Missing evidence is shown as unknown and leads to INVESTIGATE recommendations, never to claims of a gap.
- **Honest provenance.** Each record is labelled: vendor claims, repository documentation, search listings, provider-attributed citations
  and independently retrieved passages.
- **Quality over quantity.** A bounded set of competitors (3 by default) and at most 8 recommendations.
- **Human authority, honestly scoped.** Selecting a proposal means it is worth considering, not that its generated statements are true. In
  this release Parallax authorizes no implementation; it never runs agents or edits code.
- **Estimates are labelled.** Scores are ordinal and expected value is an estimate. Retrieval timestamps are not publication dates.

## Scope

**MVP (implemented):** onboarding for existing products and ideas, product profile, autonomous discovery, live Olostep research, evidence
registry, competitive matrix, critical evaluation, bounded verification, prioritized proposals, human review, Product Evolution Briefs (MD/JSON),
research transparency, persistent run history.

**Deferred:** comparative re-evaluation between runs, importing QA or implementation reports, agent-specific export variants, scheduled
monitoring, collaboration, authentication, deployment.
