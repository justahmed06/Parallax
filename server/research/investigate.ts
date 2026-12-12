import type { CellStatus, ClaimClass, Dimension, MatrixCell, SourceType } from "../../shared/schemas.js";
import { CREDIT_COST, type ScrapeResult } from "../olostep/client.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
import { cleanText, githubReadmeUrl, groundQuote, hostOf } from "./text.js";

/** Descriptive property key: the extractor relies on key names, so opaque keys like "d1" yield "not_mentioned". */
export function capabilityKey(d: Dimension): string {
  const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 48);
  return `${d.id.toLowerCase()}_${slug || "capability"}`;
}

/**
 * Extraction schema. The extractor is asked only to LOCATE verbatim sentences per capability (flat string arrays,
 * which Olostep's llm_extract fills reliably). Parallax then decides cell status deterministically from grounded quotes.
 */
export function extractionSchema(dimensions: Dimension[]): Record<string, unknown> {
  const props: Record<string, unknown> = {
    product_summary: { type: "string", description: "One-sentence summary of what this product does, from the page." },
    target_audience: { type: "string", description: "Who the page says the product is for. Empty if not stated." },
    limitations_quotes: { type: "array", items: { type: "string" }, description: "Verbatim sentences stating limitations, requirements or known issues." },
  };
  for (const d of dimensions) {
    const k = capabilityKey(d);
    props[`${k}_supporting_quotes`] = {
      type: "array",
      items: { type: "string" },
      description: `Up to 2 sentences copied verbatim from the page that describe ${d.name} (${d.description}), including equivalent functionality under other names. Empty array if the page does not describe it.`,
    };
    props[`${k}_non_support_quotes`] = {
      type: "array",
      items: { type: "string" },
      description: `Sentences copied verbatim from the page that explicitly say ${d.name} is NOT supported or not available. Usually empty.`,
    };
  }
  return { type: "object", properties: props, required: ["product_summary"] };
}

type Extracted = Record<string, unknown>;

export function quoteList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((q): q is string => typeof q === "string" && q.trim().length > 0).slice(0, 3) : typeof v === "string" && v.trim() ? [v] : [];
}

export interface CellDraft {
  cell: MatrixCell;
  quotesChecked: number;
  quotesGrounded: number;
}

/**
 * Deterministic cell status from extracted quotes. Only quotes located in the retrieved page count:
 * grounded supporting quote → confirmed (repository docs) / claimed (vendor page); grounded explicit non-support → absent;
 * otherwise unknown (missing evidence is never treated as absence).
 */
export function cellFromQuotes(params: {
  entityId: string;
  dimension: Dimension;
  supporting: string[];
  negating: string[];
  page: string;
  sourceType: SourceType;
  addEvidence: (quote: string, grounding: "verbatim" | "near_verbatim", classification: ClaimClass) => string;
}): CellDraft {
  const { entityId, dimension, page, sourceType } = params;
  const base = { entityId, dimensionId: dimension.id };
  let checked = 0;
  let grounded = 0;
  const locate = (quotes: string[]) =>
    quotes
      .map((q) => {
        checked++;
        const g = groundQuote(q, page);
        if (g === "verbatim" || g === "near_verbatim") {
          grounded++;
          return { q, g };
        }
        return null;
      })
      .filter((x): x is { q: string; g: "verbatim" | "near_verbatim" } => !!x);
  const support = locate(params.supporting);
  const negate = locate(params.negating);
  const selfDocumenting = sourceType === "repository";
  const rejected = checked - grounded;

  if (support.length) {
    const ids = support.slice(0, 2).map((s) => params.addEvidence(s.q, s.g, selfDocumenting ? "observed" : "vendor_claim"));
    const status: CellStatus = selfDocumenting ? "confirmed" : "claimed";
    const note = (selfDocumenting ? "Documented in the project's public repository documentation; not independently tested." : "Stated on the vendor's own page; not independently tested.")
      + (negate.length ? " The page also contains a statement limiting this capability." : "");
    return { cell: { ...base, status: negate.length ? "partial" : status, evidenceIds: ids, note: negate.length ? `Page both describes and limits this capability. ${note}` : note }, quotesChecked: checked, quotesGrounded: grounded };
  }
  if (negate.length) {
    const id = params.addEvidence(negate[0]!.q, negate[0]!.g, "observed");
    return { cell: { ...base, status: "absent", evidenceIds: [id], note: "Page explicitly states this is not supported." }, quotesChecked: checked, quotesGrounded: grounded };
  }
  const note = rejected
    ? `Extractor returned ${rejected} quote(s) that could not be located in the retrieved page; treated as unknown.`
    : "Not described in the retrieved page. Missing evidence is not proof of absence.";
  return { cell: { ...base, status: "unknown", evidenceIds: [], note }, quotesChecked: checked, quotesGrounded: grounded };
}

async function extract(ctx: RunContext, url: string, purpose: string): Promise<ScrapeResult> {
  const schema = extractionSchema(ctx.run.dimensions);
  return ctx.gateway.call({
    key: `extract:${url}`,
    endpoint: "POST /v1/scrapes (llm_extract)",
    purpose,
    estimatedCredits: CREDIT_COST.scrapeLlmExtract,
    run: (signal) => ctx.client.scrape({ url, llmExtractSchema: schema, signal }),
    extractCredits: (r) => r.creditsConsumed,
  });
}

export interface InvestigationStats {
  quotesChecked: number;
  quotesGrounded: number;
}

/** Stage C — Investigate: structured, quote-grounded extraction for the product and selected competitors. */
export async function investigate(ctx: RunContext): Promise<InvestigationStats> {
  const { run, registry } = ctx;
  const stats: InvestigationStats = { quotesChecked: 0, quotesGrounded: 0 };
  if (!run.dimensions.length) {
    ctx.warn("Skipping structured investigation: no comparison dimensions are available.");
    return stats;
  }

  type Target = { entityId: string; name: string; url: string; sourceType: SourceType; subjectKind: "product" | "competitor" };
  const targets: Target[] = [];
  const productUrl = (run.input.repoUrl && githubReadmeUrl(run.input.repoUrl)) || run.input.repoUrl || run.input.websiteUrl;
  if (productUrl) {
    targets.push({ entityId: "product", name: run.input.name, url: productUrl, sourceType: hostOf(productUrl)?.includes("github") ? "repository" : "product_site", subjectKind: "product" });
  }
  for (const c of run.competitors.filter((c) => c.investigation === "investigated" && c.url)) {
    const readme = githubReadmeUrl(c.url!);
    targets.push({ entityId: c.id, name: c.name, url: readme ?? c.url!, sourceType: readme ? "repository" : "competitor_site", subjectKind: "competitor" });
  }

  const cells: MatrixCell[] = [];
  await Promise.all(
    targets.map(async (t) => {
      const competitor = run.competitors.find((c) => c.id === t.entityId);
      try {
        ctx.progress("investigate", `Extracting capabilities for ${t.name}…`);
        const page = await extract(ctx, t.url, `Investigate: ${t.name}`);
        const data = (page.json ?? {}) as Extracted;
        if (!page.markdown.trim()) throw new Error("Page returned no readable text");
        ctx.pages.set(t.url, page.markdown);
        const now = new Date().toISOString();
        const title = page.title ?? `${t.name}`;
        const limitation = t.sourceType === "repository" ? "Self-published repository documentation." : "Vendor's own website (marketing claims).";

        // summary (grounded only if found in page)
        const summary = typeof data.product_summary === "string" ? cleanText(data.product_summary, 300) : "";
        if (competitor && summary) competitor.note = `Self-description (AI-extracted, paraphrase): ${summary}`;

        for (const d of run.dimensions) {
          const k = capabilityKey(d);
          const draft = cellFromQuotes({
            entityId: t.entityId,
            dimension: d,
            supporting: quoteList(data[`${k}_supporting_quotes`]),
            negating: quoteList(data[`${k}_non_support_quotes`]),
            page: page.markdown,
            sourceType: t.sourceType,
            addEvidence: (quote, grounding, classification) =>
              registry.add({
                url: t.url, title, sourceType: t.sourceType, provider: "olostep.llm_extract", retrievedAt: now,
                passage: quote, subject: t.name, subjectKind: t.subjectKind, retrievalStatus: "retrieved", grounding, classification,
                limitations: [
                  limitation,
                  `Associated with "${d.name}" by the extractor; Parallax verified the quote exists in the page, not that it fully demonstrates the capability.`,
                  grounding === "near_verbatim" ? "Quote matched approximately (≥85% of terms)." : "Quote located verbatim in page text.",
                ],
              }),
          });
          stats.quotesChecked += draft.quotesChecked;
          stats.quotesGrounded += draft.quotesGrounded;
          cells.push(draft.cell);
          for (const id of draft.cell.evidenceIds) if (competitor && !competitor.evidenceIds.includes(id)) competitor.evidenceIds.push(id);
        }

        // Limitations stated on page (grounded only)
        const lims = Array.isArray(data.limitations_quotes) ? data.limitations_quotes.filter((q): q is string => typeof q === "string").slice(0, 3) : [];
        for (const q of lims) {
          stats.quotesChecked++;
          const g = groundQuote(q, page.markdown);
          if (g !== "verbatim" && g !== "near_verbatim") continue;
          stats.quotesGrounded++;
          registry.add({
            url: t.url, title, sourceType: t.sourceType, provider: "olostep.llm_extract", retrievedAt: now, passage: q, subject: t.name,
            subjectKind: t.subjectKind, retrievalStatus: "retrieved", grounding: g, classification: "observed",
            limitations: [limitation, "Stated limitation or requirement."],
          });
        }

        // Product profile: observed capabilities
        if (t.entityId === "product" && run.profile) {
          for (const cell of cells.filter((c) => c.entityId === "product" && (c.status === "confirmed" || c.status === "claimed" || c.status === "partial"))) {
            const dim = run.dimensions.find((d) => d.id === cell.dimensionId);
            if (dim && !run.profile.capabilities.some((c) => c.name === dim.name && c.origin === "observed")) {
              run.profile.capabilities.push({ name: dim.name, status: run.input.stage === "idea" ? "proposed" : "implemented", origin: "observed", evidenceIds: cell.evidenceIds });
            }
          }
          if (typeof data.target_audience === "string" && data.target_audience.trim()) {
            const g = groundQuote(data.target_audience, page.markdown);
            run.profile.audience.push({ text: cleanText(data.target_audience, 300), origin: g === "verbatim" || g === "near_verbatim" ? "observed" : "inferred", evidenceIds: [] });
          }
        }
      } catch (err) {
        if (err instanceof CancelledError) throw err;
        if (competitor) {
          competitor.investigation = "failed";
          competitor.note = `Investigation ${err instanceof BudgetExceededError ? "skipped (budget)" : "failed"}: ${(err as Error).message.slice(0, 160)}`;
        }
        ctx.warn(`Could not investigate ${t.name}: ${(err as Error).message}`);
        for (const d of run.dimensions) cells.push({ entityId: t.entityId, dimensionId: d.id, status: "unknown", evidenceIds: [], note: "Source could not be retrieved." });
      }
    }),
  );

  // Product cells when no product URL exists: rely on user statements.
  if (!productUrl) {
    for (const d of run.dimensions) {
      cells.push({ entityId: "product", dimensionId: d.id, status: "unknown", evidenceIds: [], note: "No public product source to inspect." });
    }
  }
  run.matrix = cells;
  ctx.progress("investigate", `Investigated ${targets.length} source(s); ${stats.quotesGrounded}/${stats.quotesChecked} extracted quotes located in page text.`);
  return stats;
}
