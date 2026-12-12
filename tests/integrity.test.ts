import { describe, expect, it } from "vitest";
import { computeScore, confidenceFrom, priorityOf } from "../server/decisions/scoring.js";
import { EvidenceRegistry } from "../server/research/evidence.js";
import { ABSENCE_ASSERTION, HEDGED, bestPassage } from "../server/research/verify.js";
import { capabilityKey, cellFromQuotes, extractionSchema } from "../server/research/investigate.js";

const page = "Our app supports SSO via SAML for enterprise teams. It does not support offline mode.";
const dim = { id: "D1", name: "SSO", description: "Single sign-on" };
const cell = (supporting: string[], negating: string[] = [], sourceType: "competitor_site" | "repository" = "competitor_site") =>
  cellFromQuotes({ entityId: "C1", dimension: dim, supporting, negating, page, sourceType, addEvidence: () => "E01" }).cell;

describe("unknown versus absent", () => {
  it("treats capabilities with no quotes as unknown, never absent", () => {
    expect(cell([]).status).toBe("unknown");
  });
  it("marks absent only with a grounded explicit non-support statement", () => {
    expect(cell([], ["It does not support offline mode."]).status).toBe("absent");
    expect(cell([], ["Offline mode was removed in 2021 by the vendor"]).status).toBe("unknown");
  });
  it("rejects quotes that cannot be found in the page", () => {
    const c = cellFromQuotes({ entityId: "C1", dimension: dim, supporting: ["Supports SCIM provisioning for every identity provider"], negating: [], page, sourceType: "competitor_site", addEvidence: () => "E01" });
    expect(c.cell.status).toBe("unknown");
    expect(c.quotesChecked).toBe(1);
    expect(c.quotesGrounded).toBe(0);
    expect(c.cell.note).toMatch(/could not be located/);
  });
  it("distinguishes vendor marketing claims from repository documentation", () => {
    expect(cell(["Our app supports SSO via SAML for enterprise teams."]).status).toBe("claimed");
    expect(cell(["Our app supports SSO via SAML for enterprise teams."], [], "repository").status).toBe("confirmed");
  });
  it("marks partial when the page both describes and limits a capability", () => {
    expect(cell(["Our app supports SSO via SAML for enterprise teams."], ["It does not support offline mode."]).status).toBe("partial");
  });
  it("builds a schema with descriptive per-capability quote arrays", () => {
    const schema = extractionSchema([dim]) as { properties: Record<string, unknown> };
    expect(capabilityKey(dim)).toBe("d1_sso");
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(["d1_sso_supporting_quotes", "d1_sso_non_support_quotes"]));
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


describe("absence-claim detection", () => {
  const asserts = (s: string) => ABSENCE_ASSERTION.test(s) && !HEDGED.test(s);
  it.each(["CertoMatic lacks email delivery.", "The product has no visual template editor.", "It does not support bulk sending.", "Users cannot export to PNG."])(
    "treats '%s' as an absence assertion", (s) => expect(asserts(s)).toBe(true),
  );
  it.each([
    "The evidence does not establish whether it supports personalized email composition.",
    "Capacity is not documented; unknown here does not mean absent.",
    "Mail merge limits are stated, but this does not establish the product's comparative sending limit.",
  ])("does not treat hedged statement '%s' as an absence assertion", (s) => expect(asserts(s)).toBe(false));
});

describe("independent-retrieval passage matching", () => {
  it("finds support spread across adjacent sentences", () => {
    const page = "Intro text that is irrelevant here. Upload a spreadsheet of recipients. Each certificate is emailed as a PDF attachment. Unrelated footer content follows.";
    const r = bestPassage("Recipients from a spreadsheet each get their certificate emailed as a PDF attachment", page);
    expect(r.support).toBeGreaterThanOrEqual(0.5);
    expect(r.passage).toContain("spreadsheet");
  });
});
