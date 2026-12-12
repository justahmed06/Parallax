import type { ProductInput, ProductProfile, Statement } from "../../shared/schemas.js";
import { CREDIT_COST, type ScrapeResult } from "../olostep/client.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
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
      grounding: "user_supplied", classification: "user_provided", limitations: ["Supplied by the user; not independently verified."],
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
        if (!page.markdown.trim() || (page.statusCode && page.statusCode >= 400)) {
          profile.sourcesInspected.push({ url: t.url, status: "failed", note: `Empty or error page (status ${page.statusCode ?? "unknown"})` });
          ctx.warn(`The ${t.label} returned no usable content.`);
          return;
        }
        ctx.pages.set(t.url, page.markdown);
        const lead = leadParagraphs(page.markdown);
        profile.sourcesInspected.push({ url: t.url, status: "retrieved", note: `${t.label}; ${page.markdown.length.toLocaleString()} characters of page text` });
        if (lead) {
          const id = ctx.registry.add({
            url: t.url, title: page.title ?? `${input.name} — ${t.label}`, sourceType: t.kind, provider: "olostep.scrape",
            retrievedAt: new Date().toISOString(), passage: lead, subject: input.name, subjectKind: "product",
            retrievalStatus: "retrieved", grounding: "verbatim", classification: t.kind === "repository" ? "observed" : "vendor_claim",
            limitations: [t.kind === "repository" ? "Self-published documentation; describes intended behavior, not audited code." : "Product's own marketing page."],
          });
          profile.purpose.push({ text: cleanText(lead, 500), origin: "observed", evidenceIds: [id] });
        }
      } catch (err) {
        if (err instanceof CancelledError) throw err;
        profile.sourcesInspected.push({ url: t.url, status: err instanceof BudgetExceededError ? "skipped" : "failed", note: (err as Error).message.slice(0, 200) });
        ctx.warn(`Could not retrieve the ${t.label}: ${(err as Error).message}`);
      }
    }),
  );
  ctx.progress("understand", `Product profile established from ${profile.sourcesInspected.filter((s) => s.status === "retrieved").length} retrieved source(s).`);
}
