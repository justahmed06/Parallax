import type { Evidence, Finding, SourceRole, VerificationSummary } from "../../shared/schemas.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
import type { InvestigationStats } from "./investigate.js";
import { classificationForRole, isIndependentSource, knownOwnerKey, ownerKey, pageRecord, publisherOf, redactDiagnostic, retrievalProblem, roleFor, roleLimitation, runOwners, type PageRecord } from "./provenance.js";
import { distinctiveSupport, evidencePolarity, quantityRelation, pageText, polarityToward, type Polarity } from "./semantics.js";
import { cleanText, contentTokens, normalizeForMatch, normalizeName, termSupport } from "./text.js";
import { scrapePage } from "./understand.js";

const GROUNDED = new Set<Evidence["grounding"]>(["verbatim", "near_verbatim", "listing", "user_supplied"]);
/** Statements that assert a capability is missing (not merely unestablished). */
export const ABSENCE_ASSERTION = /\b(lacks?|lacking|missing|absent|has no|have no|offers no|provides no|no support for|without (?:any |a |an )?\w+|does(?: not|n'?t) (?:support|offer|provide|include|allow|have)|cannot|can'?t|unable to)\b/i;
/** Hedged statements about missing evidence must not be read as absence claims. */
export const HEDGED = /\b(not (?:yet )?(?:established|confirmed|verified|documented|clear)|does(?: not|n'?t) (?:establish|confirm|show|state|mean)|unclear|unknown|no evidence|not mentioned|whether)\b/i;
/** A clause is supported when ONE passage shares at least this share of its key terms. */
export const CLAUSE_THRESHOLD = 0.5;
export const CLAUSE_PARTIAL_THRESHOLD = 0.3;
export const RETRIEVAL_THRESHOLD = CLAUSE_THRESHOLD;
export const RETRIEVAL_PARTIAL_THRESHOLD = CLAUSE_PARTIAL_THRESHOLD;
const MAX_INDEPENDENT_RETRIEVALS = 3;
const COMPARATIVE = new Set<Finding["kind"]>(["competitive_advantage", "competitor_advantage", "competitor_shortcoming"]);
/** Roles that can never fully support a claim on their own. */
const WEAK_ROLES = new Set<SourceRole>(["search_listing", "user_input"]);
const SELF_PUBLISHED = new Set<SourceRole>(["vendor_marketing", "vendor_about_other", "marketplace_listing", "self_documentation"]);

/** Best-matching passage (window of up to 3 consecutive sentences) in a page for a statement. */
export function bestPassage(statement: string, page: string): { passage: string; support: number } {
  const sentences = page
    .split(/(?<=[.!?])\s+|\n+/)
    .map((raw) => cleanText(raw, 400))
    .filter((t) => t.length >= 20);
  let best = { passage: "", support: 0 };
  for (let i = 0; i < sentences.length; i++) {
    for (let w = 1; w <= 3 && i + w <= sentences.length; w++) {
      const passage = sentences.slice(i, i + w).join(" ");
      if (passage.length < 30) continue;
      const support = termSupport(statement, passage);
      if (support > best.support + 0.001) best = { passage: cleanText(passage, 600), support };
    }
  }
  return best;
}

/** Split a claim into independently checkable clauses. */
export function clausesOf(statement: string): string[] {
  const parts = statement
    .split(/;|\.\s+|,\s*(?:and|but|while|whereas|although)\s+|\s+(?:but|while|whereas|although|and also)\s+|,\s*(?=which\b)/i)
    .map((s) => s.trim())
    .filter((s) => contentTokens(s).length >= 2);
  return parts.length ? parts : [statement];
}

type ClauseCheck = NonNullable<Finding["assessment"]>["clauses"][number];

/** Is a claim (or clause) an assertion that something is missing? Hedged wording is not. */
export const claimPolarity = (text: string, ignore: readonly string[] = []): "affirmative" | "negative" =>
  !HEDGED.test(text) && (ABSENCE_ASSERTION.test(text) || polarityToward(text, text, ignore) === "negative") ? "negative" : "affirmative";
/** How a passage's polarity toward a clause relates to the clause's own polarity (P1-02). */
export function polarityRelation(clause: "affirmative" | "negative", passage: Polarity): "agrees" | "opposes" | "weak" {
  if (passage === "mixed" || passage === "unclear") return "weak";
  if (clause === "negative") return passage === "negative" ? "agrees" : passage === "affirmative" ? "opposes" : "weak";
  return passage === "negative" ? "opposes" : "agrees";
}

/**
 * Each clause must be supported by a single passage; overlap is never pooled across passages. Order-independent. Polarity-aware:
 * a passage that denies what the clause affirms (or affirms what it denies) cannot support it and is reported as contradicting
 * it; hedged or mixed passages can support a clause only partially. Polarity uses the shared interpretation (evidencePolarity).
 */
export function checkClauses(statement: string, passages: { id: string; passage: string; relation?: { verdict: string } | null }[], ignore: readonly string[] = []): ClauseCheck[] {
  const sorted = [...passages].sort((a, b) => a.id.localeCompare(b.id));
  return clausesOf(statement).map((text) => {
    const cp = claimPolarity(text, ignore);
    const best = { id: null as string | null, support: 0 };
    const weak = { id: null as string | null, support: 0 };
    const opposing = { id: null as string | null, support: 0 };
    for (const p of sorted) {
      // Only distinctive terms count: shared generic words ("app", "data", "provides") never support a clause (P1-02 invariant).
      const s = distinctiveSupport(text, p.passage, ignore);
      // A passage stating a different quantity (10 rows against a claimed 500) never supports the clause; it counts against it.
      const rel = quantityRelation(text, p.passage) === "conflict" ? "opposes" : polarityRelation(cp, evidencePolarity(p, text, ignore));
      const slot = rel === "agrees" ? best : rel === "weak" ? weak : opposing;
      if (s > slot.support + 1e-9) { slot.id = p.id; slot.support = s; }
    }
    const level = (s: number) => (s >= CLAUSE_THRESHOLD ? "supported" : s >= CLAUSE_PARTIAL_THRESHOLD ? "partially_supported" : "unsupported");
    const round = (s: number) => Math.round(s * 100) / 100;
    const contradicts = opposing.support >= CLAUSE_THRESHOLD;
    if (level(best.support) === "supported") {
      return { text: cleanText(text, 240), status: "supported", evidenceId: best.id, support: round(best.support), contradictedBy: contradicts ? opposing.id : null };
    }
    if (contradicts && best.support < CLAUSE_PARTIAL_THRESHOLD && weak.support < CLAUSE_PARTIAL_THRESHOLD) {
      return { text: cleanText(text, 240), status: "contradicted", evidenceId: opposing.id, support: round(opposing.support) };
    }
    const partial = best.support >= weak.support ? best : weak;
    const status = level(partial.support) === "unsupported" ? "unsupported" : "partially_supported";
    return { text: cleanText(text, 240), status, evidenceId: partial.id, support: round(partial.support), contradictedBy: contradicts ? opposing.id : null };
  });
}

export const roleOf = (e: Evidence): SourceRole =>
  e.sourceRole ?? (e.grounding === "listing" ? "search_listing" : e.provider === "user" ? "user_input" : e.grounding === "provider_attributed" ? "provider_citation"
    : e.sourceType === "repository" ? "self_documentation" : e.classification === "vendor_claim" ? "vendor_marketing" : "independent_coverage");

/** Assess one finding against the evidence it cites. Pure; no I/O. */
export function assessFinding(
  finding: Finding,
  ctx: Pick<RunContext, "run" | "registry">,
): Finding["verification"] & { classification: Finding["classification"]; assessment?: Finding["assessment"] } {
  const cited = finding.evidenceIds.map((id) => ctx.registry.get(id)).filter((e): e is Evidence => !!e);
  // A passage classified as being about another (or more than one) product cannot support a statement about this one.
  const grounded = cited.filter((e) => GROUNDED.has(e.grounding) && !(e.relation && (e.relation.verdict === "other_entity" || e.relation.verdict === "ambiguous_entity")));
  const providerOnly = cited.filter((e) => e.grounding === "provider_attributed");

  const { run } = ctx;
  if (finding.kind !== "unknown" && ABSENCE_ASSERTION.test(finding.statement) && !HEDGED.test(finding.statement)) {
    const entities = [{ id: "product", name: run.input.name }, ...run.competitors.map((c) => ({ id: c.id, name: c.name }))];
    const norm = normalizeForMatch(finding.statement);
    const entity = entities.find((e) => normalizeName(e.name).length >= 3 && norm.includes(e.name.toLowerCase()));
    const dim = run.dimensions
      .map((d) => ({ d, s: termSupport(d.name, finding.statement) }))
      .filter((x) => x.s >= 0.5)
      .sort((a, b) => b.s - a.s)[0]?.d;
    if (entity && dim) {
      const cell = run.matrix.find((m) => m.entityId === entity.id && m.dimensionId === dim.id);
      const evidenceGap = cell?.status === "partial" && cell.partialBasis === "incomplete_evidence";
      // A cell holding a stored denial (of the whole capability or a component) is not "missing evidence", and a partial cell that
      // is partial because of a denial does not contradict a gap claim: the clause check below decides against the denial itself.
      const denial = !!cell && cell.evidenceIds.some((id) => ["negates", "denies_component"].includes(ctx.registry.get(id)?.relation?.verdict ?? ""));
      if (denial && (cell!.status === "unknown" || cell!.status === "partial")) {
        // fall through to the clause-level check
      } else if (cell && !evidenceGap && ["confirmed", "claimed", "partial", "conditional"].includes(cell.status)) {
        return { status: "contradicted", method: "Matrix cross-check", detail: `Asserts a gap in "${dim.name}" for ${entity.name}, but evidence ${cell.evidenceIds.join(", ")} shows it ${cell.status}.`, classification: "contradictory" };
      }
      if (!denial && cell?.status === "disputed") {
        return { status: "partially_supported", method: "Matrix cross-check", detail: `Asserts a gap in "${dim.name}" for ${entity.name}; the source both describes and denies it (${cell.evidenceIds.join(", ")}).`, classification: "contradictory" };
      }
      if (denial && !grounded.length) {
        // The claim cites nothing, but the matrix holds the denial it describes: check the claim against that denial.
        for (const id of cell!.evidenceIds) {
          const e = ctx.registry.get(id);
          if (e && GROUNDED.has(e.grounding) && ["negates", "denies_component"].includes(e.relation?.verdict ?? "")) grounded.push(e);
        }
      } else if (!denial && cell && (cell.status === "unknown" || evidenceGap)) {
        return { status: "unsupported", method: "Matrix cross-check", detail: `Asserts absence of "${dim.name}" for ${entity.name}, but evidence is only missing — missing evidence is not proof of absence.`, classification: "assumption" };
      }
    }
  }

  if (grounded.length) {
    const names = [run.input.name, ...run.competitors.map((c) => c.name)];
    const clauses = checkClauses(finding.statement, grounded.map((e) => ({ id: e.id, passage: e.passage, relation: e.relation })), names);
    const used = grounded.filter((e) => clauses.some((c) => c.evidenceId === e.id && c.status !== "unsupported" && c.status !== "contradicted"));
    const contradicted = clauses.filter((c) => c.status === "contradicted");
    const conflicting = clauses.filter((c) => c.contradictedBy);
    // Only positively identified owners count (P1-01); unknown-owner excerpts still support clauses but are not owners.
    const publishers = new Set(used.map((e) => knownOwnerKey(e.url)).filter((k): k is string => !!k));
    const unknownOwners = used.filter((e) => !knownOwnerKey(e.url)).length;
    const owners = runOwners(run);
    const independent = new Set(used.filter((e) => (roleOf(e) === "independent_coverage" || roleOf(e) === "user_review") && isIndependentSource(e.url, owners)).map((e) => ownerKey(e.url)!));
    const roles = [...new Set(used.map(roleOf))].sort();
    const subjects = new Set(used.map((e) => e.subject));
    const limitations: string[] = [];
    let status: Finding["verification"]["status"] = clauses.every((c) => c.status === "supported")
      ? "supported"
      : clauses.some((c) => c.status === "supported" || c.status === "partially_supported")
        ? "partially_supported"
        : contradicted.length ? "contradicted" : "unsupported";
    if (status !== "contradicted" && contradicted.length) {
      status = status === "supported" ? "partially_supported" : status;
      limitations.push(`Cited evidence states the opposite of part of the claim (${contradicted.map((c) => c.evidenceId).join(", ")}).`);
    }
    if (status === "supported" && conflicting.length) {
      status = "partially_supported";
      limitations.push(`Cited passages conflict: ${conflicting.map((c) => `${c.evidenceId} supports a clause that ${c.contradictedBy} contradicts`).join("; ")}.`);
    }
    if (status === "supported" && used.every((e) => WEAK_ROLES.has(roleOf(e)))) {
      status = "partially_supported";
      limitations.push("Only search listings or your own statements support it; neither can confirm a claim on its own.");
    }
    if (status === "supported" && COMPARATIVE.has(finding.kind) && subjects.size < 2) {
      status = "partially_supported";
      limitations.push(`A comparative claim, but the supporting evidence describes only ${[...subjects][0] ?? "one side"}.`);
    }
    if (status === "supported" && used.every((e) => !!e.relation && ["incomplete", "instruction", "recommendation"].includes(e.relation.verdict))) {
      status = "partially_supported";
      limitations.push("The supporting passages are usage instructions, advice or cover only part of a capability; they do not establish a dedicated feature.");
    }
    if (publishers.size === 1 && used.length > 1) limitations.push("All supporting excerpts come from one owner: one source, not independent corroboration.");
    const selfOnly = used.length > 0 && used.every((e) => SELF_PUBLISHED.has(roleOf(e)));
    if (selfOnly) limitations.push("Supported only by self-published material (documentation or marketing); not independently tested.");
    const userOnly = used.length > 0 && used.every((e) => roleOf(e) === "user_input");
    const ok = clauses.filter((c) => c.status === "supported").length;
    const detail = `${status === "contradicted" ? "Cited evidence states the opposite of the claim. " : ""}${ok}/${clauses.length} clause(s) supported by a single cited passage; ${publishers.size} distinct owner(s), ${independent.size} independent${unknownOwners ? `; ${unknownOwners} excerpt(s) of unknown ownership (not counted as owners)` : ""}. ${limitations.join(" ")}`.trim();
    return {
      status,
      method: "Clause-level check against individual cited passages",
      detail: status === "unsupported" ? `Cited evidence does not support the claim's clauses. ${detail}` : detail,
      classification: status === "unsupported" ? "assumption" : contradicted.length || conflicting.length ? "contradictory" : userOnly ? "user_provided" : selfOnly && used.every((e) => roleOf(e) !== "self_documentation") ? "vendor_claim" : "inference",
      assessment: { clauses, independentPublishers: independent.size, sourceRoles: roles, limitations },
    };
  }
  if (providerOnly.length) {
    return { status: "provider_attributed", method: "Provider citation only", detail: "Supported only by sources the provider cited; Parallax has not inspected them.", classification: "inference" };
  }
  return { status: "unsupported", method: "Reference integrity", detail: "No valid evidence is cited. Treated as an unverified assumption.", classification: "assumption" };
}

export type RetrievalOutcome = { url: string; status: "supported" | "partially_supported" | "unsupported" | "contradicted" | "failed"; support: number; evidenceId: string | null; cached: boolean };
const RANK = { supported: 3, partially_supported: 2, unsupported: 1, contradicted: 1, failed: 0 } as const;

/**
 * Combine independent retrieval checks for one finding. The result does not depend on retrieval order. A page whose best passage
 * states the opposite of the claim makes the finding contradicted when nothing supports it, and only partially supported when
 * another page supports it (P1-02).
 */
export function aggregateRetrieval(outcomes: RetrievalOutcome[]): { status: "supported" | "partially_supported" | "unsupported" | "contradicted" | null; detail: string; evidenceIds: string[] } {
  const sorted = [...outcomes].sort((a, b) => a.url.localeCompare(b.url));
  const checked = sorted.filter((o) => o.status !== "failed");
  const best = checked.filter((o) => o.status !== "contradicted").reduce<RetrievalOutcome | null>((b, o) => (!b || RANK[o.status] > RANK[b.status] || (RANK[o.status] === RANK[b.status] && o.support > b.support) ? o : b), null);
  const contradicted = checked.some((o) => o.status === "contradicted");
  const bestStatus = best?.status as "supported" | "partially_supported" | "unsupported" | undefined;
  const status = contradicted
    ? bestStatus === "supported" || bestStatus === "partially_supported" ? "partially_supported" : "contradicted"
    : bestStatus ?? null;
  const parts = sorted.map((o) => `${o.url} → ${o.status.replace(/_/g, " ")}${o.status === "failed" ? "" : ` (${Math.round(o.support * 100)}% of key terms${o.cached ? ", page already retrieved" : ""})`}`);
  return {
    status,
    detail: `Independent retrieval of cited sources: ${parts.join("; ")}.`,
    evidenceIds: [...new Set(sorted.filter((o) => o.evidenceId && o.status !== "unsupported").map((o) => o.evidenceId!))].sort(),
  };
}

/** Stage E — Verify. */
export async function verify(ctx: RunContext, stats: InvestigationStats): Promise<void> {
  const { run, registry } = ctx;
  const summary: VerificationSummary = {
    referencesChecked: 0, invalidReferencesRemoved: 0, quotesChecked: stats.quotesChecked, quotesGrounded: stats.quotesGrounded,
    quotesUngrounded: stats.quotesChecked - stats.quotesGrounded, findingsSupported: 0, findingsPartial: 0, findingsProviderOnly: 0,
    findingsUnsupported: 0, contradictions: 0, sourcesIndependentlyRetrieved: 0, recommendationsDowngraded: 0,
    notes: [
      "Verification is mechanical: reference integrity, quote location in retrieved page text, per-passage relevance and polarity rules, clause-level lexical support and matrix cross-checks. It is not human fact-checking.",
      "Synthesis was produced by Olostep Answers; Parallax does not treat an AI reviewing AI output as independent verification.",
      "Multiple excerpts from one publisher count as one source.",
    ],
  };

  for (const f of run.findings) {
    summary.referencesChecked += f.evidenceIds.length;
    const v = registry.validate(f.evidenceIds);
    summary.invalidReferencesRemoved += v.removed;
    f.evidenceIds = v.valid;
  }
  for (const r of ctx.synthesisRecs) {
    summary.referencesChecked += r.evidenceIds.length;
    const v = registry.validate(r.evidenceIds);
    summary.invalidReferencesRemoved += v.removed;
    r.evidenceIds = v.valid;
  }
  for (const c of run.matrix) {
    summary.referencesChecked += c.evidenceIds.length;
    c.evidenceIds = registry.validate(c.evidenceIds).valid;
  }

  for (const f of run.findings) {
    const a = assessFinding(f, ctx);
    f.verification = { status: a.status, method: a.method, detail: a.detail };
    f.classification = a.classification;
    if (a.assessment) f.assessment = a.assessment;
  }

  // Independent retrieval of provider-attributed sources for the most important claims.
  const targets = new Map<string, { statements: { finding?: Finding; text: string }[]; evidence: Evidence[] }>();
  const addTarget = (url: string, text: string, ev: Evidence, finding?: Finding) => {
    const t = targets.get(url) ?? { statements: [], evidence: [] };
    t.statements.push({ text, ...(finding ? { finding } : {}) });
    if (!t.evidence.includes(ev)) t.evidence.push(ev);
    targets.set(url, t);
  };
  const priority = ["weakness", "competitor_advantage", "opportunity", "risk", "competitor_shortcoming", "strength"];
  const providerFindings = run.findings
    .filter((f) => f.verification.status === "provider_attributed")
    .sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind) || a.id.localeCompare(b.id));
  for (const f of providerFindings) {
    for (const id of f.evidenceIds) {
      const e = registry.get(id);
      if (e?.url && e.grounding === "provider_attributed") addTarget(e.url, f.statement, e, f);
    }
  }
  for (const e of registry.all().filter((e) => e.subjectKind === "market" && e.classification === "public_opinion" && e.grounding === "provider_attributed" && e.url)) {
    addTarget(e.url!, e.passage, e);
  }

  const entityUrls = [run.input.websiteUrl, run.input.repoUrl, ...run.competitors.map((c) => c.url)].filter((u): u is string => !!u);
  const entityNames = [run.input.name, ...run.competitors.map((c) => c.name)];
  const outcomes = new Map<Finding, RetrievalOutcome[]>();
  const record = (f: Finding | undefined, o: RetrievalOutcome) => {
    if (f) outcomes.set(f, [...(outcomes.get(f) ?? []), o]);
  };
  let retrieved = 0;
  let cacheChecks = 0;
  for (const [url, t] of [...targets].sort(([a], [b]) => a.localeCompare(b))) {
    const cachedPage = ctx.pages.get(url);
    if (!cachedPage && (retrieved >= MAX_INDEPENDENT_RETRIEVALS || !ctx.gateway.canAfford(1))) continue;
    try {
      let page: PageRecord;
      if (cachedPage) {
        cacheChecks++;
        ctx.progress("verify", `Checking a provider-cited source against the page already retrieved: ${url}`);
        page = cachedPage;
      } else {
        retrieved++;
        ctx.progress("verify", `Independently retrieving a cited source: ${url}`);
        const res = await scrapePage(ctx, url, "Verify: retrieve provider-cited source");
        const problem = retrievalProblem(res);
        if (problem) throw new Error(`Retrieval unusable: ${problem}`);
        page = pageRecord(url, res, pageText(res.markdown));
        ctx.pages.set(url, page);
        summary.sourcesIndependentlyRetrieved++;
      }
      const role = roleFor(url, null, entityUrls);
      for (const s of t.statements) {
        const best = bestPassage(s.text, page.markdown);
        const distinctive = distinctiveSupport(s.text, best.passage, entityNames);
        const lexical = distinctive >= RETRIEVAL_THRESHOLD ? "supported" : distinctive >= RETRIEVAL_PARTIAL_THRESHOLD ? "partially_supported" : "unsupported";
        // Polarity-aware (shared interpretation): a best passage that denies what the claim affirms contradicts it.
        const polarity = lexical === "unsupported" ? "agrees" : polarityRelation(claimPolarity(s.text, entityNames), polarityToward(best.passage, s.text, entityNames));
        const status: RetrievalOutcome["status"] = polarity === "opposes" ? (lexical === "supported" ? "contradicted" : "unsupported") : polarity === "weak" && lexical === "supported" ? "partially_supported" : lexical;
        let id: string | null = null;
        if (status !== "unsupported" && best.passage) {
          const passageNorm = normalizeForMatch(best.passage);
          const mentioned = entityNames.filter((n) => normalizeName(n).length >= 4 && passageNorm.includes(n.toLowerCase()));
          const cls = classificationForRole(role);
          id = registry.add({
            url, title: url, sourceType: "third_party_page", provider: "olostep.scrape",
            // The page's ORIGINAL retrieval time, even when the check reuses an earlier retrieval.
            retrievedAt: page.retrievedAt, passage: best.passage,
            subject: mentioned.length === 1 ? mentioned[0]! : "Market (no single subject)",
            subjectKind: mentioned.length === 1 ? (mentioned[0] === run.input.name ? "product" : "competitor") : "market",
            retrievalStatus: "retrieved", grounding: "verbatim", classification: cls === "user_provided" ? "third_party_claim" : cls,
            sourceRole: role, publisher: publisherOf(url), requestedUrl: url, providerReportedUrl: page.providerReportedUrl, providerResponseId: page.responseId,
            contentHash: page.text.hash, contentLength: page.text.text.length, quoteMatch: "normalized", quoteLocation: null, context: null, extractorText: null,
            publishedAt: null, lastUpdatedAt: null, relation: null,
            limitations: [
              roleLimitation(role),
              `Best passage for a provider citation; shares ${Math.round(best.support * 100)}% of the claim's key terms${status === "contradicted" ? " — but it states the opposite of the claim" : status === "partially_supported" ? " — the claim goes beyond what the page clearly states" : ""}.`,
              ...(cachedPage ? ["Checked against the page Parallax had already retrieved earlier in this run (original retrieval time kept)."] : []),
            ],
          });
        }
        record(s.finding, { url, status, support: best.support, evidenceId: id, cached: !!cachedPage });
      }
      for (const e of t.evidence) if (!e.limitations.some((l) => l.startsWith("Parallax later checked"))) e.limitations.push("Parallax later checked this URL during verification (see linked evidence).");
    } catch (err) {
      if (err instanceof CancelledError) throw err;
      ctx.warn(`Verification retrieval ${err instanceof BudgetExceededError ? "skipped (budget)" : "failed"} for ${url}: ${redactDiagnostic((err as Error).message)}`);
      for (const s of t.statements) record(s.finding, { url, status: "failed", support: 0, evidenceId: null, cached: false });
    }
  }
  for (const [f, list] of outcomes) {
    const agg = aggregateRetrieval(list);
    for (const id of agg.evidenceIds) if (!f.evidenceIds.includes(id)) f.evidenceIds.push(id);
    if (agg.status === null) {
      f.verification.detail += ` ${agg.detail}`;
      continue;
    }
    f.verification = { status: agg.status, method: "Independent retrieval + lexical and polarity check", detail: agg.detail };
    if (agg.status === "unsupported") f.classification = "assumption";
    if (agg.status === "contradicted" || list.some((o) => o.status === "contradicted")) f.classification = "contradictory";
  }
  if (cacheChecks) summary.notes.push(`${cacheChecks} provider-cited source(s) were checked against pages already retrieved in this run (no new request).`);

  for (const f of run.findings) {
    const s = f.verification.status;
    if (s === "supported") summary.findingsSupported++;
    else if (s === "partially_supported") summary.findingsPartial++;
    else if (s === "provider_attributed") summary.findingsProviderOnly++;
    else if (s === "contradicted") summary.contradictions++;
    else summary.findingsUnsupported++;
  }

  for (const cap of run.profile?.capabilities.filter((c) => c.origin === "user") ?? []) {
    const dim = run.dimensions.find((d) => termSupport(d.name, cap.name) >= 0.5);
    const cell = dim && run.matrix.find((m) => m.entityId === "product" && m.dimensionId === dim.id);
    if (cell?.status === "absent" || cell?.status === "disputed") {
      summary.contradictions++;
      summary.notes.push(`Contradiction: you list "${cap.name}", but retrieved product documentation ${cell.status === "absent" ? "states it is not supported" : "both describes and denies it"} (${cell.evidenceIds.join(", ")}).`);
    } else if (cell?.status === "unknown") {
      cell.note = `You state "${cap.name}"; not observed in retrieved sources.`;
    }
  }

  run.verification = summary;
  ctx.progress("verify", `Verified ${run.findings.length} finding(s): ${summary.findingsSupported} supported, ${summary.findingsPartial} partial, ${summary.findingsProviderOnly} provider-only, ${summary.findingsUnsupported} unsupported, ${summary.contradictions} contradicted.`);
}
