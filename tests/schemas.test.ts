import { describe, expect, it } from "vitest";
import { normalizePublicUrl, ProductInputSchema } from "../shared/schemas.js";

describe("product input validation", () => {
  it("requires a name and at least one source of context", () => {
    expect(ProductInputSchema.safeParse({ name: "" }).success).toBe(false);
    expect(ProductInputSchema.safeParse({ name: "X" }).success).toBe(false);
    expect(ProductInputSchema.safeParse({ name: "X", description: "A tool" }).success).toBe(true);
  });

  it("normalizes bare domains and list fields", () => {
    const r = ProductInputSchema.parse({ name: "X", websiteUrl: "example.com", knownCompetitors: "Foo\nBar\n\n", capabilities: ["a", " ", "b"] });
    expect(r.websiteUrl).toBe("https://example.com/");
    expect(r.knownCompetitors).toEqual(["Foo", "Bar"]);
    expect(r.capabilities).toEqual(["a", "b"]);
    expect(r.stage).toBe("existing");
  });

  it("rejects oversized fields and out-of-range budgets", () => {
    expect(ProductInputSchema.safeParse({ name: "X", description: "a".repeat(5_000) }).success).toBe(false);
    expect(ProductInputSchema.safeParse({ name: "X", description: "d", budget: { maxCredits: 10_000 } }).success).toBe(false);
  });
});

describe("URL safety", () => {
  it.each([
    "file:///etc/passwd", "javascript:alert(1)", "ftp://example.com", "http://localhost:3000", "http://127.0.0.1",
    "http://10.0.0.5", "http://192.168.1.1", "http://172.16.0.1", "http://169.254.169.254/latest/meta-data", "http://[::1]/",
    "http://user:pass@example.com", "http://intranet", "http://2130706433", "http://0x7f000001", "http://printer.local",
    "https://example.com:8443/",
  ])("rejects %s", (url) => {
    expect(normalizePublicUrl(url)).toBeNull();
  });

  it("accepts public https URLs and strips fragments", () => {
    expect(normalizePublicUrl("https://github.com/a/b#readme")).toBe("https://github.com/a/b");
  });

  it("surfaces a validation error for unsafe product URLs", () => {
    const r = ProductInputSchema.safeParse({ name: "X", description: "d", websiteUrl: "http://169.254.169.254" });
    expect(r.success).toBe(false);
  });
});
