/**
 * Evidence-integrity regressions (OMEGA-01 / OMEGA-02). Representative failures from the independent audit are reproduced with
 * small synthetic pages. All text here is SYNTHETIC test data.
 */
import { describe, expect, it } from "vitest";
import type { Evidence, Finding, Run } from "../shared/schemas.js";
import { evidenceProfile, synthesisRecommendations } from "../server/decisions/recommend.js";
import { computeScore, confidenceFrom, priorityOf } from "../server/decisions/scoring.js";
import { EvidenceRegistry } from "../server/research/evidence.js";
import { capabilityKey, cellFromQuotes, extractionSchema } from "../server/research/investigate.js";
import { checkComponents, classifyRelation, distinctiveSupport, quantityRelation, locateQuote, pageText, polarityToward, statementType, statusFromVerdicts, partialBasis } from "../server/research/semantics.js";
import { entityOwners, isIndependentSource, ownerOf, roleFor } from "../server/research/provenance.js";
import { ABSENCE_ASSERTION, HEDGED, aggregateRetrieval, assessFinding, bestPassage, checkClauses, claimPolarity, polarityRelation } from "../server/research/verify.js";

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
    // (Final Strike) A sentence about batch size does not establish "Batch generation": every material component must be supported.
    expect(cell(dim("D4", "Batch generation", "Generate many certificates at once for participants"), ["Each batch takes up to 400 participants."]).cell.status).toBe("unknown");
    const c = cell(dim("D4", "Batch participants", "How many participants a batch accepts"), ["Each batch can take up to 400 participants"]);
    expect(c.added[0]?.match).toBe("approximate");
    expect(c.added[0]?.passage).toBe("Each batch takes up to 400 participants.");
    expect(c.added[0]?.extractorText).toBe("Each batch can take up to 400 participants");
  });
  it("numeric limits produce partial support; quantitative capabilities need a quantity", () => {
    const batch = dim("D4", "Batch participants", "How many participants a batch accepts");
    expect(cell(batch, ["Each batch takes up to 400 participants."]).cell.status).toBe("partial");
    expect(cell(batch, ["Each batch takes up to 400 participants."]).cell.partialBasis).toBe("limited");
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
    // (Final Strike) The field counts INDEPENDENT owners; the product's own README excerpts are one owner and none are independent.
    expect(r.assessment?.independentPublishers).toBe(0);
    expect(r.detail).toMatch(/1 distinct owner\(s\), 0 independent/);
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

/* ================================================================================================================================
 * Final Strike (Codex audit of f0791cb): compound capabilities, statement types and publisher ownership.
 * Passages E35 and E30 are quoted verbatim from run 4 (run_7b122e02041023f9) as replayed fixtures; this is not a new live run.
 * ============================================================================================================================== */
const RUN4 = {
  D1: dim("D1", "Roster import and data mapping", "Products should accept recipient data in batches and map roster fields reliably to certificate and email content."),
  D3: dim("D3", "PDF generation and attachment", "The workflow should generate an individual PDF for each recipient and associate it with the correct email."),
  D4: dim("D4", "Email personalization and Gmail delivery", "Products should support personalized email content and deliver each certificate through Gmail or another configured sender."),
  D5: dim("D5", "Pre-send review and testing", "Users need a way to check certificate and message output, and test delivery before sending a full batch."),
  D6: dim("D6", "Delivery tracking and recovery", "Batch workflows should report per-recipient delivery outcomes and support retrying or resuming after interruptions."),
};
const E35 = "Write the email once, select your recipients, and CertSeal sends each person a personalized email with a link to their own certificate.";
const E30 = "**Send a test to yourself first.** One message confirms the subject line, body text and attachment name render the way you expect before several hundred people receive them.";
const relOf = (passage: string, d: ReturnType<typeof dim>, subject: string, others: string[] = []) =>
  classifyRelation({ passage, dimension: d, subjectName: subject, otherEntityNames: others, claimedPolarity: "support" });
const cellOf = (passage: string, d: ReturnType<typeof dim>, subject: string, sourceType: "competitor_site" | "repository" = "competitor_site") =>
  cellFromQuotes({ entityId: "C1", dimension: d, page: passage, supporting: [passage], negating: [], sourceType, subjectName: subject, otherEntityNames: [], addEvidence: () => `E${++n}` }).cell;

describe("compound capabilities need every material component", () => {
  it("run 4 E35: generic personalized email does not establish Gmail delivery", () => {
    const r = relOf(E35, RUN4.D4, "Certseal", ["MailMyCertificate", "SimpleCert", "Automation Desk"]);
    expect(r.verdict).toBe("incomplete");
    expect(r.reasons[0]).toMatch(/"Gmail delivery" is not established/);
    const c = cellOf(E35, RUN4.D4, "Certseal");
    expect(c.status).toBe("partial");
    expect(c.partialBasis).toBe("incomplete_evidence");
  });
  it.each([
    ["Notifications are posted to your team channel whenever a build fails.", dim("D1", "Slack notifications", "Notify a team in Slack"), "Slack"],
    ["Syncs your calendar automatically every few minutes.", dim("D2", "Outlook calendar sync", "Keep an Outlook calendar in sync"), "Outlook"],
    ["Export every invoice as a spreadsheet in one click.", dim("D3", "Invoice export to QuickBooks and Xero", "Push invoices to accounting software"), "QuickBooks"],
    ["Sign in with your company account.", dim("D4", "SAML single sign-on", "Enterprise SSO via SAML"), "SAML"],
  ])("equivalent: '%s' does not establish the named platform", (passage, d) => {
    expect(["incomplete", "unrelated"]).toContain(relOf(passage, d, "Acme").verdict);
    expect(["unknown", "partial"]).toContain(cellOf(passage, d, "Acme").status);
    expect(["confirmed", "claimed"]).not.toContain(cellOf(passage, d, "Acme").status);
  });
  it("a passage establishing no component is not counted at all", () => {
    expect(relOf("Track email delivery and store certificates.", dim("D9", "Roster import and data mapping", "Products should accept recipient data in batches and map roster fields"), "SimpleCert").verdict).toBe("unrelated");
  });
  it("component splitting and named-platform detection", () => {
    const c = checkComponents("Email personalization and Gmail delivery", E35);
    expect(c.components.map((x) => [x.text, x.met])).toEqual([["Email personalization", true], ["Gmail delivery", false]]);
    expect(c.components[1]!.missing).toContain("gmail");
    // Title Case names do not turn every word into a required proper noun.
    expect(checkComponents("Bulk Email Delivery", "Send certificates by email to every recipient in bulk.").met).toBe(1);
  });
});

describe("advice and instructions are not dedicated features", () => {
  it("run 4 E30: advice to send yourself a test does not establish a test-send feature", () => {
    const r = relOf(E30, RUN4.D5, "MailMyCertificate", ["Certseal", "SimpleCert", "Automation Desk"]);
    expect(r.verdict).toBe("recommendation");
    expect(r.statement).toBe("recommendation");
    expect(cellOf(E30, RUN4.D5, "MailMyCertificate").status).toBe("unknown");
  });
  it.each([
    ["We recommend exporting a backup before every import.", dim("D1", "Automatic backups", "Back up data automatically")],
    ["Make sure you preview each invoice before sending it.", dim("D2", "Invoice preview", "Preview invoices before sending")],
    ["Try a small batch first to check the results.", dim("D3", "Batch testing", "Test a batch before full sending")],
    ["Tip: check your spam folder after sending a test campaign.", dim("D4", "Spam testing", "Test deliverability before sending")],
  ])("equivalent advice '%s' is not counted", (passage, d) => {
    expect(relOf(passage, d, "Acme").verdict).toBe("recommendation");
    expect(cellOf(passage, d, "Acme").status).toBe("unknown");
  });
  it("a usage instruction yields partial support at most", () => {
    const d = dim("D1", "Template import", "Import certificate templates");
    expect(relOf("Import a PNG template and roster.", d, "Automation Desk").verdict).toBe("instruction");
    const c = cellOf("**Import** a PNG template and roster.", d, "Automation Desk", "repository");
    expect(c.status).toBe("partial");
    expect(c.partialBasis).toBe("incomplete_evidence");
  });
  it("statement types", () => {
    expect(statementType(E30, "MailMyCertificate")).toBe("recommendation");
    expect(statementType("Import a PNG template and roster.", "Automation Desk")).toBe("instruction");
    expect(statementType(E35, "Certseal")).toBe("description"); // names the product doing the work
    expect(statementType("**Send** simulates delivery locally or sends through a verified Gmail account.", "Automation Desk")).toBe("description");
    expect(statementType("Email delivery is built in, with open tracking for every recipient.", "CertoMatic")).toBe("description");
  });
});

describe("positive controls: genuinely supported capabilities remain recognized", () => {
  it.each([
    ["Every certificate is sent from your own Gmail account with a personalized email for each recipient.", RUN4.D4, "claimed"],
    ["The app generates a PDF certificate for each recipient and attaches it to their email.", RUN4.D3, "claimed"],
    ["A Send test button delivers one message to your own address, and every email can be reviewed before sending.", RUN4.D5, "claimed"],
    ["Each recipient's delivery status is tracked, and failed messages can be retried individually.", RUN4.D6, "claimed"],
  ])("'%s' supports the whole capability", (passage, d, status) => {
    expect(relOf(passage, d, "Acme").verdict).toBe("supports");
    expect(cellOf(passage, d, "Acme").status).toBe(status);
  });
  it("synonyms of a component count (run-4 E14/E15/E26: a recipient list matched to the template covers roster import and data mapping)", () => {
    const e15 = "Upload a recipient list and match the data to your Certificate Template, and instantly send your certificates via a customized email.";
    expect(checkComponents(RUN4.D1.name, e15).met).toBe(2); // every component recognized through synonyms
    expect(relOf(e15, RUN4.D1, "SimpleCert").verdict).toBe("instruction"); // ...but phrased as a usage instruction: partial
    expect(relOf("The app imports your recipient list and maps the data in each column to a certificate field.", RUN4.D1, "Acme").verdict).toBe("supports");
    // ...while a passage that only imports data still lacks the mapping component (run-4 E14/E26): partial, not unrelated.
    expect(relOf("Upload recipient data, or configure API integrations to import data automatically.", RUN4.D1, "SimpleCert").verdict).toBe("incomplete");
    expect(relOf("Upload your template, import participant data, place fields, and generate all PDFs in your browser.", RUN4.D1, "MailMyCertificate").verdict).toBe("incomplete");
  });
  it("repository documentation stays 'confirmed' and is classified as documented, not observed", () => {
    let cls = "";
    const c = cellFromQuotes({
      entityId: "product", dimension: RUN4.D3, page: "Each certificate is generated as a PDF and attached to the recipient's email.", sourceType: "repository",
      supporting: ["Each certificate is generated as a PDF and attached to the recipient's email."], negating: [], subjectName: "Acme",
      addEvidence: (_l, _r, classification) => { cls = classification; return `E${++n}`; },
    }).cell;
    expect(c.status).toBe("confirmed");
    expect(cls).toBe("documented");
  });
  it("cell status rules: incomplete evidence never yields confirmed/claimed; a full passage wins", () => {
    expect(statusFromVerdicts(["incomplete"], true)).toBe("partial");
    expect(statusFromVerdicts(["instruction"], false)).toBe("partial");
    expect(statusFromVerdicts(["incomplete", "supports"], false)).toBe("claimed");
    expect(statusFromVerdicts(["recommendation"], false)).toBe("unknown");
    expect(partialBasis(["incomplete", "instruction"])).toBe("incomplete_evidence");
    expect(partialBasis(["limited", "incomplete"])).toBe("limited");
  });
});

describe("downstream: findings and confidence use the corrected classification", () => {
  const withRel = (e: Evidence, verdict: NonNullable<Evidence["relation"]>["verdict"]) => ({ ...e, relation: { dimensionId: "D1", verdict, reasons: [] } });
  it("a finding resting only on advice or partial passages is at most partially supported", () => {
    const a = withRel(ev("E10", "Send a test to yourself first before the batch goes out.", { subject: "Rival", publisher: "rival.example", url: "https://rival.example/x" }), "recommendation");
    const reg = new EvidenceRegistry([a]);
    const r = assessFinding(finding("Rival lets you send a test to yourself before the batch goes out.", ["E10"], "competitor_advantage"), { run: miniRun([a]), registry: reg });
    expect(r.status).not.toBe("supported");
  });
  it("a passage about another or several products cannot support a finding", () => {
    const a = withRel(ev("E11", "Compared to Acme, Rival offers bulk email delivery.", { subject: "Acme" }), "ambiguous_entity");
    const reg = new EvidenceRegistry([a]);
    expect(assessFinding(finding("Acme offers bulk email delivery.", ["E11"]), { run: miniRun([a]), registry: reg }).status).toBe("unsupported");
  });
  it("confidence: partial-only evidence is low; uncounted passages do not ground anything", () => {
    const p1 = withRel(ev("E12", "Import a PNG template.", { url: "https://github.com/acme/app", publisher: "github.com/acme", sourceRole: "self_documentation" }), "instruction");
    const p2 = withRel(ev("E13", "Send a test to yourself first.", { url: "https://rival.example/a", publisher: "rival.example" }), "recommendation");
    const reg = new EvidenceRegistry([p1, p2]);
    const prof = evidenceProfile({ registry: reg, run: miniRun([p1, p2]) }, ["E12", "E13"]);
    expect(prof.grounded).toBe(1);
    expect(prof.partialOnly).toBe(true);
    expect(confidenceFrom(prof).confidence).toBe("low");
  });
});

describe("publisher independence is decided by ownership", () => {
  it("a GitHub repository, its raw files, gists and its Pages site are one owner", () => {
    const keys = [
      "https://github.com/justahmed06/automation-desk", "https://raw.githubusercontent.com/justahmed06/automation-desk/HEAD/README.md",
      "https://justahmed06.github.io/automation-desk/", "https://gist.github.com/justahmed06/abc",
    ].map((u) => ownerOf(u));
    expect(new Set(keys.map((k) => k!.key))).toEqual(new Set(["github:justahmed06"]));
    expect(keys.every((k) => k!.known)).toBe(true);
    expect(ownerOf("https://gitlab.com/acme/app")!.key).toBe(ownerOf("https://acme.gitlab.io/app")!.key);
    expect(ownerOf("https://github.com/other/app")!.key).not.toBe("github:justahmed06");
  });
  it("documentation subdomains share the vendor's owner; shared hosts have unknown ownership", () => {
    expect(ownerOf("https://docs.acme.com/guide")!.key).toBe(ownerOf("https://www.acme.com/")!.key);
    for (const u of ["https://acme-docs.netlify.app/", "https://medium.com/@someone/review", "https://acme.readthedocs.io/en/latest/", "https://dev.to/someone/post"]) {
      expect(ownerOf(u)!.known).toBe(false);
    }
  });
  it("the product's repository and Pages site are not independent corroboration of each other", () => {
    const repo = ev("E20", "Automation Desk generates personalized PDF certificates and sends them through Gmail.", { url: "https://raw.githubusercontent.com/justahmed06/automation-desk/HEAD/README.md", publisher: "github.com/justahmed06", sourceRole: "self_documentation", subject: "Automation Desk" });
    const site = ev("E21", "Generate personalized PDF certificates and send them through Gmail.", { url: "https://justahmed06.github.io/automation-desk/", publisher: "justahmed06.github.io", sourceRole: "vendor_marketing", subject: "Automation Desk" });
    const run = { ...miniRun([repo, site]), input: { name: "Automation Desk", websiteUrl: "https://justahmed06.github.io/automation-desk/", repoUrl: "https://github.com/justahmed06/automation-desk" } } as unknown as Run;
    const prof = evidenceProfile({ registry: new EvidenceRegistry([repo, site]), run }, ["E20", "E21"]);
    expect(prof.publishers).toBe(1);
    expect(prof.independentPublishers).toBe(0);
    expect(confidenceFrom(prof).confidence).not.toBe("high");
    // Even mislabelled as independent coverage, a source owned by the subject earns no independence.
    const mislabelled = { ...site, id: "E22", sourceRole: "independent_coverage" as const };
    const prof2 = evidenceProfile({ registry: new EvidenceRegistry([repo, mislabelled]), run: { ...run, evidence: [repo, mislabelled] } as Run }, ["E20", "E22"]);
    expect(prof2.independentPublishers).toBe(0);
    // Role attribution also uses ownership: the Pages site is the subject's own material.
    expect(roleFor("https://justahmed06.github.io/automation-desk/", "https://github.com/justahmed06/automation-desk", [])).toBe("vendor_marketing");
  });
  it("genuinely independent publishers still count; unknown or name-linked owners do not", () => {
    const owners = entityOwners([{ name: "Automation Desk", urls: ["https://github.com/justahmed06/automation-desk", "https://justahmed06.github.io/automation-desk/"] }, { name: "Certseal", urls: ["https://certseal.com/"] }]);
    expect(isIndependentSource("https://www.techradar.com/best/certificate-software", owners)).toBe(true);
    expect(isIndependentSource("https://www.reddit.com/r/teachers/comments/x", owners)).toBe(true);
    expect(isIndependentSource("https://justahmed06.github.io/other-project/", owners)).toBe(false);
    expect(isIndependentSource("https://automationdesk-blog.com/review", owners)).toBe(false);
    expect(isIndependentSource("https://blog.certseal.com/vs", owners)).toBe(false);
    expect(isIndependentSource("https://someone.medium.com/review", owners)).toBe(false);
    expect(isIndependentSource("https://cert-tools.netlify.app/", owners)).toBe(false);
    const indep = ev("E30", "Automation Desk generates PDF certificates and sends them through Gmail.", { url: "https://www.techradar.com/x", publisher: "techradar.com", sourceRole: "independent_coverage", subject: "Automation Desk" });
    const repo = ev("E31", "Automation Desk generates PDF certificates and sends them through Gmail.", { url: "https://github.com/justahmed06/automation-desk", publisher: "github.com/justahmed06", sourceRole: "self_documentation", subject: "Automation Desk" });
    const run = { ...miniRun([indep, repo]), input: { name: "Automation Desk", repoUrl: "https://github.com/justahmed06/automation-desk" } } as unknown as Run;
    const prof = evidenceProfile({ registry: new EvidenceRegistry([indep, repo]), run }, ["E30", "E31"]);
    expect(prof.publishers).toBe(2);
    expect(prof.independentPublishers).toBe(1);
    expect(confidenceFrom(prof).confidence).toBe("high");
  });
  it("source URLs and retrieval provenance are preserved on evidence", () => {
    const e = ev("E40", "x", { url: "https://justahmed06.github.io/automation-desk/", publisher: "justahmed06.github.io", retrievedAt: "2026-12-12T00:00:00Z" });
    expect(e.url).toBe("https://justahmed06.github.io/automation-desk/");
    expect(e.publisher).toBe("justahmed06.github.io");
  });
});

/* ---- Release blocker P1-01: unknown ownership never satisfies a known-owner threshold ---- */
describe("P1-01 publisher thresholds count only positively identified owners", () => {
  const SUBJECT = { name: "Automation Desk", repoUrl: "https://github.com/justahmed06/automation-desk" };
  const P = "Automation Desk generates PDF certificates and sends them through Gmail.";
  const at = (id: string, url: string, sourceRole: Evidence["sourceRole"]) => ev(id, P, { url, publisher: new URL(url).hostname, sourceRole, subject: "Automation Desk" });
  const profileOf = (items: Evidence[]) => {
    const run = { ...miniRun(items), input: SUBJECT } as unknown as Run;
    return evidenceProfile({ registry: new EvidenceRegistry(items), run }, items.map((e) => e.id));
  };
  const techradar = at("K1", "https://www.techradar.com/best/certificate-software", "independent_coverage");
  const repo = at("K2", "https://github.com/justahmed06/automation-desk", "self_documentation");
  const raw = at("K3", "https://raw.githubusercontent.com/justahmed06/automation-desk/HEAD/README.md", "self_documentation");
  const pages = at("K4", "https://justahmed06.github.io/automation-desk/", "vendor_marketing");
  const medium = at("U1", "https://medium.com/@teacher/certificates", "independent_coverage");
  const medium2 = at("U2", "https://another.medium.com/review", "independent_coverage");
  const netlify = at("U3", "https://cert-reviews.netlify.app/", "independent_coverage");

  it("one known owner", () => {
    const p = profileOf([techradar]);
    expect([p.publishers, p.independentPublishers]).toEqual([1, 1]);
    expect(confidenceFrom(p).confidence).toBe("moderate");
  });
  it("one known owner plus unknown owners: the unknown excerpts are kept but cannot raise confidence", () => {
    const alone = profileOf([techradar]);
    const p = profileOf([techradar, medium, medium2, netlify]);
    expect(p.grounded).toBe(4); // preserved as evidence
    expect(p.publishers).toBe(1);
    expect(p.independentPublishers).toBe(1);
    expect(p.unknownOwnerExcerpts).toBe(3);
    expect(confidenceFrom(p).confidence).toBe(confidenceFrom(alone).confidence);
    expect(confidenceFrom(p).basis.join(" ")).toMatch(/3 excerpt\(s\) of unknown ownership/);
  });
  it("multiple unknown owners establish no identified owner", () => {
    const p = profileOf([medium, medium2, netlify]);
    expect(p.grounded).toBe(3);
    expect([p.publishers, p.independentPublishers]).toEqual([0, 0]);
    expect(confidenceFrom(p).confidence).not.toBe("high");
  });
  it("multiple publications of the same known owner are one owner", () => {
    const p = profileOf([repo, raw, pages]);
    expect([p.publishers, p.independentPublishers]).toEqual([1, 0]);
    expect(confidenceFrom(p).confidence).toBe("moderate");
  });
  it("two genuinely distinct known owners, one independent, still reach high", () => {
    const p = profileOf([techradar, repo]);
    expect([p.publishers, p.independentPublishers]).toEqual([2, 1]);
    expect(confidenceFrom(p).confidence).toBe("high");
  });
  it("URL-less evidence is not a distinct owner either", () => {
    const user = { ...at("U4", "https://x.example/", "user_input"), url: null };
    expect(profileOf([techradar, user]).publishers).toBe(1);
  });
  it("finding assessment reports identified owners only and keeps unknown-owner excerpts", () => {
    const items = [{ ...techradar, passage: "Automation Desk generates PDF certificates for every recipient." }, { ...medium, passage: "Automation Desk sends each certificate through Gmail." }];
    const run = { ...miniRun(items), input: SUBJECT } as unknown as Run;
    const a = assessFinding(finding("Automation Desk generates PDF certificates for every recipient, and it sends each certificate through Gmail.", ["K1", "U1"]), { run, registry: new EvidenceRegistry(items) });
    expect(a.status).toBe("supported"); // the unknown-owner excerpt still supports its clause
    expect(a.detail).toMatch(/1 distinct owner\(s\), 1 independent; 1 excerpt\(s\) of unknown ownership/);
  });
});

/* ---- Release blocker P1-02: denying one component never implies support for another ---- */
describe("P1-02 compound negation is negative evidence, never affirmative support", () => {
  const D1 = dim("D1", "Roster import and data mapping", "Products should accept recipient data in batches and map roster fields reliably to certificate and email content.");
  const DENY = "The app does not provide data mapping.";
  const ROSTER = "Acme imports a roster of recipients from CSV files.";
  const FULL = "Acme imports your recipient roster and maps the data in each column to certificate fields.";
  const cellFor = (supporting: string[], negating: string[]) => {
    const verdicts: string[] = [];
    const c = cellFromQuotes({
      entityId: "product", dimension: D1, page: [...supporting, ...negating].join("\n"), supporting, negating, sourceType: "product_site" as never, subjectName: "Acme", otherEntityNames: [],
      addEvidence: (_l, r) => { verdicts.push(r.verdict); return `N${++n}`; },
    }).cell;
    return { c, verdicts };
  };
  it("the reproduced denial is classified as a component denial, not as limited support", () => {
    const r = classifyRelation({ passage: DENY, dimension: D1, subjectName: "Acme", otherEntityNames: [], claimedPolarity: "negate" });
    expect(r.verdict).toBe("denies_component");
    expect(r.reasons[0]).toMatch(/"data mapping"/);
  });
  it("negative-only: preserved as limiting evidence, no affirmative status", () => {
    const { c, verdicts } = cellFor([], [DENY]);
    expect(verdicts).toEqual(["denies_component"]);
    expect(c.status).toBe("unknown");
    expect(c.evidenceIds).toHaveLength(1);
    expect(c.limitingEvidenceIds).toEqual(c.evidenceIds);
    expect(c.supportingEvidenceIds).toEqual([]);
    expect(c.note).toMatch(/denies part/);
  });
  it("affirmative-only: legitimate partial support is unchanged", () => {
    const { c } = cellFor([ROSTER], []);
    expect(c.status).toBe("partial");
    expect(c.partialBasis).toBe("incomplete_evidence");
    expect(cellFor([FULL], []).c.status).toBe("claimed");
  });
  it("mixed: affirmative evidence for one component plus a denial of another is a stated limit", () => {
    const { c } = cellFor([ROSTER], [DENY]);
    expect(c.status).toBe("partial");
    expect(c.partialBasis).toBe("limited");
    expect(c.supportingEvidenceIds).toHaveLength(1);
    expect(c.limitingEvidenceIds).toHaveLength(1);
  });
  it("contradictory: full support and a component denial are disputed", () => {
    expect(cellFor([FULL], [DENY]).c.status).toBe("disputed");
  });
  it("boundaries: a retired component is a component denial; denying the whole capability is still absence; affirmed limits stay limited", () => {
    const rel = (passage: string, claimedPolarity: "support" | "negate") => classifyRelation({ passage, dimension: D1, subjectName: "Acme", otherEntityNames: [], claimedPolarity }).verdict;
    expect(rel("Data mapping was discontinued in 2025.", "negate")).toBe("denies_component");
    expect(rel("The app does not support roster import or data mapping.", "negate")).toBe("negates");
    expect(cellFor([], ["The app does not support roster import or data mapping."]).c.status).toBe("absent");
    expect(rel("Acme imports rosters and maps the data to certificate fields, up to 500 rows per import.", "support")).not.toBe("denies_component");
  });
  it("unknown: no evidence stays unknown", () => {
    expect(cellFor([], []).c.status).toBe("unknown");
  });
  it("status rules", () => {
    expect(statusFromVerdicts(["denies_component"], false)).toBe("unknown");
    expect(statusFromVerdicts(["denies_component", "negates"], false)).toBe("absent");
    expect(statusFromVerdicts(["denies_component", "supports"], false)).toBe("disputed");
    expect(statusFromVerdicts(["denies_component", "incomplete"], false)).toBe("partial");
    expect(partialBasis(["denies_component", "incomplete"])).toBe("limited");
  });
});

/* ---- Release blocker P1-02 (remaining): polarity-aware verification and recommendations ---- */
describe("P1-02 polarity: verification and synthesized recommendations respect denials", () => {
  const D1 = dim("D1", "Roster import and data mapping", "Products should accept recipient data in batches and map roster fields reliably to certificate and email content.");
  const own = (id: string, passage: string, verdict?: NonNullable<Evidence["relation"]>["verdict"]) =>
    ev(id, passage, verdict ? { relation: { dimensionId: "D1", verdict, reasons: [] } } : {});
  const runOf = (items: Evidence[], matrix: Run["matrix"] = []) =>
    ({ input: { name: "Acme", stage: "existing", constraints: "", objectives: "", description: "", audience: "" }, competitors: [{ id: "C1", name: "Rival", investigation: "investigated" }],
      dimensions: [D1], matrix, findings: [], evidence: items, recommendations: [] }) as unknown as Run;
  const verifyOf = (statement: string, items: Evidence[], kind: Finding["kind"] = "strength", matrix: Run["matrix"] = []) =>
    assessFinding(finding(statement, items.map((e) => e.id), kind), { run: runOf(items, matrix), registry: new EvidenceRegistry(items) });
  const DENIAL = "The app does not provide data mapping.";

  describe("finding verification", () => {
    it("the auditor's scenario: an affirmative finding citing the denial is contradicted, not supported", () => {
      const r = verifyOf("Acme provides data mapping.", [own("V1", DENIAL, "denies_component")]);
      expect(r.status).toBe("contradicted");
      expect(r.classification).toBe("contradictory");
    });
    it("a denial supports a finding that states the gap (the cross-check no longer calls it missing evidence)", () => {
      const cell = { entityId: "product", dimensionId: "D1", status: "unknown", evidenceIds: ["V1"], supportingEvidenceIds: [], limitingEvidenceIds: ["V1"], note: "" } as unknown as Run["matrix"][number];
      expect(verifyOf("Acme does not provide data mapping.", [own("V1", DENIAL, "denies_component")], "weakness", [cell]).status).toBe("supported");
    });
    it("affirmative support still supports", () => {
      expect(verifyOf("Acme maps roster data to certificate fields.", [own("V2", "Acme maps roster data to certificate fields automatically.", "supports")]).status).toBe("supported");
    });
    it("mixed passage: the affirmed part is supported, the denied part is contradicted", () => {
      const mixed = own("V3", "Acme imports roster files from CSV, but it does not provide data mapping.");
      expect(verifyOf("Acme imports roster files from CSV.", [mixed]).status).toBe("supported");
      expect(verifyOf("Acme provides data mapping.", [mixed]).status).toBe("contradicted");
    });
    it("contradictory evidence: one passage affirms and another denies the same claim", () => {
      const r = verifyOf("Acme provides data mapping.", [own("V4", "Acme provides data mapping for every template."), own("V5", DENIAL)]);
      expect(r.status).toBe("partially_supported");
      expect(r.classification).toBe("contradictory");
    });
    it("ambiguous statements do not support; conditional statements do", () => {
      expect(verifyOf("Acme provides data mapping.", [own("V6", "It is unclear whether Acme provides data mapping.")]).status).not.toBe("supported");
      expect(verifyOf("Acme provides data mapping.", [own("V7", "Acme provides data mapping on the Pro plan.", "conditional")]).status).toBe("supported");
    });
    it.each([
      "Data mapping isn't available in Acme.",
      "Acme lacks data mapping.",
      "Acme has no data mapping.",
      "Data mapping was discontinued in Acme last year.",
      "Acme never provides data mapping.",
      "Data mapping is unsupported in Acme.",
    ])("negation variant '%s' contradicts an affirmative finding", (passage) => {
      expect(verifyOf("Acme provides data mapping.", [own("V8", passage)]).status).toBe("contradicted");
    });
    it.each([
      "No account is required. Acme maps roster data to certificate fields.",
      "Acme does not require an account and maps roster data to certificate fields.",
    ])("an unrelated negative ('%s') does not flip support", (passage) => {
      expect(verifyOf("Acme maps roster data to certificate fields.", [own("V9", passage)]).status).toBe("supported");
    });
  });

  describe("independent retrieval", () => {
    const o = (url: string, status: "supported" | "partially_supported" | "unsupported" | "contradicted" | "failed", support = 0.8) => ({ url, status, support, evidenceId: status === "failed" ? null : `R-${url}`, cached: false });
    it("a retrieved page that states the opposite contradicts the finding; with another supporting page it is only partial", () => {
      expect(aggregateRetrieval([o("https://a.example/", "contradicted")]).status).toBe("contradicted");
      expect(aggregateRetrieval([o("https://a.example/", "contradicted"), o("https://b.example/", "supported")]).status).toBe("partially_supported");
      expect(aggregateRetrieval([o("https://b.example/", "supported"), o("https://a.example/", "contradicted")]).status).toBe("partially_supported"); // order-independent
      expect(aggregateRetrieval([o("https://b.example/", "supported"), o("https://c.example/", "failed")]).status).toBe("supported");
    });
    it("the polarity relation used by both verification paths", () => {
      expect(polarityRelation(claimPolarity("Acme provides data mapping."), polarityToward(DENIAL, "Acme provides data mapping.", ["Acme"]))).toBe("opposes");
      expect(polarityRelation(claimPolarity("Acme lacks data mapping."), polarityToward(DENIAL, "Acme lacks data mapping.", ["Acme"]))).toBe("agrees");
      expect(polarityRelation(claimPolarity("Acme provides data mapping."), polarityToward("It is unclear whether Acme provides data mapping.", "Acme provides data mapping.", ["Acme"]))).toBe("weak");
      expect(claimPolarity("It is not yet established whether Acme lacks data mapping.")).toBe("affirmative"); // hedged, not an absence claim
    });
  });

  describe("matrix relation (shared interpretation)", () => {
    const negate = (passage: string) => classifyRelation({ passage, dimension: D1, subjectName: "Acme", otherEntityNames: [], claimedPolarity: "negate" }).verdict;
    it("an unrelated negative returned as a non-support quote is not a denial of the capability", () => {
      expect(negate("No account is required; Acme maps roster data to certificate fields.")).toBe("polarity_unclear");
    });
    it("the denial and the whole-capability denial keep their verdicts", () => {
      expect(negate(DENIAL)).toBe("denies_component");
      expect(negate("Acme does not support roster import or data mapping.")).toBe("negates");
      expect(negate("Acme imports roster files, but it does not provide data mapping.")).toBe("denies_component");
    });
  });

  describe("synthesized recommendations that presume an existing capability", () => {
    const synth = (category: string, title: string, items: Evidence[], matrix: Run["matrix"] = []) => {
      const run = runOf(items, matrix);
      const rec = { title, category, problem: title, rationale: "r", expectedValue: "v", effort: "M", impact: "medium", risks: "", dependencies: [], invalidatedIf: [], implementationDirection: "Extend it.", acceptanceCriteria: ["Done."], nonGoals: [], evidenceIds: items.map((e) => e.id) };
      return synthesisRecommendations({ run, registry: new EvidenceRegistry(items) } as never, [rec as never]).drafts[0]!;
    };
    it("the auditor's scenario: IMPROVE citing the denial is downgraded to INVESTIGATE", () => {
      const d = synth("IMPROVE", "Improve data mapping", [own("S1", DENIAL, "denies_component")]);
      expect(d.category).toBe("INVESTIGATE");
      expect(d.originalProposal?.category).toBe("IMPROVE");
      expect(d.downgradeNote).toMatch(/does not have|denies/);
    });
    it("legitimate affirmative recommendations are preserved", () => {
      expect(synth("IMPROVE", "Improve data mapping", [own("S2", "Acme maps roster data to certificate fields.", "supports")]).category).toBe("IMPROVE");
      expect(synth("PRESERVE", "Preserve data mapping", [own("S3", "Acme provides data mapping on the Pro plan.", "conditional")]).category).toBe("PRESERVE");
      expect(synth("IMPROVE", "Improve data mapping", [own("S4", "Acme imports roster files, but data mapping is limited to ten columns.", "limited")]).category).toBe("IMPROVE");
    });
    it("only competitor evidence cannot justify improving the product's own capability", () => {
      const rival = ev("S5", "Rival maps roster data to certificate fields.", { subject: "Rival", subjectKind: "competitor", url: "https://rival.example/x", publisher: "rival.example", relation: { dimensionId: "D1", verdict: "supports", reasons: [] } });
      expect(synth("IMPROVE", "Improve data mapping", [rival]).category).toBe("INVESTIGATE");
    });
    it("contradictory or ambiguous own evidence is downgraded", () => {
      expect(synth("IMPROVE", "Improve data mapping", [own("S6", "Acme provides data mapping for every template.", "supports"), own("S7", DENIAL, "denies_component")]).category).toBe("INVESTIGATE");
      expect(synth("MODIFY", "Modify data mapping", [own("S8", "It is unclear whether Acme provides data mapping.", "polarity_unclear")]).category).toBe("INVESTIGATE");
    });
    it("a matrix cell showing the capability absent or disputed overrides a presumption", () => {
      const cell = (status: string) => [{ entityId: "product", dimensionId: "D1", status, evidenceIds: [], note: "" }] as unknown as Run["matrix"];
      expect(synth("IMPROVE", "Improve roster import and data mapping", [own("S9", "Acme maps roster data to certificate fields.", "supports")], cell("absent")).category).toBe("INVESTIGATE");
    });
    it("ADD and INVESTIGATE proposals are not subject to the presumption check", () => {
      expect(synth("ADD", "Add data mapping", [own("S10", DENIAL, "denies_component")]).category).toBe("ADD");
    });
  });
});


/* ---- P1-02 invariant at the verification layer: generic vocabulary and other components never verify a claim ---- */
describe("verification counts only distinctive terms, all of them for full support", () => {
  const owned = (id: string, passage: string) => ev(id, passage, { relation: null });
  const statusOf = (claim: string, passage: string) => {
    const e = owned("G1", passage);
    return assessFinding(finding(claim, ["G1"]), { run: miniRun([e]), registry: new EvidenceRegistry([e]) }).status;
  };
  it.each([
    ["The app provides data mapping.", "The app imports roster data from CSV.", "unsupported"],
    ["Acme provides data mapping.", "Acme provides data import from CSV files.", "unsupported"],
    // Finding statuses use the existing threshold (half of the distinctive terms). They can only lower confidence, never authorize:
    // the final-boundary invariant still refuses "Improve email delivery tracking" on this passage (pipeline.test.ts).
    ["Acme tracks email delivery.", "Acme sends each certificate by email.", "supported"],
    ["Acme provides data mapping.", "The app imports roster data from CSV, but the app does not provide data mapping.", "contradicted"],
    ["Acme provides data mapping.", "The app does not provide data mapping, but the app imports roster data from CSV.", "contradicted"],
    ["Acme maps roster data to certificate fields.", "Acme maps roster data to certificate fields automatically.", "supported"],
    ["Acme imports roster data from CSV.", "The app imports roster data from CSV, but the app does not provide data mapping.", "supported"],
  ])("'%s' ⇐ '%s' → %s", (claim, passage, expected) => {
    expect(statusOf(claim, passage)).toBe(expected);
  });
  it("distinctive support ignores generic words and entity names", () => {
    expect(distinctiveSupport("The app provides data mapping.", "The app imports roster data.", ["Acme"])).toBe(0);
    expect(distinctiveSupport("Acme maps roster fields.", "Roster fields are mapped automatically.", ["Acme"])).toBe(1);
  });
});


/* ---- release audit: a different quantity never verifies a claim ---- */
describe("quantity conflicts in finding verification", () => {
  const owned = (id: string, passage: string) => ev(id, passage, { relation: null });
  const statusOf = (claim: string, passages: string[]) => {
    const es = passages.map((p, k) => owned(`Q${k + 1}`, p));
    return assessFinding(finding(claim, es.map((e) => e.id)), { run: miniRun(es), registry: new EvidenceRegistry(es) }).status;
  };
  it.each([
    ["Acme imports up to 500 rows per roster.", ["Acme imports up to 10 rows per roster."]],
    ["Acme sends 500 emails per day.", ["Acme sends 50 emails per day through Gmail."]],
    ["Acme supports 1,000 recipients per batch.", ["Acme supports 100 recipients per batch."]],
  ])("'%s' ⇐ %j is never supported", (claim, passages) => {
    expect(statusOf(claim, passages)).not.toBe("supported");
    expect(statusOf(claim, passages)).not.toBe("partially_supported");
  });
  it("matching quantities still verify; a passage without any quantity is not treated as a conflict", () => {
    expect(statusOf("Acme imports up to 500 rows per roster.", ["Acme imports up to 500 rows per roster."])).toBe("supported");
    expect(statusOf("Acme supports 1,000 recipients per batch.", ["Acme supports 1000 recipients per batch."])).toBe("supported");
    expect(statusOf("Acme imports up to 500 rows per roster.", ["Acme imports rows per roster from CSV."])).not.toBe("contradicted");
  });
  it("quantityRelation is conservative", () => {
    expect(quantityRelation("up to 500 rows", "up to 10 rows")).toBe("conflict");
    expect(quantityRelation("up to 500 rows", "imports rows")).toBe("none");
    expect(quantityRelation("imports rows", "up to 10 rows")).toBe("none");
    expect(quantityRelation("1,000 rows.", "1000 rows")).toBe("match");
  });
});
