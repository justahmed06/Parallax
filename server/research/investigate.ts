import type { ClaimClass, Dimension, Evidence, MatrixCell, SourceType } from "../../shared/schemas.js";
import { CREDIT_COST, type ScrapeResult } from "../olostep/client.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
import { classificationForRole, ownerKey, pageRecord, publisherOf, redactDiagnostic, retrievalProblem, roleFor, roleLimitation } from "./provenance.js";
import { classifyRelation, locateQuote, pageText, partialBasis, statusFromVerdicts, SUPPORTING, type Located, type PageText, type Verdict } from "./semantics.js";
import { cleanText, githubReadmeUrl, hostOf } from "./text.js";

/** Descriptive property key: the extractor relies on key names, so opaque keys like "d1" yield "not_mentioned". */
export function capabilityKey(d: Dimension): string {
  const slug = d.name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 48);
  return `${d.id.toLowerCase()}_${slug || "capability"}`;
}

/**
 * Extraction schema. The extractor is asked only to LOCATE verbatim sentences per capability (flat string arrays,
 * which Olostep's llm_extract fills reliably). Parallax then decides cell status deterministically: it locates each quote in the
 * page itself and judges relevance, polarity, scope and conditions independently of the field the extractor used.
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

export type Relation = NonNullable<Evidence["relation"]>;
const NEGATIVE = new Set<Verdict>(["negates", "denies_component"]);
const COUNTED = new Set<Verdict>([...SUPPORTING, ...NEGATIVE]);

/**
 * Deterministic cell status from extracted quotes (OMEGA-01).
 * 1. Each quote must be located in the retrieved page; the located SOURCE passage is what gets stored.
 * 2. Each located passage is classified for entity, relevance, polarity, scope and conditions — the extractor's field choice is a
 *    hint for which question to ask, never evidence of the answer.
 * 3. Both sides of a mixed cell are kept ("disputed"). Unrelated or polarity-unclear passages are not counted and are reported.
 * Missing evidence is never treated as absence.
 */
export function cellFromQuotes(params: {
  entityId: string;
  dimension: Dimension;
  supporting: string[];
  negating: string[];
  page: string | PageText;
  sourceType: SourceType;
  subjectName?: string;
  otherEntityNames?: string[];
  addEvidence: (loc: Located, relation: Relation, classification: ClaimClass) => string;
}): CellDraft {
  const { entityId, dimension, sourceType } = params;
  const page = typeof params.page === "string" ? pageText(params.page) : params.page;
  const selfDocumenting = sourceType === "repository";
  const counted: { id: string; verdict: Verdict }[] = [];
  const rejected: string[] = [];
  let checked = 0;
  let grounded = 0;
  const handle = (quotes: string[], claimedPolarity: "support" | "negate") => {
    for (const q of quotes) {
      checked++;
      const loc = locateQuote(q, page);
      if (!loc) {
        rejected.push(`Not located in the retrieved page: “${cleanText(q, 120)}”`);
        continue;
      }
      grounded++;
      const rel = classifyRelation({ passage: loc.passage, dimension, subjectName: params.subjectName ?? "", otherEntityNames: params.otherEntityNames ?? [], claimedPolarity });
      const relation: Relation = { dimensionId: dimension.id, verdict: rel.verdict, reasons: rel.reasons, statement: rel.statement };
      if (COUNTED.has(rel.verdict)) {
        if (counted.filter((c) => NEGATIVE.has(c.verdict) === NEGATIVE.has(rel.verdict)).length >= 2) continue;
        counted.push({ id: params.addEvidence(loc, relation, selfDocumenting ? "documented" : "vendor_claim"), verdict: rel.verdict });
      } else if (rel.verdict === "polarity_unclear" || rel.verdict === "recommendation") {
        // Preserve inconvenient passages: stored and listed, but not counted.
        const id = params.addEvidence(loc, relation, selfDocumenting ? "documented" : "vendor_claim");
        rejected.push(`${id}: ${rel.reasons[0]}`);
      } else {
        rejected.push(`“${cleanText(loc.passage, 100)}” — ${rel.reasons[0]}`);
      }
    }
  };
  handle(params.supporting, "support");
  handle(params.negating, "negate");

  const status = statusFromVerdicts(counted.map((c) => c.verdict), selfDocumenting);
  const basisOfPartial = status === "partial" ? partialBasis(counted.map((c) => c.verdict)) : null;
  const supportingEvidenceIds = counted.filter((c) => !NEGATIVE.has(c.verdict)).map((c) => c.id);
  const limitingEvidenceIds = counted.filter((c) => NEGATIVE.has(c.verdict) || c.verdict === "limited" || c.verdict === "conditional").map((c) => c.id);
  const deniesPart = counted.some((c) => c.verdict === "denies_component");
  const basis = selfDocumenting
    ? "Documented in the project's own repository documentation; Parallax did not run the software."
    : "Stated by the vendor; not independently tested.";
  const note = {
    confirmed: basis,
    claimed: basis,
    partial: basisOfPartial === "incomplete_evidence"
      ? `Evidence covers only part of this capability, or only as usage instructions; a full, dedicated capability is not established. ${basis}`
      : `Supported with a stated limit or exception. ${basis}`,
    conditional: `Support depends on a plan, release stage or prerequisite. ${basis}`,
    disputed: "The same page contains passages that both describe and deny this capability. Both are kept; read them before relying on either.",
    absent: "The page explicitly states this is not supported.",
    unknown: deniesPart
      ? "The page denies part of this capability and establishes none of the rest. The denial is kept as negative evidence; missing evidence is not proof of absence."
      : rejected.length
      ? `No passage could be counted as evidence (${rejected.length} rejected). Missing evidence is not proof of absence.`
      : "Not described in the retrieved page. Missing evidence is not proof of absence.",
  }[status];
  return {
    cell: {
      entityId, dimensionId: dimension.id, status, note,
      evidenceIds: [...new Set(counted.map((c) => c.id))],
      supportingEvidenceIds, limitingEvidenceIds,
      ...(rejected.length ? { rejected: rejected.slice(0, 6) } : {}),
      ...(status === "partial" ? { partialBasis: basisOfPartial } : {}),
    },
    quotesChecked: checked,
    quotesGrounded: grounded,
  };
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

/** Stage C — Investigate: one page per entity, structured quote location, deterministic semantic validation. */
export async function investigate(ctx: RunContext): Promise<InvestigationStats> {
  const { run, registry } = ctx;
  const stats: InvestigationStats = { quotesChecked: 0, quotesGrounded: 0 };
  if (!run.dimensions.length) {
    ctx.warn("Skipping structured investigation: no comparison dimensions are available.");
    return stats;
  }

  type Target = { entityId: string; name: string; url: string; entityUrl: string | null; sourceType: SourceType; subjectKind: "product" | "competitor" };
  const targets: Target[] = [];
  const productUrl = (run.input.repoUrl && githubReadmeUrl(run.input.repoUrl)) || run.input.repoUrl || run.input.websiteUrl;
  if (productUrl) {
    targets.push({ entityId: "product", name: run.input.name, url: productUrl, entityUrl: run.input.repoUrl ?? run.input.websiteUrl ?? null,
      sourceType: hostOf(productUrl)?.includes("github") ? "repository" : "product_site", subjectKind: "product" });
  }
  for (const c of run.competitors.filter((c) => c.investigation === "investigated" && c.url)) {
    const readme = githubReadmeUrl(c.url!);
    targets.push({ entityId: c.id, name: c.name, url: readme ?? c.url!, entityUrl: c.url, sourceType: readme ? "repository" : "competitor_site", subjectKind: "competitor" });
  }
  const allNames = [run.input.name, ...run.competitors.map((c) => c.name)];
  const allUrls = [run.input.websiteUrl, run.input.repoUrl, ...run.competitors.map((c) => c.url)].filter((u): u is string => !!u);

  const cells: MatrixCell[] = [];
  await Promise.all(
    targets.map(async (t) => {
      const competitor = run.competitors.find((c) => c.id === t.entityId);
      try {
        ctx.progress("investigate", `Extracting capabilities for ${t.name}…`);
        const page = await extract(ctx, t.url, `Investigate: ${t.name}`);
        const problem = retrievalProblem(page);
        if (problem) throw new Error(`Retrieval unusable: ${problem}`);
        const text = pageText(page.markdown);
        const record = pageRecord(t.url, page, text);
        ctx.pages.set(t.url, record);
        if (competitor) competitor.pagesInvestigated = 1;
        const data = (page.json ?? {}) as Extracted;
        const title = page.title ?? `${t.name}`;
        const subjectUrls = t.entityId === "product" ? [run.input.websiteUrl, run.input.repoUrl, t.url].filter((u): u is string => !!u) : [t.entityUrl ?? t.url];
        const ownOwners = new Set(subjectUrls.map(ownerKey).filter(Boolean));
        const otherUrls = allUrls.filter((u) => !ownOwners.has(ownerKey(u)));
        const role = roleFor(t.url, t.entityUrl ?? t.url, otherUrls, subjectUrls);
        const otherNames = allNames.filter((n) => n !== t.name);
        const provenance = {
          sourceRole: role, publisher: publisherOf(t.url), requestedUrl: t.url, providerReportedUrl: record.providerReportedUrl,
          providerResponseId: record.responseId, contentHash: text.hash, contentLength: text.text.length, publishedAt: null, lastUpdatedAt: null,
        };

        const summary = typeof data.product_summary === "string" ? cleanText(data.product_summary, 300) : "";
        if (competitor && summary) competitor.note = `Self-description (AI-extracted paraphrase, not a quote): ${summary}`;

        for (const d of run.dimensions) {
          const k = capabilityKey(d);
          const draft = cellFromQuotes({
            entityId: t.entityId, dimension: d, page: text, sourceType: t.sourceType, subjectName: t.name, otherEntityNames: otherNames,
            supporting: quoteList(data[`${k}_supporting_quotes`]),
            negating: quoteList(data[`${k}_non_support_quotes`]),
            addEvidence: (loc, relation, classification) =>
              registry.add({
                url: t.url, title, sourceType: t.sourceType, provider: "olostep.llm_extract", retrievedAt: record.retrievedAt,
                passage: loc.passage, subject: t.name, subjectKind: t.subjectKind, retrievalStatus: "retrieved",
                grounding: loc.match === "approximate" ? "near_verbatim" : "verbatim",
                classification: role === "vendor_about_other" ? "vendor_claim" : classification,
                limitations: [
                  roleLimitation(role),
                  `Located by Parallax in the retrieved page (${loc.match === "exact" ? "exact text" : loc.match === "normalized" ? "same words, formatting normalized" : "approximate match; the stored passage is the page's own text"}).`,
                  `Relation to "${d.name}": ${relation.verdict.replace(/_/g, " ")}. ${relation.reasons[0] ?? ""}`,
                ],
                ...provenance,
                quoteMatch: loc.match, quoteLocation: { start: loc.start, end: loc.end }, context: loc.context, extractorText: loc.extractorText,
                relation,
              }),
          });
          stats.quotesChecked += draft.quotesChecked;
          stats.quotesGrounded += draft.quotesGrounded;
          cells.push(draft.cell);
          for (const id of draft.cell.evidenceIds) if (competitor && !competitor.evidenceIds.includes(id)) competitor.evidenceIds.push(id);
        }

        for (const q of quoteList(data.limitations_quotes)) {
          stats.quotesChecked++;
          const loc = locateQuote(q, text);
          if (!loc) continue;
          stats.quotesGrounded++;
          registry.add({
            url: t.url, title, sourceType: t.sourceType, provider: "olostep.llm_extract", retrievedAt: record.retrievedAt, passage: loc.passage, subject: t.name,
            subjectKind: t.subjectKind, retrievalStatus: "retrieved", grounding: loc.match === "approximate" ? "near_verbatim" : "verbatim",
            classification: classificationForRole(role) === "documented" ? "documented" : "vendor_claim",
            limitations: [roleLimitation(role), "Stated limitation or requirement, as written by the publisher."],
            ...provenance, quoteMatch: loc.match, quoteLocation: { start: loc.start, end: loc.end }, context: loc.context, extractorText: loc.extractorText, relation: null,
          });
        }

        if (t.entityId === "product" && run.profile) {
          // Documentation is not observed execution: capabilities are "documented", never "implemented".
          for (const cell of cells.filter((c) => c.entityId === "product" && (c.status === "confirmed" || c.status === "claimed"))) {
            const dim = run.dimensions.find((d) => d.id === cell.dimensionId);
            if (dim && !run.profile.capabilities.some((c) => c.name === dim.name && c.origin === "observed")) {
              run.profile.capabilities.push({ name: dim.name, status: run.input.stage === "idea" ? "proposed" : "documented", origin: "observed", evidenceIds: cell.supportingEvidenceIds ?? cell.evidenceIds });
            }
          }
          if (typeof data.target_audience === "string" && data.target_audience.trim()) {
            const loc = locateQuote(data.target_audience, text);
            run.profile.audience.push({ text: cleanText(loc?.passage ?? data.target_audience, 300), origin: loc ? "observed" : "inferred", evidenceIds: [] });
          }
        }
      } catch (err) {
        if (err instanceof CancelledError) throw err;
        const msg = redactDiagnostic((err as Error).message);
        if (competitor) {
          competitor.investigation = "failed";
          competitor.note = `Investigation ${err instanceof BudgetExceededError ? "skipped (budget)" : "failed"}: ${msg}`;
        }
        ctx.warn(`Could not investigate ${t.name}: ${msg}`);
        for (const d of run.dimensions) cells.push({ entityId: t.entityId, dimensionId: d.id, status: "unknown", evidenceIds: [], note: "Source could not be retrieved." });
      }
    }),
  );

  if (!productUrl) {
    for (const d of run.dimensions) cells.push({ entityId: "product", dimensionId: d.id, status: "unknown", evidenceIds: [], note: "No public product source to inspect." });
  }
  run.matrix = cells;
  ctx.progress("investigate", `Investigated ${targets.length} page(s), one per entity; ${stats.quotesGrounded}/${stats.quotesChecked} extracted quotes located in page text.`);
  return stats;
}
