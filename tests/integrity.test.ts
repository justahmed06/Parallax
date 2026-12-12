import { describe, expect, it } from "vitest";
import { computeScore, confidenceFrom, priorityOf } from "../server/decisions/scoring.js";
import { EvidenceRegistry } from "../server/research/evidence.js";
import { cellFromExtraction } from "../server/research/investigate.js";

const page = "Our app supports SSO via SAML for enterprise teams. It does not support offline mode.";
const dim = { id: "D1", name: "SSO", description: "Single sign-on" };
const run = (status: string, quote: string, sourceType: "competitor_site" | "repository" = "competitor_site") =>
  cellFromExtraction({ entityId: "C1", dimension: dim, status, quote, page, sourceType, addEvidence: () => "E01" }).cell;

describe("unknown versus absent", () => {
  it("treats not-mentioned capabilities as unknown, never absent", () => {
    expect(run("not_mentioned", "").status).toBe("unknown");
  });
  it("marks absent only with a grounded explicit statement", () => {
    expect(run("not_supported", "It does not support offline mode.").status).toBe("absent");
    expect(run("not_supported", "Offline mode was removed in 2021 by the vendor").status).toBe("unknown");
  });
  it("downgrades claims whose quotes cannot be found in the page", () => {
    const c = run("supported", "Supports SCIM provisioning for every identity provider");
    expect(c.status).toBe("unknown");
    expect(c.note).toMatch(/could not be located/);
  });
  it("distinguishes vendor marketing claims from repository documentation", () => {
    expect(run("supported", "Our app supports SSO via SAML for enterprise teams.").status).toBe("claimed");
    expect(run("supported", "Our app supports SSO via SAML for enterprise teams.", "repository").status).toBe("confirmed");
  });
});

describe("evidence registry", () => {
  const base = { url: "https://a.com", title: "A", sourceType: "competitor_site" as const, provider: "olostep.scrape" as const, retrievedAt: null, subject: "A", subjectKind: "competitor" as const, retrievalStatus: "retrieved" as const, grounding: "verbatim" as const, classification: "vendor_claim" as const, limitations: [] };
  it("assigns stable sequential IDs and deduplicates identical passages", () => {
    const r = new EvidenceRegistry();
    const a = r.add({ ...base, passage: "Hello world passage" });
    const b = r.add({ ...base, passage: "  hello   WORLD passage " });
    const c = r.add({ ...base, passage: "Different" });
    expect([a, b, c]).toEqual(["E01", "E01", "E02"]);
  });
  it("removes references to evidence that does not exist", () => {
    const r = new EvidenceRegistry();
    r.add({ ...base, passage: "x" });
    expect(r.validate(["E01", "e01", "E77", "bogus"])).toEqual({ valid: ["E01"], removed: 3 });
  });
});

describe("decision scoring", () => {
  it("is transparent and bounded", () => {
    const s = computeScore({ relevance: 3, impact: 3, confidence: "high", effort: "S", risk: 1 });
    expect(s.total).toBe(16);
    expect(s.explanation).toContain("= 16");
    expect(priorityOf(s.total)).toBe("P1");
    const weak = computeScore({ relevance: 1, impact: 1, confidence: "assumption", effort: "L", risk: 3 });
    expect(weak.total).toBe(-2);
    expect(priorityOf(weak.total)).toBe("P3");
  });
  it("penalizes weak evidence in priority", () => {
    const strong = computeScore({ relevance: 2, impact: 2, confidence: "high", effort: "M", risk: 1 });
    const weak = computeScore({ relevance: 2, impact: 2, confidence: "low", effort: "M", risk: 1 });
    expect(strong.total).toBeGreaterThan(weak.total);
  });
  it("derives confidence from evidence grounding", () => {
    expect(confidenceFrom(2, 0, false)).toBe("high");
    expect(confidenceFrom(1, 3, false)).toBe("moderate");
    expect(confidenceFrom(0, 2, false)).toBe("low");
    expect(confidenceFrom(0, 0, false)).toBe("assumption");
    expect(confidenceFrom(3, 0, true)).toBe("assumption");
  });
});
