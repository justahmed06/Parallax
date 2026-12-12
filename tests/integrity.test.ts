/**
 * Evidence-integrity regressions (OMEGA-01 / OMEGA-02). Representative failures from the independent audit are reproduced with
 * small synthetic pages. All text here is SYNTHETIC test data.
 */
import { describe, expect, it } from "vitest";
import type { Evidence, Finding, Run } from "../shared/schemas.js";
import { evidenceProfile } from "../server/decisions/recommend.js";
import { computeScore, confidenceFrom, priorityOf } from "../server/decisions/scoring.js";
import { EvidenceRegistry } from "../server/research/evidence.js";
import { capabilityKey, cellFromQuotes, extractionSchema } from "../server/research/investigate.js";
import { classifyRelation, locateQuote, pageText } from "../server/research/semantics.js";
import { ABSENCE_ASSERTION, HEDGED, aggregateRetrieval, assessFinding, bestPassage, checkClauses } from "../server/research/verify.js";

const page = [
  "Our app supports SSO via SAML for enterprise teams.",
  "SCIM provisioning is not supported.",
  "It does not support offline mode.",
  "Review the PDF and email together.",
  "Each batch takes up to 400 participants.",
  "Audit logs are available on the Enterprise plan.",
  "No bulk export is available at the moment.",
  "CredSure offers bulk credential emails to every recipient.",
].join(" ");

const dim = (id: string, name: string, description: string) => ({ id, name, description });
const SSO = dim("D1", "SSO", "Single sign-on with an identity provider");
let n = 0;
const cell = (d: ReturnType<typeof dim>, supporting: string[], negating: string[] = [], opts: Partial<{ sourceType: "competitor_site" | "repository"; subject: string; others: string[] }> = {}) => {
  const added: { passage: string; verdict: string; match: string; extractorText: string | null }[] = [];
  const draft = cellFromQuotes({
    entityId: "C1", dimension: d, supporting, negating, page, sourceType: opts.sourceType ?? "competitor_site", subjectName: opts.subject ?? "Acme",
    otherEntityNames: opts.others ?? [],
    addEvidence: (loc, relation) => {
      added.push({ passage: loc.passage, verdict: relation.verdict, match: loc.match, extractorText: loc.extractorText });
      return `E${++n}`;
    },
  });
  return { ...draft, added };
};

describe("unknown versus absent", () => {
  it("treats capabilities with no quotes as unknown, never absent", () => {
    expect(cell(SSO, []).cell.status).toBe("unknown");
  });
  it("marks absent only with a grounded, relevant, explicitly negative statement", () => {
    const scim = dim("D2", "SCIM provisioning", "Automatic user provisioning");
    expect(cell(scim, [], ["SCIM provisioning is not supported."]).cell.status).toBe("absent");
    expect(cell(scim, [], ["SCIM provisioning was removed in 2021 by the vendor"]).cell.status).toBe("unknown");
  });
  it("rejects quotes that cannot be found in the page and says so", () => {
    const c = cell(SSO, ["Supports SCIM provisioning for every identity provider"]);
    expect(c.cell.status).toBe("unknown");
    expect(c.quotesChecked).toBe(1);
    expect(c.quotesGrounded).toBe(0);
    expect(c.cell.rejected?.[0]).toMatch(/Not located/);
  });
  it("distinguishes vendor claims from repository documentation (documented, not observed execution)", () => {
    expect(cell(SSO, ["Our app supports SSO via SAML for enterprise teams."]).cell.status).toBe("claimed");
    const repo = cell(SSO, ["Our app supports SSO via SAML for enterprise teams."], [], { sourceType: "repository" }).cell;
    expect(repo.status).toBe("confirmed");
    expect(repo.note).toMatch(/did not run the software/);
  });
  it("builds a schema with descriptive per-capability quote arrays", () => {
    const schema = extractionSchema([SSO]) as { properties: Record<string, unknown> };
    expect(capabilityKey(SSO)).toBe("d1_sso");
    expect(Object.keys(schema.properties)).toEqual(expect.arrayContaining(["d1_sso_supporting_quotes", "d1_sso_non_support_quotes"]));
  });
});

describe("OMEGA-01 evidence semantics", () => {
  it("topical mismatch: an unrelated real quote does not establish a capability", () => {
    const capacity = dim("D3", "Batch sending capacity", "How many messages can be sent per batch");
    const c = cell(capacity, ["Review the PDF and email together."]);
    expect(c.cell.status).toBe("unknown");
    expect(c.cell.evidenceIds).toHaveLength(0);
    expect(c.cell.rejected?.join(" ")).toMatch(/too few terms|quantitative/);
  });
  it("negation in an unrelated capability is not absence (offline ≠ SSO)", () => {
    expect(cell(SSO, [], ["It does not support offline mode."]).cell.status).toBe("unknown");
  });
  it("a changed negative is a different statement, not an approximate quote", () => {
    const p = pageText("It does not support offline mode for desktop editing workflows today.");
    expect(locateQuote("It supports offline mode for desktop editing workflows today", p)).toBeNull();
    expect(locateQuote("It does not support offline mode for desktop editing workflows", p)?.match).toBe("exact");
    expect(locateQuote("It does not support offline mode for the desktop editing workflows today", p)?.match).toBe("approximate");
  });
  it("a changed number is not an approximate quote", () => {
    const p = pageText("Each batch takes up to 400 participants per upload session.");
    expect(locateQuote("Each batch takes up to 4000 participants per upload session", p)).toBeNull();
  });
  it("stores the page's own passage, never the extractor's paraphrase, for approximate matches", () => {
    const c = cell(dim("D4", "Batch generation", "Generate many certificates at once for participants"), ["Each batch can take up to 400 participants"]);
    expect(c.added[0]?.match).toBe("approximate");
    expect(c.added[0]?.passage).toBe("Each batch takes up to 400 participants.");
    expect(c.added[0]?.extractorText).toBe("Each batch can take up to 400 participants");
  });
  it("numeric limits produce partial support; quantitative capabilities need a quantity", () => {
    const batch = dim("D4", "Batch generation", "Generate many certificates at once for participants");
    expect(cell(batch, ["Each batch takes up to 400 participants."]).cell.status).toBe("partial");
    const capacity = dim("D5", "Batch capacity", "Maximum participants per batch");
    expect(cell(capacity, ["Each batch takes up to 400 participants."]).cell.status).toBe("partial");
  });
  it("contradictory passages are preserved as disputed with both sides referenced", () => {
    const exp = dim("D6", "Bulk export", "Export all records in bulk");
    const c = cell(exp, ["No bulk export is available at the moment."], ["No bulk export is available at the moment."]);
    // The supporting-array copy has a negative → polarity unclear (kept, not counted); the negating copy counts as absent.
    expect(c.cell.status).toBe("absent");
    const both = cellFromQuotes({
      entityId: "C1", dimension: exp, page: "Bulk export of every record is built in. Bulk export is not available on mobile.", sourceType: "competitor_site",
      supporting: ["Bulk export of every record is built in."], negating: ["Bulk export is not available on mobile."], addEvidence: () => `E${++n}`,
    }).cell;
    expect(both.status).toBe("disputed");
    expect(both.supportingEvidenceIds).toHaveLength(1);
    expect(both.limitingEvidenceIds).toHaveLength(1);
  });
  it("a negative passage returned as 'supporting' is kept but never counted as support", () => {
    const exp = dim("D6", "Bulk export", "Export all records in bulk");
    const c = cell(exp, ["No bulk export is available at the moment."]);
    expect(c.cell.status).toBe("unknown");
    expect(c.added[0]?.verdict).toBe("polarity_unclear");
    expect(c.cell.rejected?.[0]).toMatch(/polarity/);
  });
  it("plan or release conditions produce conditional support", () => {
    expect(cell(dim("D7", "Audit logs", "Record of user actions"), ["Audit logs are available on the Enterprise plan."]).cell.status).toBe("conditional");
  });
  it("a passage about another entity is not evidence about the subject (vendor page about a rival)", () => {
    const emails = dim("D8", "Bulk credential emails", "Email credentials to recipients");
    const c = cell(emails, ["CredSure offers bulk credential emails to every recipient."], [], { subject: "Certifier", others: ["CredSure"] });
    expect(c.cell.status).toBe("unknown");
    expect(c.cell.rejected?.[0]).toMatch(/about CredSure/);
  });
  it("classifies relations independently of the extractor field", () => {
    const r = classifyRelation({ passage: "SCIM provisioning is not supported.", dimension: dim("D2", "SCIM provisioning", "x"), subjectName: "A", otherEntityNames: [], claimedPolarity: "support" });
    expect(r.verdict).toBe("polarity_unclear");
  });
});

/* Release-verification findings (Final Patch): retired capabilities and cross-competitor attribution. */
describe("retired capabilities are never current support", () => {
  const BULK = dim("D9", "Bulk email delivery", "Send personalised certificates to many recipients by email");
  const rel = (passage: string, claimedPolarity: "support" | "negate" = "support") =>
    classifyRelation({ passage, dimension: BULK, subjectName: "Certifier", otherEntityNames: ["CredSure"], claimedPolarity }).verdict;
  it.each([
    "Bulk email delivery of certificates was deprecated and removed in 2025.",
    "Bulk email delivery has been discontinued.",
    "Bulk email delivery of certificates was removed in version 3.",
    "Certifier formerly supported bulk email delivery of certificates.",
    "Bulk email delivery was previously available to all recipients.",
    "Certifier used to support bulk email delivery to recipients.",
    "Bulk email delivery is deprecated and will be removed.",
    "Bulk email delivery reached end-of-life in March.",
    "Bulk email delivery of certificates was phased out last year.",
  ])("supporting quote '%s' is not counted", (p) => expect(rel(p)).toBe("polarity_unclear"));
  it.each([
    "Bulk email delivery of certificates was removed in version 3.",
    "Bulk email delivery has been discontinued.",
    "Certifier formerly supported bulk email delivery of certificates.",
  ])("non-support quote '%s' counts as absent", (p) => expect(rel(p, "negate")).toBe("negates"));
  it("deprecated-but-present is neither support nor absence", () => {
    expect(rel("Bulk email delivery is deprecated; use the new campaign sender for recipients.", "negate")).toBe("polarity_unclear");
  });
  it("present-tense removal features are unaffected", () => {
    const dedupe = dim("D10", "Recipient deduplication", "Remove duplicate recipients before sending");
    expect(classifyRelation({ passage: "Duplicate recipients are removed automatically before sending.", dimension: dedupe, subjectName: "A", otherEntityNames: [], claimedPolarity: "support" }).verdict).toBe("supports");
  });
  it("a cell built from a retired passage stays unknown, with the passage kept for review", () => {
    const c = cellFromQuotes({
      entityId: "C1", dimension: BULK, page: "Bulk email delivery of certificates was deprecated and removed in 2025.", sourceType: "competitor_site",
      supporting: ["Bulk email delivery of certificates was deprecated and removed in 2025."], negating: [], subjectName: "Certifier", addEvidence: () => `E${++n}`,
    }).cell;
    expect(c.status).toBe("unknown");
    expect(c.rejected?.[0]).toMatch(/deprecated, removed/);
  });
  it("approximate quote location keeps retirement wording", () => {
    const p = pageText("Bulk email delivery of certificates was discontinued for every recipient list in 2025.");
    expect(locateQuote("Bulk email delivery of certificates for every recipient list in 2025.", p)).toBeNull();
  });
});

describe("cross-competitor attribution is conservative", () => {
  const BULK = dim("D9", "Bulk email delivery", "Send personalised certificates to many recipients by email");
  const rel = (passage: string, subject = "Certifier") =>
    classifyRelation({ passage, dimension: BULK, subjectName: subject, otherEntityNames: ["CredSure", "Certifier"], claimedPolarity: "support" });
  it.each([
    "Compared to Certifier, CredSure provides bulk email delivery of certificates.",
    "Unlike CredSure, Certifier provides bulk email delivery of certificates.",
    "Certifier and CredSure both offer bulk email delivery of certificates.",
    "CredSure vs Certifier: bulk email delivery of certificates to recipients.",
  ])("'%s' is ambiguous and not counted", (p) => {
    const r = rel(p);
    expect(r.verdict).toBe("ambiguous_entity");
    expect(r.reasons[0]).toMatch(/names both Certifier and CredSure/);
  });
  it("a passage naming only the rival is still other_entity; naming only the subject still counts", () => {
    expect(rel("CredSure provides bulk email delivery of certificates.").verdict).toBe("other_entity");
    expect(rel("Certifier provides bulk email delivery of certificates.").verdict).toBe("supports");
  });
  it("an ambiguous passage leaves the cell unknown", () => {
    const c = cell(dim("D8", "Bulk credential emails", "Email credentials to recipients"),
      ["CredSure offers bulk credential emails to every recipient."], [], { subject: "CredSure", others: ["Certifier", "CredSure"] });
    expect(c.cell.status).toBe("claimed"); // names only the subject
    const amb = cellFromQuotes({
      entityId: "C1", dimension: BULK, page: "Compared to Certifier, CredSure provides bulk email delivery of certificates.", sourceType: "competitor_site",
      supporting: ["Compared to Certifier, CredSure provides bulk email delivery of certificates."], negating: [], subjectName: "Certifier", otherEntityNames: ["CredSure"], addEvidence: () => `E${++n}`,
    }).cell;
    expect(amb.status).toBe("unknown");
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
});

describe("OMEGA-02 confidence propagation", () => {
  const P = { grounded: 0, providerOnly: 0, publishers: 0, independentPublishers: 0, weakOnly: false, contradicted: false, disputed: false, linkedPartial: false, linkedUnsupported: false };
  it("several excerpts from one README are one source: moderate, not high", () => {
    expect(confidenceFrom({ ...P, grounded: 3, publishers: 1 }).confidence).toBe("moderate");
  });
  it("high requires two publishers including an independent one", () => {
    expect(confidenceFrom({ ...P, grounded: 2, publishers: 2 }).confidence).toBe("moderate");
    expect(confidenceFrom({ ...P, grounded: 2, publishers: 2, independentPublishers: 1 }).confidence).toBe("high");
  });
  it("partial, disputed, unsupported and contradicted evidence lowers confidence", () => {
    const strong = { ...P, grounded: 2, publishers: 2, independentPublishers: 1 };
    expect(confidenceFrom({ ...strong, linkedPartial: true }).confidence).toBe("moderate");
    expect(confidenceFrom({ ...strong, disputed: true }).confidence).toBe("low");
    expect(confidenceFrom({ ...strong, linkedUnsupported: true }).confidence).toBe("low");
    expect(confidenceFrom({ ...strong, contradicted: true }).confidence).toBe("assumption");
  });
  it("listings and user statements alone stay low; provider citations alone stay low; nothing is an assumption", () => {
    expect(confidenceFrom({ ...P, grounded: 2, publishers: 2, weakOnly: true }).confidence).toBe("low");
    expect(confidenceFrom({ ...P, providerOnly: 2 }).confidence).toBe("low");
    expect(confidenceFrom(P).confidence).toBe("assumption");
  });
  it("explains its basis", () => {
    expect(confidenceFrom({ ...P, grounded: 3, publishers: 1 }).basis.join(" ")).toMatch(/single source/);
  });
});

/* ---- Finding assessment: clause level, source roles, order independence ---- */
function miniRun(evidence: Evidence[], findings: Finding[] = []): Pick<Run, "input" | "competitors" | "dimensions" | "matrix" | "findings"> & Run {
  return { input: { name: "Acme" }, competitors: [{ id: "C1", name: "Rival" }], dimensions: [], matrix: [], findings, evidence } as unknown as Run;
}
const ev = (id: string, passage: string, extra: Partial<Evidence> = {}): Evidence => ({
  id, url: `https://${extra.publisher ?? "acme.example"}/x`, title: "t", sourceType: "product_site", provider: "olostep.scrape", retrievedAt: null, passage,
  subject: "Acme", subjectKind: "product", retrievalStatus: "retrieved", grounding: "verbatim", classification: "vendor_claim", limitations: [],
  sourceRole: "vendor_marketing", publisher: "acme.example", ...extra,
});
const finding = (statement: string, evidenceIds: string[], kind: Finding["kind"] = "strength"): Finding => ({
  id: "F1", kind, statement, classification: "inference", evidenceIds, verification: { status: "not_checked", method: "", detail: "" },
});

describe("OMEGA-02 clause-level finding assessment", () => {
  const e1 = ev("E01", "Acme generates personalized certificates from a CSV roster.");
  const e2 = ev("E02", "Acme sends each certificate by Gmail after review.");
  it("each clause must be supported by one passage; pooled overlap does not count", () => {
    const clauses = checkClauses("Acme generates certificates from a CSV roster, and it integrates with Salesforce dashboards", [{ id: "E01", passage: e1.passage }]);
    expect(clauses.map((c) => c.status)).toEqual(["supported", "unsupported"]);
  });
  it("is independent of citation order", () => {
    const reg = new EvidenceRegistry([e1, e2]);
    const a = assessFinding(finding("Acme generates certificates from a CSV roster and sends each certificate by Gmail.", ["E01", "E02"]), { run: miniRun([e1, e2]), registry: reg });
    const b = assessFinding(finding("Acme generates certificates from a CSV roster and sends each certificate by Gmail.", ["E02", "E01"]), { run: miniRun([e1, e2]), registry: reg });
    expect(a.status).toBe(b.status);
    expect(a.detail).toBe(b.detail);
  });
  it("a comparative claim backed only by the product's own pages stays partially supported", () => {
    const reg = new EvidenceRegistry([e1]);
    const r = assessFinding(finding("Acme generates personalized certificates from a CSV roster.", ["E01"], "competitive_advantage"), { run: miniRun([e1]), registry: reg });
    expect(r.status).toBe("partially_supported");
    expect(r.assessment?.limitations.join(" ")).toMatch(/only Acme/);
  });
  it("listing-only and user-only support retains visible uncertainty", () => {
    const listing = ev("E03", "Acme generates personalized certificates from a CSV roster.", { grounding: "listing", sourceRole: "search_listing", publisher: "search.example" });
    const reg = new EvidenceRegistry([listing]);
    expect(assessFinding(finding("Acme generates personalized certificates from a CSV roster.", ["E03"]), { run: miniRun([listing]), registry: reg }).status).toBe("partially_supported");
  });
  it("many excerpts from one publisher are reported as one source", () => {
    const reg = new EvidenceRegistry([e1, e2]);
    const r = assessFinding(finding("Acme generates certificates from a CSV roster and sends each certificate by Gmail.", ["E01", "E02"]), { run: miniRun([e1, e2]), registry: reg });
    expect(r.assessment?.independentPublishers).toBe(1);
    expect(r.detail).toMatch(/1 distinct publisher/);
  });
  it("aggregates independent retrievals without depending on order", () => {
    const o1 = { url: "https://b.example/", status: "unsupported" as const, support: 0.1, evidenceId: null, cached: false };
    const o2 = { url: "https://a.example/", status: "supported" as const, support: 0.7, evidenceId: "E09", cached: true };
    expect(aggregateRetrieval([o1, o2])).toEqual(aggregateRetrieval([o2, o1]));
    expect(aggregateRetrieval([o1, o2]).status).toBe("supported");
  });
  it("recommendation evidence profile counts publishers and linked finding verdicts", () => {
    const reg = new EvidenceRegistry([e1, e2]);
    const f = { ...finding("x", ["E01"]), verification: { status: "partially_supported" as const, method: "", detail: "" } };
    const p = evidenceProfile({ registry: reg, run: miniRun([e1, e2], [f]) }, ["E01", "E02"]);
    expect(p.publishers).toBe(1);
    expect(p.linkedPartial).toBe(true);
    expect(confidenceFrom(p).confidence).toBe("moderate");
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
    const p = "Intro text that is irrelevant here. Upload a spreadsheet of recipients. Each certificate is emailed as a PDF attachment. Unrelated footer content follows.";
    const r = bestPassage("Recipients from a spreadsheet each get their certificate emailed as a PDF attachment", p);
    expect(r.support).toBeGreaterThanOrEqual(0.5);
    expect(r.passage).toContain("spreadsheet");
  });
});
