/**
 * Evidence semantics (OMEGA-01): locate the real source passage for an extracted quote, then decide — conservatively and
 * independently of which extractor field returned it — whether that passage supports, limits, conditions or negates a capability.
 *
 * These are deterministic lexical rules. They can reject or downgrade evidence; they can never manufacture support. Where a
 * relation cannot be established, the passage is not counted and the reason is recorded.
 */
import { createHash } from "node:crypto";
import type { CellStatus, Dimension, Evidence } from "../../shared/schemas.js";
import { cleanText, contentTokens, normalizeForMatch } from "./text.js";

export const SNAPSHOT_VERSION = "parallax.snapshot/v1";

export interface PageText {
  /** Cleaned page text (Markdown structure removed). Offsets and the hash refer to this string. */
  text: string;
  hash: string;
  segments: { start: number; end: number; text: string; norm: string; tokens: Set<string> }[];
}

/** Light stemmer for matching: plural/verb suffixes only. */
export function stem(t: string): string {
  if (t.length > 5 && t.endsWith("ies")) return `${t.slice(0, -3)}y`;
  if (t.length > 5 && /(ing|ed)$/.test(t)) return t.replace(/(ing|ed)$/, "");
  if (t.length > 4 && t.endsWith("es") && /(ss|x|ch|sh)es$/.test(t)) return t.slice(0, -2);
  if (t.length > 3 && t.endsWith("s") && !t.endsWith("ss")) return t.slice(0, -1);
  return t;
}
const stems = (s: string) => new Set(contentTokens(s).map(stem));

export function pageText(markdown: string): PageText {
  const segments: PageText["segments"] = [];
  let text = "";
  for (const line of markdown.split(/\r?\n/)) {
    const stripped = line.replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>|\|)\s*/, "").replace(/\|/g, " ");
    for (const raw of stripped.split(/(?<=[.!?])\s+/)) {
      const t = cleanText(raw, 2_000);
      if (t.length < 3) continue;
      if (text) text += " ";
      const start = text.length;
      text += t;
      const norm = normalizeForMatch(t);
      segments.push({ start, end: text.length, text: t, norm, tokens: new Set(contentTokens(t).map(stem)) });
    }
  }
  return { text, hash: `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`, segments };
}

const NEGATION = /\b(not|no|never|none|without|cannot|unsupported|unavailable|lacks?|lacking)\b|n't\b/i;
/** The capability existed but is gone or going: removed, discontinued, formerly offered. Not current support. */
const RETIRED = /\b(?:(?:was|were|has been|have been|had been|is being|are being|got)\s+(?:\w+\s+){0,2}?(?:removed|retired|discontinued|sunset(?:ted)?|dropped|phased out|deprecated)|discontinued|sunsetted|phased out|end[- ]of[- ](?:life|support)|no longer|formerly|previously (?:supported|available|offered|included)|used to (?:support|offer|provide|include|allow))\b/i;
/** Deprecated or legacy: may still work, but cannot be read as current, supported capability in either direction. */
const DEPRECATED = /\b(deprecated|deprecating|legacy (?:feature|option|mode|plan|version))\b/i;
const NUMBER = /\d[\d,.]*/g;

export interface Located {
  match: "exact" | "normalized" | "approximate";
  passage: string;
  start: number;
  end: number;
  context: string;
  extractorText: string | null;
}

/** Find the bounded source passage (1–3 consecutive segments) for a quote. Near matches must keep polarity and numbers. */
export function locateQuote(quote: string, page: PageText): Located | null {
  const q = normalizeForMatch(quote);
  if (q.length < 12) return null;
  const segs = page.segments;
  const build = (i: number, w: number, match: Located["match"]): Located => {
    const first = segs[i]!;
    const last = segs[i + w - 1]!;
    const passage = page.text.slice(first.start, last.end);
    const before = segs[i - 1]?.text ?? "";
    const after = segs[i + w]?.text ?? "";
    return {
      match,
      passage: cleanText(passage, 700),
      start: first.start,
      end: last.end,
      context: cleanText([before, passage, after].filter(Boolean).join(" "), 1_400),
      extractorText: match === "exact" ? null : cleanText(quote, 700),
    };
  };
  for (let w = 1; w <= 3; w++) {
    for (let i = 0; i + w <= segs.length; i++) {
      const norm = segs.slice(i, i + w).map((s) => s.norm).join(" ");
      if (norm.includes(q)) {
        const raw = page.text.slice(segs[i]!.start, segs[i + w - 1]!.end);
        return build(i, w, raw.includes(quote.trim()) ? "exact" : "normalized");
      }
    }
  }
  const qTokens = [...new Set(contentTokens(quote).map(stem))];
  if (qTokens.length < 3) return null;
  const qNumbers = quote.match(NUMBER) ?? [];
  const qNeg = NEGATION.test(quote);
  const qRetired = RETIRED.test(quote) || DEPRECATED.test(quote);
  let best: { i: number; w: number; hit: number } | null = null;
  for (let w = 1; w <= 3; w++) {
    for (let i = 0; i + w <= segs.length; i++) {
      const tokens = new Set<string>();
      for (const s of segs.slice(i, i + w)) for (const t of s.tokens) tokens.add(t);
      const hit = qTokens.filter((t) => tokens.has(t)).length / qTokens.length;
      if (hit >= 0.85 && (!best || hit > best.hit + 1e-9)) best = { i, w, hit };
    }
  }
  if (!best) return null;
  const window = page.text.slice(segs[best.i]!.start, segs[best.i + best.w - 1]!.end);
  // A changed negative or a changed number is a different statement, not an approximate quote.
  if (NEGATION.test(window) !== qNeg) return null;
  if ((RETIRED.test(window) || DEPRECATED.test(window)) !== qRetired) return null;
  const wNumbers = new Set(window.match(NUMBER) ?? []);
  if (qNumbers.some((n) => !wNumbers.has(n))) return null;
  return build(best.i, best.w, "approximate");
}

export type Verdict = NonNullable<Evidence["relation"]>["verdict"];

const CONDITIONAL = /\b(beta|coming soon|planned|on the roadmap|roadmap|on request|enterprise plan|paid plans?|premium|pro plan|upgrade|add-?on|requires? (?:a |an )?(?:paid|subscription|plan|license|account)|available (?:on|in|with) (?:the )?\w+ plans?|if you|when you (?:enable|upgrade|purchase))\b/i;
const LIMIT = /\b(up to|maximum|max\.?|limit(?:ed)? to|at most|no more than|only|except|excluding|per (?:day|month|batch|hour|minute))\b|\d+\s*(?:\/|per)\s*(?:day|month|batch|hour|minute)/i;
const QUANTITATIVE = /\b(capacit\w*|limits?|volume|throughput|scal\w*|speed|quota|how many|batch size|performance)\b/i;

export function coverage(terms: Set<string>, passage: Set<string>): number {
  if (!terms.size) return 0;
  let hit = 0;
  for (const t of terms) if (passage.has(t)) hit++;
  return hit / terms.size;
}

export interface RelationInput {
  passage: string;
  dimension: Dimension;
  subjectName: string;
  otherEntityNames: string[];
  /** Which extractor array returned the quote. Used only to pick the question asked, never as proof. */
  claimedPolarity: "support" | "negate";
}

export function classifyRelation(i: RelationInput): { verdict: Verdict; reasons: string[] } {
  const reasons: string[] = [];
  const norm = normalizeForMatch(i.passage);
  const mentions = (name: string) => {
    const n = normalizeForMatch(name);
    return n.length >= 4 && norm.includes(n);
  };
  const other = i.otherEntityNames.find((n) => mentions(n) && normalizeForMatch(n) !== normalizeForMatch(i.subjectName));
  if (other && !mentions(i.subjectName)) {
    return { verdict: "other_entity", reasons: [`The passage is about ${other}, not ${i.subjectName}.`] };
  }
  if (other) {
    // Comparison wording ("Compared to A, B provides X", "Unlike A, B …") cannot be attributed mechanically: not counted for either.
    return { verdict: "ambiguous_entity", reasons: [`The passage names both ${i.subjectName} and ${other}; which of them it describes cannot be established mechanically, so it is not counted.`] };
  }
  const p = stems(i.passage);
  const nameCov = coverage(stems(i.dimension.name), p);
  const descCov = coverage(stems(i.dimension.description), p);
  if (nameCov < 0.34 && descCov < 0.25) {
    return { verdict: "unrelated", reasons: [`Shares too few terms with "${i.dimension.name}" (${Math.round(nameCov * 100)}% of its name terms) to count as evidence for it.`] };
  }
  const negated = NEGATION.test(i.passage);
  const retired = RETIRED.test(i.passage);
  const deprecated = DEPRECATED.test(i.passage);
  if (i.claimedPolarity === "negate") {
    if (deprecated && !retired && !negated) {
      return { verdict: "polarity_unclear", reasons: ["Describes the capability as deprecated or legacy: it may still work, so this is neither support nor absence; not counted."] };
    }
    return negated || retired
      ? { verdict: "negates", reasons: [retired && !negated ? "Passage states this capability was removed, discontinued or is no longer offered." : "Passage contains an explicit negative statement about this capability."] }
      : { verdict: "polarity_unclear", reasons: ["Returned as a non-support statement, but the passage contains no explicit negative; not counted."] };
  }
  if (retired || deprecated) {
    return { verdict: "polarity_unclear", reasons: ["Returned as supporting, but the passage describes the capability as deprecated, removed, discontinued or formerly offered; not counted as current support."] };
  }
  if (negated) {
    return { verdict: "polarity_unclear", reasons: ["Returned as supporting, but the passage contains a negative; polarity cannot be established mechanically, so it is not counted."] };
  }
  if (QUANTITATIVE.test(`${i.dimension.name} ${i.dimension.description}`) && !/\d/.test(i.passage)) {
    return { verdict: "unrelated", reasons: [`"${i.dimension.name}" is quantitative, but the passage states no quantity or limit.`] };
  }
  if (CONDITIONAL.test(i.passage)) {
    reasons.push("Support is conditional (plan, release stage or prerequisite).");
    return { verdict: "conditional", reasons };
  }
  if (LIMIT.test(i.passage)) {
    reasons.push("The passage states a limit or exception on this capability.");
    return { verdict: "limited", reasons };
  }
  return { verdict: "supports", reasons: [`Passage is topically related to "${i.dimension.name}" (${Math.round(Math.max(nameCov, descCov) * 100)}% term coverage). Topical relation is not proof of full capability.`] };
}

/** Deterministic cell status from per-passage verdicts. Contradictory passages are preserved as "disputed". */
export function statusFromVerdicts(verdicts: Verdict[], selfDocumenting: boolean): CellStatus {
  const supports = verdicts.filter((v) => v === "supports" || v === "limited" || v === "conditional");
  const negates = verdicts.filter((v) => v === "negates");
  if (supports.length && negates.length) return "disputed";
  if (negates.length) return "absent";
  if (!supports.length) return "unknown";
  if (verdicts.includes("limited")) return "partial";
  if (verdicts.includes("supports")) return selfDocumenting ? "confirmed" : "claimed";
  return "conditional";
}
