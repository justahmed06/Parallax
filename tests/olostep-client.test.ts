import { describe, expect, it } from "vitest";
import { OlostepClient, OlostepError, parseJsonContent } from "../server/olostep/client.js";
import { mockFetch } from "./fixtures.js";

describe("Olostep client", () => {
  it("sends documented request shapes with bearer auth", async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const { fetch } = mockFetch();
    const client = new OlostepClient({ apiKey: "test-key", fetchImpl: (url, init) => { seen.push({ url, init }); return fetch(url, init); } });
    await client.scrape({ url: "https://certomatic.example/", llmExtractSchema: { type: "object" } });
    await client.search({ query: "x", limit: 5 });
    await client.answer({ task: "Research the competitive landscape", jsonFormat: { a: "" } });
    expect(seen.map((s) => s.url)).toEqual([
      "https://api.olostep.com/v1/scrapes", "https://api.olostep.com/v1/searches", "https://api.olostep.com/v1/answers",
    ]);
    expect((seen[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    expect(JSON.parse(String(seen[0]!.init.body))).toMatchObject({ url_to_scrape: "https://certomatic.example/", formats: ["markdown", "json"], llm_extract: { schema: { type: "object" } } });
    expect(JSON.parse(String(seen[1]!.init.body))).toEqual({ query: "x", limit: 5 });
    expect(JSON.parse(String(seen[2]!.init.body))).toEqual({ task: "Research the competitive landscape", json_format: { a: "" } });
  });

  it("parses stringified json_content, sources and credits", async () => {
    const client = new OlostepClient({ apiKey: "k", fetchImpl: mockFetch().fetch });
    const s = await client.scrape({ url: "https://certomatic.example/", llmExtractSchema: {} });
    expect(s.creditsConsumed).toBe(10);
    expect((s.json as { product_summary: string }).product_summary).toBe("Online certificate designer.");
    const a = await client.answer({ task: "Research the competitive landscape", jsonFormat: {} });
    expect(a.sources).toContain("https://reviews.example/cert-tools");
    expect((a.json as { category: string }).category).toBe("Certificate generation software");
    const r = await client.search({ query: "q" });
    expect(r.links).toHaveLength(2);
    expect(r.creditsConsumed).toBe(15);
  });

  it("maps auth/credit failures and marks 5xx retryable", async () => {
    const mk = (status: number) => new OlostepClient({ apiKey: "k", fetchImpl: async () => new Response(JSON.stringify({ error: { code: "x", message: "nope" } }), { status }) });
    await expect(mk(402).scrape({ url: "https://a.com" })).rejects.toMatchObject({ status: 402, retryable: false });
    await expect(mk(402).scrape({ url: "https://a.com" })).rejects.toThrow(/API key|credits/);
    await expect(mk(503).scrape({ url: "https://a.com" })).rejects.toMatchObject({ retryable: true });
    await expect(mk(429).scrape({ url: "https://a.com" })).rejects.toMatchObject({ retryable: true });
  });

  it("refuses to run without a key and never leaks it in errors", async () => {
    expect(() => new OlostepClient({ apiKey: "" })).toThrow(OlostepError);
    const client = new OlostepClient({ apiKey: "sk-secret-123", fetchImpl: async () => { throw new Error("boom"); } });
    await expect(client.scrape({ url: "https://a.com" })).rejects.not.toThrow(/sk-secret-123/);
  });

  it("tolerates fenced or invalid JSON content", () => {
    expect(parseJsonContent('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(parseJsonContent("not json")).toBeNull();
  });
});
