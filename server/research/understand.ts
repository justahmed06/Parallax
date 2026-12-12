import { egressOf, type ProductInput, type ProductProfile, type Statement } from "../../shared/schemas.js";
import { CREDIT_COST, type ScrapeResult } from "../olostep/client.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
import { pageRecord, publisherOf, redactDiagnostic, retrievalProblem, roleLimitation } from "./provenance.js";
import { pageText } from "./semantics.js";
import { cleanText, githubReadmeUrl, leadParagraphs } from "./text.js";

const user = (text: string): Statement[] => (text.trim() ? [{ text: cleanText(text, 2_000), origin: "user", evidenceIds: [] }] : []);

/** Build the initial profile purely from user-provided statements (clearly marked as such). */
export function initialProfile(input: ProductInput): ProductProfile {
  return {
    name: input.name,
    stage: input.stage,
    category: null,
    purpose: user(input.description || input.context.slice(0, 1_500)),
    audience: user(input.audience),
    capabilities: input.capabilities.map((name) => ({
      name: cleanText(name, 200),
      status: input.stage === "idea" ? "proposed" : "unverified",
      origin: "user",
      evidenceIds: [],
    })),
    objectives: user(input.objectives),
    philosophy: user(input.philosophy),
    constraints: user(input.constraints),
    strengths: [],
    unknowns: [],
    sourcesInspected: [],
    scopeNote:
      input.stage === "idea"
        ? "Idea-stage product: capabilities are proposals, not implemented features."
        : "Assessment is based on user-provided context and publicly retrievable pages only. No source code was audited.",
  };
}

export async function scrapePage(ctx: RunContext, url: string, purpose: string): Promise<ScrapeResult> {
  return ctx.gateway.call({
    key: `scrape:${url}`,
    endpoint: "POST /v1/scrapes",
    purpose,
    estimatedCredits: CREDIT_COST.scrape,
    run: (signal) => ctx.client.scrape({ url, signal }),
    extractCredits: (r) => r.creditsConsumed,
  });
}

/** Stage A — Understand: retrieve the product's own public website and README. */
export async function understand(ctx: RunContext): Promise<void> {
  const { run } = ctx;
  const input = run.input;
  const profile = run.profile ?? initialProfile(input);
  run.profile = profile;

  if (input.context.trim()) {
    ctx.registry.add({
      url: null, title: "User-provided context", sourceType: "user_input", provider: "user", retrievedAt: null,
      passage: input.context.slice(0, 700), subject: input.name, subjectKind: "product", retrievalStatus: "user_supplied",
      grounding: "user_supplied", classification: "user_provided", sourceRole: "user_input", publisher: null,
      limitations: [roleLimitation("user_input"), egressOf(input).sharePastedContext ? "You allowed this excerpt to be included in the Olostep synthesis request." : "Kept local: excluded from Olostep requests (sharing pasted documentation is off)."],
    });
  }

  const targets: Array<{ url: string; kind: "product_site" | "repository"; label: string }> = [];
  if (input.websiteUrl) targets.push({ url: input.websiteUrl, kind: "product_site", label: "product website" });
  if (input.repoUrl) {
    const readme = githubReadmeUrl(input.repoUrl);
    targets.push({ url: readme ?? input.repoUrl, kind: "repository", label: readme ? "repository README" : "repository page" });
  }
  if (!targets.length) {
    ctx.progress("understand", "No public URLs supplied — profile is based on user-provided information only.", "warn");
    profile.unknowns.push("No public product source was supplied; all capabilities are user-stated.");
    return;
  }

  await Promise.all(
    targets.map(async (t) => {
      try {
        ctx.progress("understand", `Retrieving ${t.label}…`);
        const page = await scrapePage(ctx, t.url, `Understand: ${t.label}`);
        const problem = retrievalProblem(page);
        if (problem) {
          profile.sourcesInspected.push({ url: t.url, status: "failed", note: `Unusable retrieval: ${problem}` });
          ctx.warn(`The ${t.label} returned no usable content (${problem}).`);
          return;
        }
        const text = pageText(page.markdown);
        const record = pageRecord(t.url, page, text);
        if (!ctx.pages.has(t.url)) ctx.pages.set(t.url, record);
        const lead = leadParagraphs(page.markdown);
        profile.sourcesInspected.push({ url: t.url, status: "retrieved", note: `${t.label}; ${page.markdown.length.toLocaleString()} characters of page text` });
        if (lead) {
          const id = ctx.registry.add({
            url: t.url, title: page.title ?? `${input.name} — ${t.label}`, sourceType: t.kind, provider: "olostep.scrape",
            retrievedAt: record.retrievedAt, passage: lead, subject: input.name, subjectKind: "product",
            retrievalStatus: "retrieved", grounding: "verbatim", classification: t.kind === "repository" ? "documented" : "vendor_claim",
            sourceRole: t.kind === "repository" ? "self_documentation" : "vendor_marketing", publisher: publisherOf(t.url), requestedUrl: t.url,
            providerReportedUrl: record.providerReportedUrl, providerResponseId: record.responseId, contentHash: text.hash, contentLength: text.text.length,
            quoteMatch: "normalized", quoteLocation: null, context: null, extractorText: null, publishedAt: null, lastUpdatedAt: null, relation: null,
            limitations: [roleLimitation(t.kind === "repository" ? "self_documentation" : "vendor_marketing"), "Opening paragraphs of the page joined together with formatting removed; not a single continuous quotation."],
          });
          profile.purpose.push({ text: cleanText(lead, 500), origin: "observed", evidenceIds: [id] });
        }
      } catch (err) {
        if (err instanceof CancelledError) throw err;
        const msg = redactDiagnostic((err as Error).message);
        profile.sourcesInspected.push({ url: t.url, status: err instanceof BudgetExceededError ? "skipped" : "failed", note: msg });
        ctx.warn(`Could not retrieve the ${t.label}: ${msg}`);
      }
    }),
  );
  ctx.progress("understand", `Product profile established from ${profile.sourcesInspected.filter((s) => s.status === "retrieved").length} retrieved source(s).`);
}
