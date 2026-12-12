/**
 * Minimal, typed Olostep REST client.
 * Contracts verified against https://docs.olostep.com (api-reference: scrapes, searches, answers, credits-info).
 * - POST /v1/scrapes   { url_to_scrape, formats, llm_extract? }   -> result.markdown_content / result.json_content (string)
 * - POST /v1/searches  { query, limit }                           -> result.links[] { url, title, description }
 * - POST /v1/answers   { task, json_format }                      -> result.json_content (string), result.sources[]
 * - GET  /user/credits/info                                       -> { credits }
 * All four are synchronous. Auth: `Authorization: Bearer <key>`.
 */

export const OLOSTEP_BASE_URL = "https://api.olostep.com";

/**
 * Estimated per-call credits used for reservation, from the provider's published feature docs (checked 2026-12-12):
 * scrape 1, llm_extract 10 per scrape, search 15, answers 20. The extraction estimate adds the base scrape credit to stay
 * conservative. These are estimates: reconciliation uses the provider-reported charge where one is returned (Answers reports none).
 */
export const CREDIT_COST = {
  scrape: 1,
  scrapeLlmExtract: 11,
  search: 15,
  answer: 20,
} as const;

/** Hard ceiling on bytes read from any provider response (OMEGA-09). */
export const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class OlostepError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly retryable: boolean,
    /** Provider-requested wait from a Retry-After header, when present. */
    readonly retryAfterMs: number | null = null,
  ) {
    super(message);
    this.name = "OlostepError";
  }
}

/** HTTP statuses worth one retry: rate limiting and transient upstream failures only. */
export function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 502 || status === 503 || status === 504 || status === 408;
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | null {
  if (!value) return null;
  const secs = Number(value);
  if (Number.isFinite(secs) && secs >= 0) return Math.round(secs * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.max(0, at - now) : null;
}

// eslint-disable-next-line no-control-regex -- stripping control characters from diagnostics is the intent
const CONTROL_CHARS = /[\u0000-\u001f\u007f]/g;
const redact = (m: string) =>
  m.replace(/Bearer\s+\S+/gi, "Bearer [redacted]").replace(CONTROL_CHARS, " ").replace(/\s+/g, " ").trim().slice(0, 200);

/** Read a response body with a real byte ceiling, aborting the stream as soon as it is exceeded. */
export async function readBounded(res: Response, maxBytes = MAX_RESPONSE_BYTES): Promise<string> {
  const declared = Number(res.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    await res.body?.cancel().catch(() => undefined);
    throw new OlostepError("Olostep response exceeded the size limit", res.status, "oversized", false);
  }
  if (!res.body) return "";
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new OlostepError("Olostep response exceeded the size limit", res.status, "oversized", false);
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

export interface ScrapeResult {
  /** Provider response id; empty when the provider omitted it (never invented). */
  id: string;
  url: string;
  markdown: string;
  json: unknown;
  title: string | null;
  statusCode: number | null;
  creditsConsumed: number | null;
}

export interface SearchLink {
  url: string;
  title: string;
  description: string;
}

export interface SearchResult {
  id: string;
  links: SearchLink[];
  creditsConsumed: number | null;
}

export interface AnswerResult {
  id: string;
  json: unknown;
  text: string | null;
  sources: string[];
  creditsConsumed: number | null;
}

const MAX_MARKDOWN = 200_000;

function str(v: unknown): string {
  return typeof v === "string" ? v : "";
}
function num(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) ? v : null;
}
function obj(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function parseJsonContent(v: unknown): unknown {
  if (typeof v !== "string") return v ?? null;
  const s = v.trim();
  if (!s) return null;
  try {
    return JSON.parse(s);
  } catch {
    // Some responses wrap JSON in a code fence.
    const m = s.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (m?.[1]) {
      try {
        return JSON.parse(m[1]);
      } catch {
        return null;
      }
    }
    return null;
  }
}

export interface OlostepClientOptions {
  apiKey: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
  baseUrl?: string;
}

export class OlostepClient {
  private readonly apiKey: string;
  private readonly fetchImpl: FetchLike;
  private readonly timeoutMs: number;
  private readonly baseUrl: string;

  constructor(opts: OlostepClientOptions) {
    if (!opts.apiKey) throw new OlostepError("OLOSTEP_API_KEY is not configured", 0, "missing_key", false);
    this.apiKey = opts.apiKey;
    this.fetchImpl = opts.fetchImpl ?? ((i, init) => fetch(i, init));
    this.timeoutMs = opts.timeoutMs ?? 60_000;
    this.baseUrl = opts.baseUrl ?? OLOSTEP_BASE_URL;
  }

  private async request(method: "GET" | "POST", path: string, body: unknown, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const timeout = AbortSignal.timeout(this.timeoutMs);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: method === "POST" ? JSON.stringify(body) : undefined,
        signal: combined,
        redirect: "error",
      });
    } catch (err) {
      if (signal?.aborted) throw new OlostepError("Request cancelled", 0, "cancelled", false);
      if (timeout.aborted) throw new OlostepError(`Olostep request timed out after ${this.timeoutMs} ms`, 0, "timeout", true);
      throw new OlostepError(`Network error contacting Olostep: ${redact((err as Error).message)}`, 0, "network", true);
    }

    let text: string;
    try {
      text = await readBounded(res);
    } catch (err) {
      if (err instanceof OlostepError) throw err;
      if (signal?.aborted) throw new OlostepError("Request cancelled", 0, "cancelled", false);
      throw new OlostepError("Olostep response could not be read", 0, timeout.aborted ? "timeout" : "network", !signal?.aborted);
    }
    let data: Record<string, unknown> = {};
    try {
      data = obj(text ? JSON.parse(text) : {});
    } catch {
      if (res.ok) throw new OlostepError("Olostep returned a non-JSON response", res.status, "invalid_json", false);
    }

    if (!res.ok) {
      const errObj = obj(data.error);
      const code = (str(errObj.code) || str(errObj.type) || str(data.code) || `http_${res.status}`).replace(/[^\w.-]/g, "").slice(0, 60);
      const message = redact(str(errObj.message) || str(data.message) || `Olostep request failed (HTTP ${res.status})`);
      const retryAfter = parseRetryAfter(res.headers.get("retry-after"));
      // A timeout the provider marks safe to retry is retryable; other 5xx (e.g. 500, 501) are not retried blindly.
      const retryable = isRetryableStatus(res.status) || code === "scrape_poll_timeout";
      let friendly = `Olostep error ${res.status} (${code}): ${message}`;
      if (res.status === 401 || res.status === 402) friendly = `Olostep rejected the API key or the account has no remaining credits (${message})`;
      if (res.status === 429) friendly = "Olostep rate limit reached";
      throw new OlostepError(friendly, res.status, code, retryable, retryAfter);
    }
    return data;
  }

  /** Endpoint envelope check: a 2xx without the documented `result` object is a contract violation, not data. */
  private envelope(data: Record<string, unknown>, endpoint: string): Record<string, unknown> {
    const result = data.result;
    if (!result || typeof result !== "object" || Array.isArray(result)) {
      throw new OlostepError(`Olostep ${endpoint} response did not match the documented envelope (missing result object)`, 200, "invalid_envelope", false);
    }
    return result as Record<string, unknown>;
  }

  async scrape(params: { url: string; llmExtractSchema?: Record<string, unknown>; signal?: AbortSignal }): Promise<ScrapeResult> {
    const body: Record<string, unknown> = {
      url_to_scrape: params.url,
      formats: params.llmExtractSchema ? ["markdown", "json"] : ["markdown"],
      remove_css_selectors: "default",
    };
    if (params.llmExtractSchema) body.llm_extract = { schema: params.llmExtractSchema };
    const data = await this.request("POST", "/v1/scrapes", body, params.signal);
    const result = this.envelope(data, "scrape");
    const meta = obj(result.page_metadata);
    if (typeof result.markdown_content !== "string" && result.markdown_content !== null && result.markdown_content !== undefined) {
      throw new OlostepError("Olostep scrape response had a non-text markdown_content", 200, "invalid_envelope", false);
    }
    return {
      id: str(data.id),
      url: str(data.url_to_scrape) || str(data.url) || params.url,
      markdown: str(result.markdown_content).slice(0, MAX_MARKDOWN),
      json: parseJsonContent(result.json_content),
      title: str(meta.title) || null,
      statusCode: num(meta.status_code),
      creditsConsumed: num(data.credits_consumed),
    };
  }

  async search(params: { query: string; limit?: number; signal?: AbortSignal }): Promise<SearchResult> {
    const data = await this.request("POST", "/v1/searches", { query: params.query, limit: params.limit ?? 10 }, params.signal);
    const result = this.envelope(data, "search");
    if (!Array.isArray(result.links)) throw new OlostepError("Olostep search response had no links array", 200, "invalid_envelope", false);
    const rawLinks = result.links as unknown[];
    const links: SearchLink[] = rawLinks
      .map((l) => obj(l))
      .map((l) => ({ url: str(l.url), title: str(l.title).slice(0, 300), description: str(l.description).slice(0, 600) }))
      .filter((l) => l.url);
    return { id: str(data.id), links, creditsConsumed: num(data.credits_consumed) ?? num(result.credits_consumed) };
  }

  async answer(params: { task: string; jsonFormat: Record<string, unknown>; signal?: AbortSignal }): Promise<AnswerResult> {
    const data = await this.request("POST", "/v1/answers", { task: params.task, json_format: params.jsonFormat }, params.signal);
    const result = this.envelope(data, "answers");
    const sources = (Array.isArray(result.sources) ? result.sources : []).filter((s): s is string => typeof s === "string").slice(0, 50);
    return {
      id: str(data.id),
      json: parseJsonContent(result.json_content),
      text: null,
      sources,
      creditsConsumed: num(data.credits_consumed),
    };
  }

  async credits(signal?: AbortSignal): Promise<{ credits: number | null; allowUsage: boolean | null }> {
    const data = await this.request("GET", "/user/credits/info", undefined, signal);
    return { credits: num(data.credits), allowUsage: typeof data.allow_usage === "boolean" ? data.allow_usage : null };
  }
}
