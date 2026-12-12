import type { CellStatus, ClaimClass, Dimension, MatrixCell, SourceType } from "../../shared/schemas.js";
import { CREDIT_COST, type ScrapeResult } from "../olostep/client.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
import { cleanText, githubReadmeUrl, groundQuote, hostOf } from "./text.js";

export function extractionSchema(dimensions: Dimension[]): Record<string, unknown> {
  const capability = (d: Dimension) => ({
    type: "object",
    description: `Capability "${d.name}": ${d.description}. Judge ONLY from this page's text.`,
    properties: {
      status: { type: "string", enum: ["supported", "partial", "not_supported", "not_mentioned"], description: "not_supported only if the page explicitly says so; otherwise not_mentioned." },
      evidence_quote: { type: "string", description: "Exact sentence copied verbatim from the page that justifies the status. Empty if not_mentioned." },
    },
    required: ["status", "evidence_quote"],
  });
  return {
    type: "object",
    properties: {
      product_summary: { type: "string", description: "One-sentence summary of what this product does, from the page." },
      target_audience: { type: "string", description: "Who the page says the product is for. Empty if not stated." },
      pricing_quote: { type: "string", description: "Verbatim pricing statement from the page, or empty." },
      capabilities: {
        type: "object",
        properties: Object.fromEntries(dimensions.map((d) => [d.id.toLowerCase(), capability(d)])),
        required: dimensions.map((d) => d.id.toLowerCase()),
      },
      limitations_quotes: { type: "array", items: { type: "string" }, description: "Verbatim sentences stating limitations, requirements or known issues." },
    },
    required: ["product_summary", "capabilities"],
  };
}

interface Extracted {
  product_summary?: unknown;
  target_audience?: unknown;
  pricing_quote?: unknown;
  capabilities?: Record<string, { status?: unknown; evidence_quote?: unknown }>;
  limitations_quotes?: unknown;
}

export interface CellDraft {
  cell: MatrixCell;
  quoteChecked: boolean;
  quoteGrounded: boolean;
}

/**
 * Map one extracted capability to a matrix cell, enforcing evidence integrity:
 * a status other than "unknown" requires a quote located in the retrieved page text.
 */
export function cellFromExtraction(params: {
  entityId: string;
  dimension: Dimension;
  status: string;
  quote: string;
  page: string;
  sourceType: SourceType;
  addEvidence: (quote: string, grounding: "verbatim" | "near_verbatim", classification: ClaimClass) => string;
}): CellDraft {
  const { entityId, dimension, status, quote, page, sourceType } = params;
  const base = { entityId, dimensionId: dimension.id };
  if (status === "not_mentioned" || !["supported", "partial", "not_supported"].includes(status)) {
    return { cell: { ...base, status: "unknown", evidenceIds: [], note: "Not mentioned in the retrieved page. Missing evidence is not proof of absence." }, quoteChecked: false, quoteGrounded: false };
  }
  const grounding = quote ? groundQuote(quote, page) : "too_short";
  if (grounding !== "verbatim" && grounding !== "near_verbatim") {
    return {
      cell: { ...base, status: "unknown", evidenceIds: [], note: `Extractor reported "${status}" but its quote could not be located in the retrieved page; downgraded to unknown.` },
      quoteChecked: true,
      quoteGrounded: false,
    };
  }
  const selfDocumenting = sourceType === "repository";
  const classification: ClaimClass = status === "not_supported" ? "observed" : selfDocumenting ? "observed" : "vendor_claim";
  const id = params.addEvidence(quote, grounding, classification);
  let cellStatus: CellStatus;
  if (status === "not_supported") cellStatus = "absent";
  else if (status === "partial") cellStatus = "partial";
  else cellStatus = selfDocumenting ? "confirmed" : "claimed";
  const note =
    cellStatus === "absent" ? "Page explicitly states this is not supported."
    : cellStatus === "claimed" ? "Stated on the vendor's own marketing page; not independently tested."
    : cellStatus === "confirmed" ? "Documented in the project's public repository documentation; not independently tested."
    : "Page describes limited or partial support.";
  return { cell: { ...base, status: cellStatus, evidenceIds: [id], note }, quoteChecked: true, quoteGrounded: true };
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
          const raw = data.capabilities?.[d.id.toLowerCase()] ?? {};
          const draft = cellFromExtraction({
            entityId: t.entityId,
            dimension: d,
            status: typeof raw.status === "string" ? raw.status : "not_mentioned",
            quote: typeof raw.evidence_quote === "string" ? raw.evidence_quote : "",
            page: page.markdown,
            sourceType: t.sourceType,
            addEvidence: (quote, grounding, classification) =>
              registry.add({
                url: t.url, title, sourceType: t.sourceType, provider: "olostep.llm_extract", retrievedAt: now,
                passage: quote, subject: t.name, subjectKind: t.subjectKind, retrievalStatus: "retrieved", grounding, classification,
                limitations: [limitation, `Relevant to: ${d.name}.`, grounding === "near_verbatim" ? "Quote matched approximately (≥85% of terms)." : "Quote located verbatim in page text."],
              }),
          });
          if (draft.quoteChecked) stats.quotesChecked++;
          if (draft.quoteGrounded) stats.quotesGrounded++;
          cells.push(draft.cell);
          if (competitor && draft.cell.evidenceIds[0] && !competitor.evidenceIds.includes(draft.cell.evidenceIds[0])) competitor.evidenceIds.push(draft.cell.evidenceIds[0]);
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
