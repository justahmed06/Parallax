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

/** Published per-call credit costs (docs, 2026). Used for reservation; actual usage recorded when returned. */
export const CREDIT_COST = {
  scrape: 1,
  scrapeLlmExtract: 11, // 10 for llm_extract + 1 scrape, reserved conservatively
  search: 15,
  answer: 20,
} as const;

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

export class OlostepError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: string,
    readonly retryable: boolean,
  ) {
    super(message);
    this.name = "OlostepError";
  }
}

export interface ScrapeResult {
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
      throw new OlostepError(`Network error contacting Olostep: ${(err as Error).message}`, 0, "network", true);
    }

    const text = await res.text();
    if (text.length > 12_000_000) throw new OlostepError("Olostep response exceeded size limit", res.status, "oversized", false);
    let data: Record<string, unknown> = {};
    try {
      data = obj(text ? JSON.parse(text) : {});
    } catch {
      if (res.ok) throw new OlostepError("Olostep returned a non-JSON response", res.status, "invalid_json", false);
    }

    if (!res.ok) {
      const errObj = obj(data.error);
      const code = str(errObj.code) || str(errObj.type) || `http_${res.status}`;
      const message = str(errObj.message) || str(data.message) || `Olostep request failed (HTTP ${res.status})`;
      const retryable = res.status === 429 || res.status >= 500;
      let friendly = message;
      if (res.status === 401 || res.status === 402) friendly = `Olostep rejected the API key or the account has no remaining credits (${message})`;
      if (res.status === 429) friendly = "Olostep rate limit reached";
      throw new OlostepError(friendly, res.status, code, retryable);
    }
    return data;
  }

  async scrape(params: { url: string; llmExtractSchema?: Record<string, unknown>; signal?: AbortSignal }): Promise<ScrapeResult> {
    const body: Record<string, unknown> = {
      url_to_scrape: params.url,
      formats: params.llmExtractSchema ? ["markdown", "json"] : ["markdown"],
      remove_css_selectors: "default",
    };
    if (params.llmExtractSchema) body.llm_extract = { schema: params.llmExtractSchema };
    const data = await this.request("POST", "/v1/scrapes", body, params.signal);
    const result = obj(data.result);
    const meta = obj(result.page_metadata);
    return {
      id: str(data.id),
      url: str(data.url_to_scrape) || params.url,
      markdown: str(result.markdown_content).slice(0, MAX_MARKDOWN),
      json: parseJsonContent(result.json_content),
      title: str(meta.title) || null,
      statusCode: num(meta.status_code),
      creditsConsumed: num(data.credits_consumed),
    };
  }

  async search(params: { query: string; limit?: number; signal?: AbortSignal }): Promise<SearchResult> {
    const data = await this.request("POST", "/v1/searches", { query: params.query, limit: params.limit ?? 10 }, params.signal);
    const result = obj(data.result);
    const rawLinks = Array.isArray(result.links) ? result.links : [];
    const links: SearchLink[] = rawLinks
      .map((l) => obj(l))
      .map((l) => ({ url: str(l.url), title: str(l.title).slice(0, 300), description: str(l.description).slice(0, 600) }))
      .filter((l) => l.url);
    return { id: str(data.id), links, creditsConsumed: num(data.credits_consumed) ?? num(result.credits_consumed) };
  }

  async answer(params: { task: string; jsonFormat: Record<string, unknown>; signal?: AbortSignal }): Promise<AnswerResult> {
    const data = await this.request("POST", "/v1/answers", { task: params.task, json_format: params.jsonFormat }, params.signal);
    const result = obj(data.result);
    const sources = (Array.isArray(result.sources) ? result.sources : []).filter((s): s is string => typeof s === "string").slice(0, 50);
    return {
      id: str(data.id),
      json: parseJsonContent(result.json_content),
      text: typeof data.result === "string" ? data.result : null,
      sources,
      creditsConsumed: num(data.credits_consumed),
    };
  }

  async credits(signal?: AbortSignal): Promise<{ credits: number | null; allowUsage: boolean | null }> {
    const data = await this.request("GET", "/user/credits/info", undefined, signal);
    return { credits: num(data.credits), allowUsage: typeof data.allow_usage === "boolean" ? data.allow_usage : null };
  }
}
