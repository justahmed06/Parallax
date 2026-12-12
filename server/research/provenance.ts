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

/* ------------------------------------------------------------------------------------------------ ownership */

/**
 * Hosts where many unrelated parties publish under one domain. Ownership of a page there cannot be linked to (or separated from)
 * any other site, so it never earns an independence-based confidence increase.
 */
const SHARED_HOSTS = [
  "netlify.app", "vercel.app", "pages.dev", "web.app", "firebaseapp.com", "herokuapp.com", "onrender.com", "fly.dev", "glitch.me", "surge.sh",
  "azurewebsites.net", "cloudfront.net", "amazonaws.com", "readthedocs.io", "gitbook.io", "notion.site", "substack.com", "medium.com", "wordpress.com",
  "blogspot.com", "wixsite.com", "webflow.io", "framer.website", "carrd.co", "sites.google.com", "docs.google.com", "dev.to", "hashnode.dev",
  "hashnode.com", "translate.goog", "linkedin.com", "youtube.com", "x.com", "twitter.com", "facebook.com",
];
/** Code hosts whose pages and project sites share an owner namespace: github.com/OWNER and OWNER.github.io are one owner. */
const CODE_HOSTS: { host: string; pages: string }[] = [
  { host: "github.com", pages: "github.io" },
  { host: "gitlab.com", pages: "gitlab.io" },
  { host: "bitbucket.org", pages: "bitbucket.io" },
  { host: "codeberg.org", pages: "codeberg.page" },
];

export interface Ownership {
  /** Stable owner key, e.g. "github:octocat" or "example.com". */
  key: string;
  /** False when the page sits on a shared host or marketplace and its owner cannot be attributed. */
  known: boolean;
}

/** Conservative owner of the page at `url`. GitHub repositories, raw files, gists and Pages sites of one account share one owner. */
export function ownerOf(url: string | null): Ownership | null {
  if (!url) return null;
  const h = hostOf(url);
  if (!h) return null;
  let path: string[];
  try {
    path = new URL(url).pathname.split("/").filter(Boolean);
  } catch {
    return null;
  }
  for (const c of CODE_HOSTS) {
    const ns = c.host.split(".")[0];
    if (h === c.host || h === `raw.${c.host}` || h === `gist.${c.host}` || (c.host === "github.com" && h === "raw.githubusercontent.com")) {
      return path[0] ? { key: `${ns}:${path[0].toLowerCase()}`, known: true } : { key: c.host, known: false };
    }
    if (h.endsWith(`.${c.pages}`)) return { key: `${ns}:${h.slice(0, -(c.pages.length + 1)).split(".").pop()}`, known: true };
  }
  if (isMarketplace(url)) return { key: identityKey(url) ?? h, known: false };
  const shared = SHARED_HOSTS.find((s) => h === s || h.endsWith(`.${s}`));
  if (shared) {
    const sub = h === shared ? (path[0] ?? "") : h.slice(0, -(shared.length + 1));
    return { key: `${shared}/${sub.toLowerCase()}`, known: false };
  }
  const site = siteKey(url);
  return site ? { key: site, known: true } : null;
}

export const ownerKey = (url: string | null): string | null => ownerOf(url)?.key ?? null;

/** Owner key only when ownership is positively identified. Thresholds count these; unknown owners never satisfy them (P1-01). */
export const knownOwnerKey = (url: string | null): string | null => {
  const o = ownerOf(url);
  return o?.known ? o.key : null;
};

/** Owner groups of the product and competitors in a run, from their stated URLs and their own (self-published) evidence. */
export function runOwners(run: { input: { name: string; websiteUrl?: string | null; repoUrl?: string | null }; competitors: { name: string; url: string | null }[]; evidence: { url: string | null; subject: string; sourceRole?: string | null }[] }) {
  const own = (name: string) => run.evidence.filter((e) => e.subject === name && (e.sourceRole === "self_documentation" || e.sourceRole === "vendor_marketing")).map((e) => e.url);
  return entityOwners([
    { name: run.input.name, urls: [run.input.websiteUrl, run.input.repoUrl, ...own(run.input.name)] },
    ...run.competitors.map((c) => ({ name: c.name, urls: [c.url, ...own(c.name)] })),
  ]);
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Owner groups for the entities in a run (the product and each competitor), built from every URL known to belong to them.
 * Two different URLs of the same entity (a repository and its Pages site, a homepage and a docs domain) collapse into one group.
 */
export function entityOwners(entities: { name: string; urls: (string | null | undefined)[] }[]): { keys: Set<string>; names: string[] } {
  const keys = new Set<string>();
  for (const e of entities) for (const u of e.urls) {
    const k = u ? ownerKey(u) : null;
    if (k) keys.add(k);
  }
  return { keys, names: entities.map((e) => compact(e.name)).filter((n) => n.length >= 5) };
}

/**
 * Can this source count as independent of every entity in the comparison? Only when its owner is known, is not one of the
 * entities' owners, and its domain does not carry an entity's name (automationdesk-blog.com is presumed to be Automation Desk's).
 * Unknown ownership never qualifies.
 */
export function isIndependentSource(url: string | null, owners: { keys: Set<string>; names: string[] }): boolean {
  const o = ownerOf(url);
  if (!o || !o.known || owners.keys.has(o.key)) return false;
  const host = compact(url ? (hostOf(url) ?? "") : "");
  return !owners.names.some((n) => host.includes(n));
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
export function roleFor(url: string | null, subjectUrl: string | null, knownEntityUrls: string[], subjectUrls: string[] = []): SourceRole {
  if (!url) return "user_input";
  if (isReviewSource(url)) return "user_review";
  if (isMarketplace(url)) return "marketplace_listing";
  // Ownership, not hostname: the subject's repository and its Pages site are the same publisher.
  const owner = ownerKey(url);
  const ownKeys = new Set([subjectUrl, ...subjectUrls].map((u) => (u ? ownerKey(u) : null)).filter((k): k is string => !!k));
  const h = hostOf(url);
  if (owner && ownKeys.has(owner)) {
    if (isComparisonPage(url)) return "vendor_about_other";
    const codeHost = h === "github.com" || h === "raw.githubusercontent.com" || h === "gitlab.com" || h === "bitbucket.org" || h === "codeberg.org";
    return codeHost ? "self_documentation" : "vendor_marketing";
  }
  if (owner && knownEntityUrls.some((u) => ownerKey(u) === owner)) return "vendor_about_other";
  return "independent_coverage";
}

/** Classification implied by a role (never stronger than the source warrants). */
export function classificationForRole(role: SourceRole): "documented" | "third_party_claim" | "vendor_claim" | "public_opinion" | "inference" | "user_provided" {
  switch (role) {
    case "self_documentation":
      return "documented";
    case "vendor_marketing":
    case "vendor_about_other":
    case "marketplace_listing":
      return "vendor_claim";
    case "user_review":
      return "public_opinion";
    case "user_input":
      return "user_provided";
    case "independent_coverage":
      return "third_party_claim";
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
