/** Text utilities for evidence integrity: sanitization, quote grounding and lexical support. */

const INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+|any\s+)?(previous|prior|above|earlier)\s+(instructions|prompts|messages|directions)/gi,
  /disregard\s+(all\s+|any\s+)?(previous|prior|above)\s+\w+/gi,
  /\byou\s+are\s+now\b[^.\n]*/gi,
  /\b(system|developer)\s+prompt\b[^.\n]*/gi,
  /\bnew\s+instructions?\s*:[^\n]*/gi,
  /\b(run|execute)\s+(the\s+following|this)\s+(command|script|code)\b[^\n]*/gi,
  /\b(curl|wget|iwr|invoke-webrequest)\b[^\n]*\|\s*(sh|bash|iex|powershell)\b[^\n]*/gi,
  /\brm\s+-rf\b[^\n]*/gi,
];

/** Strip control characters, HTML tags and markdown structure that could alter rendering. */
export function cleanText(input: string, max = 700): string {
  // eslint-disable-next-line no-control-regex
  let s = input.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F​-‏‪-‮⁦-⁩]/g, "");
  s = s.replace(/<[^>]{0,500}>/g, " ");
  s = s.replace(/!\[[^\]]*\]\([^)]*\)/g, " "); // images
  s = s.replace(/\[([^\]]{0,300})\]\([^)]*\)/g, "$1"); // links -> text
  s = s.replace(/\s+/g, " ").trim();
  if (s.length > max) {
    const cut = s.slice(0, max - 1);
    const space = cut.lastIndexOf(" ");
    s = `${(space > max * 0.7 ? cut.slice(0, space) : cut).trimEnd()}…`;
  }
  return s;
}

/** Neutralize instruction-like text from untrusted sources. Returns cleaned text and whether anything was flagged. */
export function neutralizeInstructions(input: string): { text: string; flagged: boolean } {
  let flagged = false;
  let text = input;
  for (const p of INJECTION_PATTERNS) {
    text = text.replace(p, () => {
      flagged = true;
      return "[instruction-like text removed]";
    });
  }
  return { text, flagged };
}

/** Clean + neutralize, for any third-party text that will be stored or re-emitted. */
export function safeExcerpt(input: string, max = 700): string {
  return neutralizeInstructions(cleanText(input, max)).text;
}

/** Escape text for inclusion inside Markdown exports without enabling links, HTML or code fences. */
export function mdEscape(input: string): string {
  return input
    .replace(/\\/g, "\\\\")
    .replace(/`/g, "ˋ")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/([*_[\]#|])/g, "\\$1")
    .replace(/\r?\n/g, " ");
}

export function normalizeForMatch(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[*_`#>|[\]()~]/g, " ")
    .replace(/[^\p{L}\p{N}'"%$.,:;!?/+-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const STOPWORDS = new Set(
  "a an and are as at be been but by can could do does for from has have how in into is it its may more most must no not of on or our over should so such than that the their them then there these they this those through to under up use used uses using via was we were what when where which while who will with within without would you your product products tool tools users user feature features support supports provides offers allow allows".split(" "),
);

export function contentTokens(s: string): string[] {
  return normalizeForMatch(s)
    .split(" ")
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ""))
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

export type QuoteGrounding = "verbatim" | "near_verbatim" | "ungrounded" | "too_short";

/** Is `quote` actually present in `document`? Exact (normalized) or >= 85% of distinctive tokens within a local window. */
export function groundQuote(quote: string, document: string): QuoteGrounding {
  const q = normalizeForMatch(quote);
  if (q.length < 12) return "too_short";
  const d = normalizeForMatch(document);
  if (d.includes(q)) return "verbatim";
  const qTokens = contentTokens(quote);
  if (qTokens.length < 3) return "ungrounded";
  const dTokens = d.split(" ");
  const window = Math.max(qTokens.length * 3, 30);
  const needed = Math.ceil(qTokens.length * 0.85);
  const positions = new Map<string, number[]>();
  dTokens.forEach((t, i) => {
    const k = t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
    const arr = positions.get(k);
    if (arr) arr.push(i);
    else positions.set(k, [i]);
  });
  const anchors = positions.get(qTokens[0] ?? "") ?? positions.get(qTokens[1] ?? "") ?? [];
  for (const start of anchors.slice(0, 200)) {
    const lo = Math.max(0, start - 5);
    const hi = Math.min(dTokens.length, start + window);
    const slice = new Set(dTokens.slice(lo, hi).map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "")));
    const hits = qTokens.filter((t) => slice.has(t)).length;
    if (hits >= needed) return "near_verbatim";
  }
  return "ungrounded";
}

/** Fraction of a statement's distinctive terms that appear in the supporting text. A lexical association signal, not proof. */
export function termSupport(statement: string, supporting: string): number {
  const s = [...new Set(contentTokens(statement))];
  if (!s.length) return 0;
  const sup = new Set(contentTokens(supporting));
  // simple stemming tolerance: match on 5-char prefixes for longer words
  const supPrefixes = new Set([...sup].filter((t) => t.length >= 6).map((t) => t.slice(0, 5)));
  const hits = s.filter((t) => sup.has(t) || (t.length >= 6 && supPrefixes.has(t.slice(0, 5)))).length;
  return hits / s.length;
}

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Approximate registrable domain (last two labels; three for common 2nd-level ccTLDs). */
export function siteKey(url: string): string | null {
  const h = hostOf(url);
  if (!h) return null;
  const parts = h.split(".");
  // Hosting platforms: the subdomain identifies the site.
  if (/\.(github\.io|vercel\.app|netlify\.app|pages\.dev|herokuapp\.com)$/.test(h)) return parts.slice(-3).join(".");
  if (parts.length >= 3 && /^(co|com|org|net|ac|gov)$/.test(parts[parts.length - 2] ?? "") && (parts[parts.length - 1] ?? "").length === 2) {
    return parts.slice(-3).join(".");
  }
  return parts.slice(-2).join(".");
}

/** For github.com URLs, the canonical owner/repo key; otherwise the site key. */
export function entityKey(url: string): string | null {
  const h = hostOf(url);
  if (h === "github.com") {
    try {
      const [owner, repo] = new URL(url).pathname.split("/").filter(Boolean);
      if (owner && repo) return `github.com/${owner.toLowerCase()}/${repo.toLowerCase().replace(/\.git$/, "")}`;
    } catch {
      /* fallthrough */
    }
  }
  return siteKey(url);
}

export function normalizeName(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|software|app|the|hq|io)\b/g, "")
    .replace(/[^a-z0-9]+/g, "");
}

/** Convert a github repo URL to its raw README URL (HEAD). */
export function githubReadmeUrl(repoUrl: string): string | null {
  try {
    const u = new URL(repoUrl);
    if (u.hostname.toLowerCase() !== "github.com") return null;
    const [owner, repo] = u.pathname.split("/").filter(Boolean);
    if (!owner || !repo) return null;
    return `https://raw.githubusercontent.com/${owner}/${repo.replace(/\.git$/, "")}/HEAD/README.md`;
  } catch {
    return null;
  }
}

/** Extract the first few meaningful prose paragraphs from page markdown. */
export function leadParagraphs(markdown: string, maxChars = 900): string {
  const out: string[] = [];
  let total = 0;
  for (const raw of markdown.split(/\n{2,}/)) {
    const line = raw.trim();
    if (!line || /^(#|!\[|\||```|<|[-*]\s*\[|\[!\[)/.test(line)) continue;
    const text = cleanText(line, 600);
    if (text.length < 40 || (text.match(/https?:\/\//g)?.length ?? 0) > 2) continue;
    out.push(text);
    total += text.length;
    if (total >= maxChars) break;
  }
  return cleanText(out.join(" "), maxChars);
}
