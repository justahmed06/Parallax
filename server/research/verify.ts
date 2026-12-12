import type { Evidence, Finding, VerificationSummary } from "../../shared/schemas.js";
import type { RunContext } from "./context.js";
import { BudgetExceededError, CancelledError } from "./gateway.js";
import type { InvestigationStats } from "./investigate.js";
import { cleanText, normalizeForMatch, normalizeName, termSupport } from "./text.js";
import { scrapePage } from "./understand.js";

const GROUNDED = new Set<Evidence["grounding"]>(["verbatim", "near_verbatim", "listing", "user_supplied"]);
/** Statements that assert a capability is missing (not merely unestablished). */
export const ABSENCE_ASSERTION = /\b(lacks?|lacking|missing|absent|has no|have no|offers no|provides no|no support for|without (?:any |a |an )?\w+|does(?: not|n'?t) (?:support|offer|provide|include|allow|have)|cannot|can'?t|unable to)\b/i;
/** Hedged statements about missing evidence must not be read as absence claims. */
export const HEDGED = /\b(not (?:yet )?(?:established|confirmed|verified|documented|clear)|does(?: not|n'?t) (?:establish|confirm|show|state|mean)|unclear|unknown|no evidence|not mentioned|whether)\b/i;
export const SUPPORT_THRESHOLD = 0.35;
export const RETRIEVAL_THRESHOLD = 0.5;
const MAX_INDEPENDENT_RETRIEVALS = 3;

export const RETRIEVAL_PARTIAL_THRESHOLD = 0.3;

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

/** Assess one finding against the evidence it cites. Pure; no I/O. */
export function assessFinding(finding: Finding, ctx: Pick<RunContext, "run" | "registry">): Finding["verification"] & { classification: Finding["classification"] } {
  const cited = finding.evidenceIds.map((id) => ctx.registry.get(id)).filter((e): e is Evidence => !!e);
  const grounded = cited.filter((e) => GROUNDED.has(e.grounding));
  const providerOnly = cited.filter((e) => e.grounding === "provider_attributed");

  // Unknown ≠ absent; and contradictions with the grounded matrix.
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
      if (cell && ["confirmed", "claimed"].includes(cell.status)) {
        return { status: "contradicted", method: "Matrix cross-check", detail: `Asserts a gap in "${dim.name}" for ${entity.name}, but grounded evidence ${cell.evidenceIds.join(", ")} shows it ${cell.status}.`, classification: "contradictory" };
      }
      if (cell && cell.status === "unknown") {
        return { status: "unsupported", method: "Matrix cross-check", detail: `Asserts absence of "${dim.name}" for ${entity.name}, but evidence is only missing — missing evidence is not proof of absence.`, classification: "assumption" };
      }
    }
  }

  if (grounded.length) {
    const support = termSupport(finding.statement, grounded.map((e) => e.passage).join(" "));
    const pct = Math.round(support * 100);
    if (support >= SUPPORT_THRESHOLD) {
      return { status: "supported", method: "Cited-evidence lexical check", detail: `${grounded.length} grounded source(s); ${pct}% of the statement's key terms appear in cited passages. Reasoned conclusion, not independently tested.`, classification: "inference" };
    }
    return { status: "partially_supported", method: "Cited-evidence lexical check", detail: `Cited grounded evidence is related but shares only ${pct}% of key terms; the conclusion goes beyond what the passages state.`, classification: "inference" };
  }
  if (providerOnly.length) {
    return { status: "provider_attributed", method: "Provider citation only", detail: "Supported only by sources the provider cited; Parallax has not inspected them.", classification: "inference" };
  }
  return { status: "unsupported", method: "Reference integrity", detail: "No valid evidence is cited. Treated as an unverified assumption.", classification: "assumption" };
}

/** Stage E — Verify. */
export async function verify(ctx: RunContext, stats: InvestigationStats): Promise<void> {
  const { run, registry } = ctx;
  const summary: VerificationSummary = {
    referencesChecked: 0, invalidReferencesRemoved: 0, quotesChecked: stats.quotesChecked, quotesGrounded: stats.quotesGrounded,
    quotesUngrounded: stats.quotesChecked - stats.quotesGrounded, findingsSupported: 0, findingsPartial: 0, findingsProviderOnly: 0,
    findingsUnsupported: 0, contradictions: 0, sourcesIndependentlyRetrieved: 0, recommendationsDowngraded: 0,
    notes: [
      "Verification is mechanical: reference integrity, quote location in retrieved page text, lexical support and matrix cross-checks. It is not human fact-checking.",
      "Synthesis was produced by Olostep Answers; Parallax does not treat an AI reviewing AI output as independent verification.",
    ],
  };

  // 1) Reference integrity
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

  // 2) First-pass assessment
  for (const f of run.findings) {
    const a = assessFinding(f, ctx);
    f.verification = { status: a.status, method: a.method, detail: a.detail };
    f.classification = a.classification;
  }

  // 3) Independent retrieval of provider-attributed sources for the most important claims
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
    .sort((a, b) => priority.indexOf(a.kind) - priority.indexOf(b.kind));
  for (const f of providerFindings) {
    for (const id of f.evidenceIds) {
      const e = registry.get(id);
      if (e?.url && e.grounding === "provider_attributed") addTarget(e.url, f.statement, e, f);
    }
  }
  for (const e of registry.all().filter((e) => e.subjectKind === "market" && e.classification === "public_opinion" && e.grounding === "provider_attributed" && e.url)) {
    addTarget(e.url!, e.passage, e);
  }

  let retrieved = 0;
  for (const [url, t] of targets) {
    const cached = ctx.pages.get(url);
    if (!cached && (retrieved >= MAX_INDEPENDENT_RETRIEVALS || !ctx.gateway.canAfford(1))) continue;
    try {
      let page: { markdown: string; title: string | null };
      if (cached) {
        ctx.progress("verify", `Checking a provider-cited source against the page already retrieved: ${url}`);
        page = { markdown: cached, title: null };
      } else {
        retrieved++;
        ctx.progress("verify", `Independently retrieving a cited source: ${url}`);
        page = await scrapePage(ctx, url, "Verify: retrieve provider-cited source");
        if (!page.markdown.trim()) throw new Error("No readable text");
        ctx.pages.set(url, page.markdown);
      }
      summary.sourcesIndependentlyRetrieved++;
      for (const s of t.statements) {
        const best = bestPassage(s.text, page.markdown);
        if (best.support >= RETRIEVAL_THRESHOLD) {
          const id = registry.add({
            url, title: page.title ?? url, sourceType: "third_party_page", provider: "olostep.scrape", retrievedAt: new Date().toISOString(),
            passage: best.passage, subject: t.evidence[0]?.subject ?? run.input.name, subjectKind: t.evidence[0]?.subjectKind ?? "market",
            retrievalStatus: "retrieved", grounding: "verbatim", classification: t.evidence[0]?.classification === "public_opinion" ? "public_opinion" : "observed",
            limitations: [`Independently retrieved to check a provider citation; best passage shares ${Math.round(best.support * 100)}% of the claim's key terms.`],
          });
          if (s.finding) {
            s.finding.evidenceIds.push(id);
            s.finding.verification = { status: "supported", method: "Independent retrieval + lexical check", detail: `Source retrieved by Parallax; passage ${id} shares ${Math.round(best.support * 100)}% of key terms.` };
          }
        } else if (s.finding && best.support >= RETRIEVAL_PARTIAL_THRESHOLD) {
          const id = registry.add({
            url, title: page.title ?? url, sourceType: "third_party_page", provider: "olostep.scrape", retrievedAt: new Date().toISOString(),
            passage: best.passage, subject: t.evidence[0]?.subject ?? run.input.name, subjectKind: t.evidence[0]?.subjectKind ?? "market",
            retrievalStatus: "retrieved", grounding: "verbatim", classification: "observed",
            limitations: [`Closest passage in the independently retrieved source; shares only ${Math.round(best.support * 100)}% of the claim's key terms.`],
          });
          s.finding.evidenceIds.push(id);
          s.finding.verification = { status: "partially_supported", method: "Independent retrieval + lexical check", detail: `Source retrieved by Parallax; closest passage ${id} shares ${Math.round(best.support * 100)}% of key terms — the claim goes beyond what the page clearly states.` };
        } else if (s.finding) {
          s.finding.verification = { status: "unsupported", method: "Independent retrieval + lexical check", detail: `Cited source was retrieved but its closest passage shares only ${Math.round(best.support * 100)}% of the claim's key terms.` };
          s.finding.classification = "assumption";
        }
      }
      for (const e of t.evidence) e.limitations.push("Parallax later retrieved this URL during verification (see linked evidence).");
    } catch (err) {
      if (err instanceof CancelledError) throw err;
      ctx.warn(`Verification retrieval ${err instanceof BudgetExceededError ? "skipped (budget)" : "failed"} for ${url}: ${(err as Error).message}`);
      for (const s of t.statements) if (s.finding) s.finding.verification.detail += " Independent retrieval failed.";
    }
  }

  for (const f of run.findings) {
    const s = f.verification.status;
    if (s === "supported") summary.findingsSupported++;
    else if (s === "partially_supported") summary.findingsPartial++;
    else if (s === "provider_attributed") summary.findingsProviderOnly++;
    else if (s === "contradicted") summary.contradictions++;
    else summary.findingsUnsupported++;
  }

  // Matrix contradiction: user says implemented, page explicitly says not supported.
  for (const cap of run.profile?.capabilities.filter((c) => c.origin === "user") ?? []) {
    const dim = run.dimensions.find((d) => termSupport(d.name, cap.name) >= 0.5);
    const cell = dim && run.matrix.find((m) => m.entityId === "product" && m.dimensionId === dim.id);
    if (cell?.status === "absent") {
      summary.contradictions++;
      summary.notes.push(`Contradiction: the user lists "${cap.name}", but retrieved product documentation states it is not supported (${cell.evidenceIds.join(", ")}).`);
    } else if (cell?.status === "unknown") {
      cell.note = `User states "${cap.name}"; not observed in retrieved sources.`;
    }
  }

  run.verification = summary;
  ctx.progress("verify", `Verified ${run.findings.length} finding(s): ${summary.findingsSupported} supported, ${summary.findingsPartial} partial, ${summary.findingsProviderOnly} provider-only, ${summary.findingsUnsupported} unsupported, ${summary.contradictions} contradicted.`);
}
