/** Source attribution helpers (OMEGA-03). Everything here is derived from URLs and known entities; nothing is invented. */
import type { SourceRole } from "../../shared/schemas.js";
import type { ScrapeResult } from "../olostep/client.js";
import type { PageText } from "./semantics.js";
import { entityKey, hostOf, siteKey } from "./text.js";

/** Retrieved page kept in memory for the run (never persisted whole). */
export interface PageRecord {
  url: string;
  markdown: string;
  text: PageText;
  retrievedAt: string;
  responseId: string | null;
  providerReportedUrl: string | null;
}

export function pageRecord(url: string, page: ScrapeResult, text: PageText, retrievedAt = new Date().toISOString()): PageRecord {
  const reported = page.url && page.url !== url ? page.url : null;
  return { url, markdown: page.markdown, text, retrievedAt, responseId: page.id || null, providerReportedUrl: reported };
}

/** Publisher derived from the URL: the repository owner for GitHub, otherwise the registrable site. */
export function publisherOf(url: string | null): string | null {
  if (!url) return null;
  const h = hostOf(url);
  if (!h) return null;
  if (isMarketplace(url)) return identityKey(url);
  if (h === "github.com" || h === "raw.githubusercontent.com") {
    try {
      const owner = new URL(url).pathname.split("/").filter(Boolean)[0];
      return owner ? `github.com/${owner.toLowerCase()}` : "github.com";
    } catch {
      return "github.com";
    }
  }
  return siteKey(url);
}

/** Genuine review / community venues. Only these may carry the public-opinion label. */
const REVIEW_HOSTS = [
  "reddit.com", "g2.com", "capterra.com", "trustpilot.com", "producthunt.com", "news.ycombinator.com", "stackoverflow.com",
  "stackexchange.com", "quora.com", "getapp.com", "softwareadvice.com", "alternativeto.net", "trustradius.com", "community.", "forum.",
];
export function isReviewSource(url: string | null): boolean {
  const h = url ? hostOf(url) : null;
  if (!h) return false;
  if (h === "github.com" && /\/issues\/|\/discussions\//.test(url ?? "")) return true;
  return REVIEW_HOSTS.some((r) => (r.endsWith(".") ? h.startsWith(r) : h === r || h.endsWith(`.${r}`)));
}

const MARKETPLACES = ["workspace.google.com", "chromewebstore.google.com", "chrome.google.com", "apps.apple.com", "play.google.com", "marketplace.atlassian.com", "appsource.microsoft.com", "apps.microsoft.com"];
export function isMarketplace(url: string | null): boolean {
  const h = url ? hostOf(url) : null;
  return !!h && MARKETPLACES.some((m) => h === m || h.endsWith(`.${m}`));
}

/** Pages where a vendor discusses other products: comparisons, alternatives, roundups, guides. */
export function isComparisonPage(url: string | null): boolean {
  if (!url) return false;
  try {
    return /\/(blog|compare|comparison|vs|versus|alternatives?|competitors?|reviews?|best|guides?|articles?)\b|-vs-|alternative/i.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

/** Identity key that also distinguishes marketplace listings (by app path) and GitHub repositories. */
export function identityKey(url: string): string | null {
  if (isMarketplace(url)) {
    try {
      const u = new URL(url);
      return `${u.hostname}${u.pathname.replace(/\/+$/, "").toLowerCase()}`;
    } catch {
      return null;
    }
  }
  return entityKey(url);
}

/**
 * Role of a source relative to the entity it is attached to.
 * `subjectUrl` is the subject's own URL (if known); `knownEntityUrls` are all other entities' URLs.
 */
export function roleFor(url: string | null, subjectUrl: string | null, knownEntityUrls: string[]): SourceRole {
  if (!url) return "user_input";
  if (isReviewSource(url)) return "user_review";
  if (isMarketplace(url)) return "marketplace_listing";
  const pub = publisherOf(url);
  const own = subjectUrl ? publisherOf(subjectUrl) : null;
  const ownRepo = subjectUrl && hostOf(subjectUrl) === "github.com";
  if (own && pub === own) {
    if (isComparisonPage(url)) return "vendor_about_other";
    return ownRepo || hostOf(url) === "raw.githubusercontent.com" ? "self_documentation" : "vendor_marketing";
  }
  if (knownEntityUrls.some((u) => publisherOf(u) === pub)) return "vendor_about_other";
  return "independent_coverage";
}

/** Classification implied by a role (never stronger than the source warrants). */
export function classificationForRole(role: SourceRole): "observed" | "vendor_claim" | "public_opinion" | "inference" | "user_provided" {
  switch (role) {
    case "self_documentation":
      return "observed";
    case "vendor_marketing":
    case "vendor_about_other":
    case "marketplace_listing":
      return "vendor_claim";
    case "user_review":
      return "public_opinion";
    case "user_input":
      return "user_provided";
    case "independent_coverage":
      return "observed";
    default:
      return "inference";
  }
}

/** Common limitation text per role. */
export function roleLimitation(role: SourceRole): string {
  return {
    self_documentation: "Self-published repository documentation: describes intended behavior; Parallax did not run or audit the code.",
    vendor_marketing: "The vendor's own marketing page: a self-description, not independent confirmation.",
    vendor_about_other: "A vendor page that discusses other products; not independent and not evidence about the vendor's own capabilities.",
    marketplace_listing: "A marketplace listing written by the publisher; not independent.",
    independent_coverage: "A third-party page not published by any identified competitor; independence is inferred from the domain only.",
    user_review: "A public review or community source; reflects individual opinions.",
    search_listing: "Search listing title/snippet only; the full page was not inspected.",
    provider_synthesis: "AI-synthesized by Olostep Answers; not a retrieved excerpt.",
    provider_citation: "Cited by Olostep Answers; Parallax has not retrieved this page.",
    user_input: "Supplied by the user; not independently verified.",
  }[role];
}

/** Bounded, typed, redacted diagnostic for logs, progress and HTTP responses (OMEGA-08). */
// eslint-disable-next-line no-control-regex -- stripping control characters from diagnostics is the intent
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;

export function redactDiagnostic(message: string, max = 200): string {
  return message
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/\b(sk|key|token|secret)[-_][A-Za-z0-9]{8,}\b/gi, "[redacted]")
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "[email]")
    .replace(/(https?:\/\/[^\s?#"']+)\?[^\s"']*/g, "$1?[query removed]")
    .replace(CONTROL_CHARS, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

const ERROR_BODY = /\b(404|403|401|500|502|503)\b|not found|page (?:does not|doesn't) exist|access denied|forbidden|just a moment|enable javascript|verify you are (?:a )?human|captcha|too many requests|internal server error|bad gateway/i;

/** One retrieval acceptance rule for every stage: no evidence is ever promoted from a failed or error-page retrieval. */
export function retrievalProblem(page: Pick<ScrapeResult, "markdown" | "statusCode">): string | null {
  if (page.statusCode !== null && page.statusCode >= 400) return `target returned HTTP ${page.statusCode}`;
  const text = page.markdown.trim();
  if (!text) return "no readable text";
  if (text.length < 600 && ERROR_BODY.test(text)) return "page looks like an error or bot-check page";
  return null;
}
