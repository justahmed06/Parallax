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
/** Quantities stated in a text, normalized ("1,000" → "1000"; trailing punctuation dropped). */
export const quantitiesOf = (text: string): string[] => [...new Set((text.match(NUMBER) ?? []).map((n) => n.replace(/[,.]+$/, "").replace(/,/g, "")).filter(Boolean))];
/**
 * Conservative quantity relation between a claim and a passage. "conflict": both state quantities and none of the claim's appears in
 * the passage (for example 500 versus 10 rows). Parallax does not reason about units or ranges: it only refuses to treat a passage
 * stating a different number as support.
 */
export function quantityRelation(claim: string, passage: string): "none" | "match" | "conflict" {
  const c = quantitiesOf(claim);
  if (!c.length) return "none";
  const p = new Set(quantitiesOf(passage));
  if (c.every((n) => p.has(n))) return "match";
  return p.size ? "conflict" : "none";
}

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

/* ----------------------------------------------------------------------------------------------- material components */

const SUFFIXES = [
  "izations", "isations", "ization", "isation", "ations", "ating", "ation", "ments", "izing", "ising", "ated", "ates", "ment", "ized", "izes",
  "ised", "ises", "ings", "ions", "ally", "ate", "ize", "ise", "ing", "ers", "ery", "ion", "ive", "ity", "ed", "es", "er", "al", "ly", "s", "y", "e",
];
/** Derivational root for component matching: personalization/personalized → person, attachment/attached → attach. */
export function root(word: string): string {
  let w = word.toLowerCase();
  if (w.length > 4 && /i(?:ed|es)$/.test(w)) w = `${w.slice(0, -3)}y`; // retried/retries → retry
  for (let guard = 0; guard < 4; guard++) {
    const suf = SUFFIXES.find((x) => w.endsWith(x) && w.length - x.length >= 3);
    if (!suf) break;
    w = w.slice(0, -suf.length);
  }
  return /([b-df-hj-np-tv-z])\1$/.test(w) ? w.slice(0, -1) : w;
}

/** Generic software-verb equivalences (roots). Deliberately small: a synonym can only widen matching within a component. */
const EQUIVALENT: string[][] = [
  ["deliv", "send", "sent", "dispatch", "mail"],
  ["test", "trial"],
  ["track", "monitor", "status", "report"],
  ["import", "upload", "load", "ingest"],
  ["recov", "retry", "resum", "resend", "re-send"],
  ["gener", "creat", "produc", "render", "build"],
  ["custom", "edit", "design", "adjust", "personal"],
  ["review", "preview", "check", "inspect"],
  ["map", "match", "assign"],
  ["roster", "recipient", "participant", "attendee"],
  ["attach", "includ"],
  ["visual", "drag", "wysiwyg", "graphic"],
];
const EQUIV = new Map<string, Set<string>>();
for (const group of EQUIVALENT) {
  const roots = new Set(group.map(root));
  for (const r of roots) EQUIV.set(r, roots);
}
const rootsOf = (s: string) => new Set(contentTokens(s.replace(/[-–]/g, " ")).map(root));
const PREFIXES = ["de", "re", "pre", "un", "auto"];
/** Same root, an equivalent root, or the same root behind a common prefix (deduplication ~ duplicate). */
const hasRoot = (passage: Set<string>, r: string) =>
  passage.has(r) ||
  [...(EQUIV.get(r) ?? [])].some((x) => passage.has(x)) ||
  [...passage].some((x) => x.length >= 4 && r.length >= 4 && PREFIXES.some((p) => r === p + x || x === p + r));

/** Named products, platforms, formats and protocols: a component naming one is only met if the passage names it too. */
const KNOWN_SPECIFIC = new Set([
  "gmail", "outlook", "google", "microsoft", "office", "slack", "teams", "jira", "zapier", "excel", "sheets", "csv", "pdf", "png", "svg", "json", "xml",
  "api", "sso", "saml", "scim", "oauth", "smtp", "sms", "whatsapp", "salesforce", "hubspot", "shopify", "stripe", "windows", "macos", "linux", "ios",
  "android", "github", "gitlab", "notion", "dropbox", "drive", "linkedin", "zoom", "canvas", "moodle", "lti", "scorm", "blockchain", "qr",
]);

/** Material components of a capability name: "Email personalization and Gmail delivery" → ["Email personalization", "Gmail delivery"]. */
export function componentsOf(name: string): string[] {
  return name.split(/\s*(?:,|&|\/|\+|\band\b|\bplus\b|\bwith\b|\bincluding\b)\s*/i).map((x) => x.trim()).filter((x) => contentTokens(x).length);
}

export interface ComponentCheck {
  components: { text: string; met: boolean; missing: string[] }[];
  met: number;
}

/**
 * Split a capability name into its material components ("Email personalization and Gmail delivery" → two) and check each against
 * the passage. A component is met only if every named product/format in it appears and its other terms are present (all of them
 * for one- or two-term components, two thirds otherwise). Quantitative terms are met by a stated number.
 */
export function checkComponents(dimensionName: string, passage: string): ComponentCheck {
  const words = dimensionName.split(/\s+/).filter((w) => /\p{L}/u.test(w));
  const titleCase = words.length > 1 && words.filter((w) => /^\p{Lu}/u.test(w)).length / words.length > 0.5;
  const passageRoots = rootsOf(passage);
  const passageWords = new Set(normalizeForMatch(passage).split(/[^\p{L}\p{N}]+/u));
  const hasNumber = /\d/.test(passage);
  const parts = componentsOf(dimensionName);
  const components = parts.map((text) => {
    const raw = text.split(/[\s-]+/).filter(Boolean);
    const specific = raw
      .filter((w, idx) => {
        const bare = w.replace(/[^\p{L}\p{N}]/gu, "");
        const low = bare.toLowerCase();
        if (!bare) return false;
        if (KNOWN_SPECIFIC.has(low) || /^\p{Lu}{2,}$/u.test(bare) || /\d/.test(bare)) return true;
        const initial = idx === 0 && text === parts[0];
        return !titleCase && !initial && /^\p{Lu}/u.test(bare);
      })
      .map((w) => w.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase());
    const general = contentTokens(text.replace(/[-–]/g, " ")).filter((t) => !specific.includes(t));
    const missing: string[] = specific.filter((sp) => !passageWords.has(sp));
    const ok = general.filter((t) => hasRoot(passageRoots, root(t)) || (QUANTITATIVE.test(t) && hasNumber));
    const needed = general.length <= 2 ? general.length : Math.ceil((general.length * 2) / 3);
    if (ok.length < needed) missing.push(...general.filter((t) => !ok.includes(t)));
    return { text, met: missing.length === 0, missing };
  });
  return { components, met: components.filter((c) => c.met).length };
}

/* ----------------------------------------------------------------------------------------------- scoped polarity */

/**
 * Clause segments: a negative cue governs the segment it sits in, not the whole passage ("No account is required. Acme maps data"
 * denies nothing about mapping). Segments break at sentence punctuation and contrastive conjunctions, and at "and" when a new
 * predicate follows ("does not require an account and maps data"). Commas do not break a segment, so "not Gmail, Outlook or SMTP"
 * stays one denial.
 */
const SEGMENT_BREAK = /[.;:!?]+(?:\s+|$)|\s*,?\s+(?:but|while|whereas|however|although|though|yet)\s+|\s+and\s+(?=(?:it|they|you|we|can|also|then|still|is|are)\b|[a-z]+s\b(?!\s*(?:,|and|or|\.|$)))/i;
export function clauseSegments(text: string): string[] {
  return text.split(SEGMENT_BREAK).map((x) => (x ?? "").trim()).filter((x) => contentTokens(x).length > 0);
}
/** Hedged or speculative wording: neither an affirmation nor a denial. */
const HEDGE = /\b(unclear|uncertain|unknown|might|possibly|perhaps|whether|reportedly|rumou?red|seems?|appears? to|not (?:yet )?(?:clear|confirmed|documented|established|verified))\b/i;
/** Verbs and words that say nothing about which capability is meant. */
const GENERIC = new Set([
  // verbs that say nothing about which capability is meant
  "provide", "support", "offer", "include", "have", "has", "allow", "let", "enable", "use", "work", "able", "available", "require", "improve", "make", "get",
  // nouns shared by unrelated capabilities: they can never identify, establish or deny a specific capability on their own
  "feature", "functionality", "capability", "option", "mode", "setting", "management", "workflow", "process", "system", "tool", "app", "application",
  "product", "software", "data", "information", "content", "file", "solution", "platform", "service", "operation", "flow", "experience", "way", "thing",
  // modifiers that qualify a capability without naming one
  "core", "main", "key", "primary", "basic", "existing", "current", "overall", "entire", "whole", "central",
].map(root));

export type Polarity = "affirmative" | "negative" | "mixed" | "unclear" | "none";

const targetRoots = (target: string, ignore: readonly string[], keepGeneric = false) => {
  const skip = new Set(ignore.flatMap((n) => [...rootsOf(n)]));
  return [...rootsOf(target)].filter((r) => !skip.has(r) && (keepGeneric || !GENERIC.has(r)));
};

/**
 * What a passage says about a target (a capability or a claim), segment by segment: segments that mention the target are
 * affirmative, negative (a negative or retired cue in that segment) or hedged. Segments that do not mention it are ignored.
 * `ignore` names (the product, competitors) never count as mentioning the target.
 */
export function polarityToward(passage: string, target: string, ignore: readonly string[] = []): Polarity {
  const roots = targetRoots(target, ignore);
  if (!roots.length) return "none";
  let aff = false, neg = false, hedged = false;
  // A segment speaks about the target only when it carries at least half of the target's distinctive (non-generic) terms.
  const needed = Math.max(1, Math.ceil(roots.length / 2));
  for (const seg of clauseSegments(passage)) {
    const r = rootsOf(seg.replace(/[-–]/g, " "));
    if (roots.filter((x) => hasRoot(r, x)).length < needed) continue;
    if (HEDGE.test(seg)) hedged = true;
    else if (NEGATION.test(seg) || RETIRED.test(seg)) neg = true;
    else aff = true;
  }
  if (aff && neg) return "mixed";
  if (neg) return "negative";
  if (aff) return hedged ? "unclear" : "affirmative";
  return hedged ? "unclear" : "none";
}

/** Share of a claim's distinctive (non-generic) terms that a passage carries. Generic shared words earn nothing. */
export function distinctiveSupport(claim: string, passage: string, ignore: readonly string[] = []): number {
  const roots = targetRoots(claim, ignore);
  if (!roots.length) return 0;
  const r = rootsOf(passage.replace(/[-–]/g, " "));
  return roots.filter((x) => hasRoot(r, x)).length / roots.length;
}

/* ------------------------------------------------------------------------------------- component-level capability evidence */

/** Distinctive roots of a capability or component: generic vocabulary and entity names removed. Empty → not identifiable. */
export const distinctiveRoots = (text: string, ignore: readonly string[] = [], opts: { keepGeneric?: boolean } = {}): string[] => targetRoots(text, ignore, !!opts.keepGeneric);
/** Does any root in `a` equal (or be equivalent to) a root in `b`? */
export const sharesRoot = (a: readonly string[], b: readonly string[]): boolean => b.some((x) => hasRoot(new Set(a), x));

/** Statements about a future or planned capability: not evidence that it exists today. */
const FUTURE = /\b(coming soon|planned|on the roadmap|roadmap|in development|upcoming|not yet available|will (?:soon )?(?:support|offer|add|launch|be available))\b/i;
/**
 * Non-assertive mood: conditionals, hypotheticals, modals, requests and wishes do not state that a capability exists. Broad on
 * purpose — for the existing-capability invariant a false "uncertain" only means abstaining (INVESTIGATE).
 */
const NON_ASSERTIVE = /\b(if|unless|would|could|should|wish(?:es|ed|list)?|hope(?:s|d)? to|someday|eventually|ask(?:s|ed|ing)? for|request(?:s|ed|ing)?|feature requests?|want(?:s|ed)? to|would like|in theory|ideally)\b/i;
export type Stance = "affirm" | "deny" | "uncertain";
/** Stance of one clause segment: hedged, planned, deprecated or non-assertive wording is uncertain; a negative or retired cue denies. */
export function segmentStance(segment: string): Stance {
  if (HEDGE.test(segment) || FUTURE.test(segment) || DEPRECATED.test(segment) || NON_ASSERTIVE.test(segment)) return "uncertain";
  if (NEGATION.test(segment) || RETIRED.test(segment)) return "deny";
  return "affirm";
}

export interface ComponentEvidence { affirmedBy: string[]; deniedBy: string[]; uncertainBy: string[] }
/**
 * Component-level evidence, deliberately strict: a passage speaks about a component only in a clause segment that carries ALL
 * of the component's distinctive roots, so shared generic words or another component's terms never count. A covering segment
 * that also names another entity cannot be attributed and is uncertain.
 */
export function componentEvidence(passages: { id: string; passage: string }[], roots: readonly string[], otherEntityNames: readonly string[]): ComponentEvidence {
  const out: ComponentEvidence = { affirmedBy: [], deniedBy: [], uncertainBy: [] };
  if (!roots.length) return out;
  const others = otherEntityNames.map((n) => normalizeForMatch(n)).filter((n) => n.length >= 3);
  const record = (stance: Stance, id: string) => {
    const list = stance === "affirm" ? out.affirmedBy : stance === "deny" ? out.deniedBy : out.uncertainBy;
    if (!list.includes(id)) list.push(id);
  };
  for (const p of passages) {
    // Sentence by sentence: a question is never an affirmation. Within a sentence, the stance of the component's own clause decides,
    // except that a negative or uncertain fragment with no subject of its own ("Gmail delivery: no.") is unscoped and could govern
    // the component, so it prevents an affirmation. A cue fragment that names its own subject ("it does not upload anything") is
    // scoped to that subject.
    for (const sentence of p.passage.split(/(?<=[.!?])\s+/)) {
      const question = sentence.trim().endsWith("?");
      const frags = sentence.split(SEGMENT_BREAK).map((x) => (x ?? "").trim()).filter(Boolean)
        .map((seg) => ({ seg, covers: roots.every((x) => hasRoot(rootsOf(seg.replace(/[-–]/g, " ")), x)), stance: segmentStance(seg), subject: targetRoots(seg, otherEntityNames).length > 0 }));
      const covering = frags.filter((x) => x.covers);
      if (!covering.length) continue;
      if (covering.some((x) => x.stance === "deny")) record("deny", p.id);
      else if (question || covering.some((x) => x.stance === "uncertain" || others.some((n) => normalizeForMatch(x.seg).includes(n)))) record("uncertain", p.id);
      else if (frags.some((x) => !x.covers && !x.subject && x.stance !== "affirm")) record("uncertain", p.id);
      else record("affirm", p.id);
    }
  }
  return out;
}

/** Verdicts that are never an affirmation, whatever the wording (not counted by the matrix). */
const NON_AFFIRMING = new Set<string>(["polarity_unclear", "recommendation", "unrelated", "other_entity", "ambiguous_entity"]);
const NEGATIVE_VERDICT = new Set<string>(["negates", "denies_component"]);

/**
 * The single interpretation shared by the matrix gate, finding verification and recommendation validation: what one stored
 * evidence item says about a target. Wording about the target decides; when the passage does not mention the target in its own
 * words, the stored matrix verdict (computed for that capability) decides. Passages the matrix refused to count never affirm.
 */
export function evidencePolarity(e: { passage: string; relation?: { verdict: string } | null }, target: string, ignore: readonly string[] = []): Polarity {
  const v = e.relation?.verdict;
  const p = polarityToward(e.passage, target, ignore);
  // An explicit denial of the target is negative evidence even in a passage the matrix declined to count; nothing the matrix
  // declined to count can affirm.
  if (p === "negative") return "negative";
  if (v && NON_AFFIRMING.has(v)) return "unclear";
  if (p !== "none") return p;
  if (v && NEGATIVE_VERDICT.has(v)) return "negative";
  if (v && SUPPORTING.has(v as Verdict)) return "affirmative";
  return "none";
}

/* ----------------------------------------------------------------------------------------------- statement type */

export type StatementType = "description" | "instruction" | "recommendation";
const IMPERATIVE = new Set([
  "upload", "import", "write", "select", "send", "add", "use", "create", "design", "build", "track", "view", "check", "click", "open", "set", "adjust",
  "place", "review", "preview", "connect", "configure", "choose", "enter", "fill", "drag", "drop", "map", "edit", "download", "install", "run", "test",
  "verify", "start", "go", "make", "fix", "generate", "export", "share", "schedule", "filter", "sort", "correct", "find", "normalize", "archive",
  "simulate", "confirm", "pick", "paste", "type", "save", "copy", "launch", "try", "follow", "visit", "sign", "log", "email", "attach", "assign",
]);
/** A second word that turns a leading verb-noun into a subject ("Send simulates…", "Preview button shows…"). */
const SUBJECT_FOLLOWER = /^(simulates|sends|creates|generates|imports|lets|allows|supports|includes|provides|offers|is|are|was|can|will|works|runs|opens|stores|keeps|delivers|uses|shows|produces|requires|button|feature|option|tab|mode|page|menu|dialog|screen|view|panel|step|action|history|log|logs)$/i;
const OBJECT_MARKER = /^(a|an|the|your|each|every|all|any|this|these|those|them|it|yourself|one|our|my|its|their)$/i;
const ADVICE = /\b(we recommend|recommended|we suggest|you should|you'?ll want to|make sure|be sure to|remember to|don'?t forget|it'?s (?:a good idea|best|wise|advisable)|it is (?:a good idea|best|wise|advisable)|best practice|pro tip|consider)\b|\b(?:tip|hint)\s*:/i;
const SUBJECT_ACTS = /\b(it|the (?:app|application|tool|platform|software|service|product|system|editor)|we|our (?:app|tool|platform|software|service|product))\s+(?:\w+ly\s+)?(?:\w+s|can|will|lets|allows)\b/i;

/** Is the passage a description of the product, an instruction to its user, or advice? Lexical and conservative. */
export function statementType(passage: string, subjectName: string): StatementType {
  const first = passage.replace(/^[\s>*_#`\-•\d.)]+/, "").split(/(?<=[.!?])\s/)[0] ?? "";
  const words = first.replace(/[*_`]/g, "").split(/\s+/).filter(Boolean);
  const lead = (words[0] ?? "").toLowerCase().replace(/[^a-z]/g, "");
  const next = (words[1] ?? "").replace(/[^A-Za-z]/g, "");
  // Many of these verbs are also nouns ("Email delivery is built in"), so an imperative needs a determiner or pronoun object.
  const imperative = IMPERATIVE.has(lead) && !SUBJECT_FOLLOWER.test(next) && OBJECT_MARKER.test(next);
  const subj = normalizeForMatch(subjectName);
  const describesSubject = (subj.length >= 4 && normalizeForMatch(passage).includes(subj)) || SUBJECT_ACTS.test(passage);
  if (ADVICE.test(passage) || (imperative && /\b(first|beforehand|before (?:you|sending|launching|going live|the (?:full|real|whole) (?:batch|send|run)))\b/i.test(first))) {
    return "recommendation";
  }
  return imperative && !describesSubject ? "instruction" : "description";
}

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

export function classifyRelation(i: RelationInput): { verdict: Verdict; reasons: string[]; statement: StatementType } {
  const r = classifyRelationInner(i);
  return { ...r, statement: statementType(i.passage, i.subjectName) };
}

function classifyRelationInner(i: RelationInput): { verdict: Verdict; reasons: string[] } {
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
  // Relevance accepts literal overlap, or every component established through recognized synonyms ("recipient list" for roster).
  const parts = checkComponents(i.dimension.name, i.passage);
  if (nameCov < 0.34 && descCov < 0.25 && !(parts.components.length > 0 && parts.met === parts.components.length)) {
    return { verdict: "unrelated", reasons: [`Shares too few terms with "${i.dimension.name}" (${Math.round(nameCov * 100)}% of its name terms) to count as evidence for it.`] };
  }
  const negated = NEGATION.test(i.passage);
  const retired = RETIRED.test(i.passage);
  const deprecated = DEPRECATED.test(i.passage);
  const partial = parts.components.length > 1 && parts.met > 0 && parts.met < parts.components.length;
  const missingText = parts.components.filter((c) => !c.met).map((c) => `"${c.text}"`).join(", ");
  if (i.claimedPolarity === "negate") {
    // A negative governs its own clause segment (shared with verification): only components named in a negative segment are denied.
    const negText = clauseSegments(i.passage).filter((seg) => (NEGATION.test(seg) || RETIRED.test(seg)) && !HEDGE.test(seg)).join(". ");
    if (!negText) {
      return deprecated
        ? { verdict: "polarity_unclear", reasons: ["Describes the capability as deprecated or legacy: it may still work, so this is neither support nor absence; not counted."] }
        : { verdict: "polarity_unclear", reasons: ["Returned as a non-support statement, but the passage contains no explicit negative; not counted."] };
    }
    const denied = parts.components.filter((c) => polarityToward(negText, c.text, [i.subjectName, ...i.otherEntityNames]) !== "none");
    if (!denied.length) {
      return { verdict: "polarity_unclear", reasons: [`The passage's negative statement does not concern "${i.dimension.name}"; not counted as a denial.`] };
    }
    if (denied.length < parts.components.length) {
      // Denying one component says nothing affirmative about the others (P1-02): negative evidence, never support.
      const deniedText = denied.map((c) => `"${c.text}"`).join(", ");
      const rest = parts.components.filter((c) => !denied.includes(c)).map((c) => `"${c.text}"`).join(", ");
      return { verdict: "denies_component", reasons: [`Denies part of "${i.dimension.name}" (${deniedText}). It establishes nothing about ${rest}, so it is kept as negative evidence, not as support or as absence of the whole capability.`] };
    }
    return { verdict: "negates", reasons: [retired && !negated ? "Passage states this capability was removed, discontinued or is no longer offered." : "Passage contains an explicit negative statement about this capability."] };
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
  const statement = statementType(i.passage, i.subjectName);
  if (statement === "recommendation") {
    return { verdict: "recommendation", reasons: ["Advice to the user (for example to test or check something manually); it does not establish that the product has a dedicated feature, so it is not counted."] };
  }
  if (parts.met === 0) {
    return { verdict: "unrelated", reasons: [`Establishes none of the components of "${i.dimension.name}" (missing: ${parts.components.map((c) => c.missing.join(" ")).join("; ")}).`] };
  }
  if (partial) {
    return { verdict: "incomplete", reasons: [`Supports only part of "${i.dimension.name}": ${missingText} is not established by this passage.`] };
  }
  if (statement === "instruction") {
    return { verdict: "instruction", reasons: ["A usage instruction, not a description of the product: it implies a workflow step but does not by itself establish a dedicated feature."] };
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
  const supports = verdicts.filter((v) => SUPPORTING.has(v));
  const negates = verdicts.filter((v) => v === "negates");
  const deniesPart = verdicts.includes("denies_component");
  if (supports.length && negates.length) return "disputed";
  if (negates.length) return "absent";
  if (!supports.length) return "unknown"; // a component denial alone affirms nothing
  if (deniesPart && verdicts.includes("supports")) return "disputed"; // full support contradicted by a component denial
  if (verdicts.includes("limited") || deniesPart) return "partial";
  if (verdicts.includes("supports")) return selfDocumenting ? "confirmed" : "claimed";
  if (verdicts.includes("conditional")) return "conditional";
  return "partial"; // only incomplete or instruction-type passages
}

/** Verdicts that count toward a capability. `incomplete` and `instruction` can only ever produce a partial cell. */
export const SUPPORTING = new Set<Verdict>(["supports", "limited", "conditional", "incomplete", "instruction"]);

/** Why a partial cell is partial: a stated limit (a real capability boundary) or incomplete evidence (an evidence gap). */
export function partialBasis(verdicts: Verdict[]): "limited" | "incomplete_evidence" | null {
  if (verdicts.includes("limited") || verdicts.includes("denies_component")) return "limited";
  if (verdicts.includes("supports") || verdicts.includes("conditional")) return null;
  return verdicts.some((v) => v === "incomplete" || v === "instruction") ? "incomplete_evidence" : null;
}
