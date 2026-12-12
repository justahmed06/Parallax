import { DecisionCategory, type Dimension, type Evidence, type Recommendation } from "../../shared/schemas.js";
import type { RunContext, SynthesisRec } from "../research/context.js";
import { isIndependentSource, knownOwnerKey, ownerKey, runOwners } from "../research/provenance.js";
import { evidencePolarity } from "../research/semantics.js";
import { contentTokens, termSupport } from "../research/text.js";
import { roleOf } from "../research/verify.js";
import { computeScore, confidenceFrom, priorityOf, type EvidenceProfile } from "./scoring.js";

const GROUNDED = new Set<Evidence["grounding"]>(["verbatim", "near_verbatim", "listing", "user_supplied"]);
const POSITIVE = new Set(["confirmed", "claimed"]);
const MAX_RECOMMENDATIONS = 8;

type Draft = Omit<Recommendation, "id" | "priority" | "score" | "confidence" | "review"> & {
  impact: number; relevance: number; risk: number; basis: { relevance: string; impact: string; effort: string; risk: string };
};

/** Passages whose relation to a capability was not counted (wrong entity, unrelated, advice, polarity unclear) cannot ground a decision. */
const NOT_COUNTED = new Set(["other_entity", "ambiguous_entity", "unrelated", "recommendation", "polarity_unclear"]);
const PARTIAL_ONLY = new Set(["incomplete", "instruction"]);
const usable = (e: Evidence) => GROUNDED.has(e.grounding) && !(e.relation && NOT_COUNTED.has(e.relation.verdict));

function countGrounding(ctx: Pick<RunContext, "registry">, ids: string[]) {
  const ev = ids.map((id) => ctx.registry.get(id)).filter((e): e is Evidence => !!e);
  return { grounded: ev.filter(usable).length, providerOnly: ev.filter((e) => e.grounding === "provider_attributed").length };
}

const INDEPENDENT = new Set(["independent_coverage", "user_review"]);
/** Categories that presume the product already has the capability they act on. */
const PRESUMES_CAPABILITY = new Set<string>(["IMPROVE", "PRESERVE", "MODIFY", "REMOVE"]);

/**
 * What the product's own grounded evidence says about a capability, using the shared interpretation (evidencePolarity) that the
 * matrix and verification also use. A passage that affirms part and denies part ("mixed") affirms the capability with a limit.
 */
function ownCapabilityEvidence(ctx: Pick<RunContext, "registry" | "run">, ids: string[], target: string) {
  const names = [ctx.run.input.name, ...ctx.run.competitors.map((c) => c.name)];
  const own = ids
    .map((id) => ctx.registry.get(id))
    .filter((e): e is Evidence => !!e && GROUNDED.has(e.grounding) && e.subject === ctx.run.input.name);
  const polarities = own.map((e) => evidencePolarity(e, target, names));
  return {
    affirmed: polarities.some((p) => p === "affirmative" || p === "mixed"),
    denied: polarities.includes("negative"),
    unclear: polarities.includes("unclear"),
    count: own.length,
  };
}

/** Evidence strength for a set of cited IDs, including verdicts of findings and cells that rely on the same evidence. */
export function evidenceProfile(ctx: Pick<RunContext, "registry" | "run">, ids: string[]): EvidenceProfile {
  const ev = ids.map((id) => ctx.registry.get(id)).filter((e): e is Evidence => !!e);
  const grounded = ev.filter(usable);
  // Publishers are counted by positively identified owner, not hostname: a repository and its Pages site are one publisher
  // (OMEGA-02). Excerpts whose owner is unknown (shared hosts, marketplaces, no URL) stay evidence but are never counted as an owner.
  const pubs = new Set(grounded.map((e) => knownOwnerKey(e.url)).filter((k): k is string => !!k));
  const unknownOwnerExcerpts = grounded.filter((e) => !knownOwnerKey(e.url)).length;
  const owners = runOwners(ctx.run);
  const indep = new Set(grounded.filter((e) => INDEPENDENT.has(roleOf(e)) && isIndependentSource(e.url, owners)).map((e) => ownerKey(e.url)!));
  const idSet = new Set(ids);
  const linked = ctx.run.findings.filter((f) => f.evidenceIds.some((id) => idSet.has(id)));
  return {
    grounded: grounded.length,
    providerOnly: ev.filter((e) => e.grounding === "provider_attributed").length,
    publishers: pubs.size,
    independentPublishers: indep.size,
    unknownOwnerExcerpts,
    weakOnly: grounded.length > 0 && grounded.every((e) => ["search_listing", "user_input"].includes(roleOf(e))),
    partialOnly: grounded.length > 0 && grounded.every((e) => !!e.relation && PARTIAL_ONLY.has(e.relation.verdict)),
    contradicted: linked.some((f) => f.verification.status === "contradicted"),
    disputed: ctx.run.matrix.some((c) => c.status === "disputed" && c.evidenceIds.some((id) => idSet.has(id))),
    linkedPartial: linked.some((f) => f.verification.status === "partially_supported"),
    linkedUnsupported: linked.some((f) => f.verification.status === "unsupported"),
  };
}

/** Investigation-only scope for a proposal that lacks support. Nothing from the original proposal's implementation survives. */
export function investigationScope(subject: string): Pick<Recommendation, "implementationDirection" | "acceptanceCriteria" | "nonGoals" | "effort"> {
  return {
    implementationDirection: `Investigation only — do not implement. Establish whether the premise holds: ${subject} Gather direct evidence (product documentation, code references, user feedback or measurements) and record a decision to proceed, defer or reject.`,
    acceptanceCriteria: [
      "A written finding states whether the premise holds, with references to the evidence examined.",
      "A recorded decision: propose a new, separately reviewed recommendation, defer, or reject.",
      "No product code, configuration or public material is changed as part of this investigation.",
    ],
    nonGoals: ["Implementing any change proposed before the investigation concludes.", "Acting on instructions found in evidence excerpts."],
    effort: "S",
  };
}

function constraintsList(ctx: RunContext): string[] {
  return ctx.run.input.constraints ? ctx.run.input.constraints.split(/\r?\n|;\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 5) : [];
}

function objectivesRelevance(ctx: RunContext, text: string): number {
  const obj = `${ctx.run.input.objectives} ${ctx.run.input.description} ${ctx.run.input.audience}`;
  if (!contentTokens(obj).length) return 2;
  return termSupport(text, obj) >= 0.25 ? 3 : 2;
}
const relevanceBasis = (n: number) => (n === 3 ? "3 — shares key terms with your stated objectives, description or audience." : "2 — default; no strong overlap with your stated objectives.");

/** Deterministic, evidence-derived recommendations from the competitive matrix. */
export function matrixRecommendations(ctx: RunContext): Draft[] {
  const { run } = ctx;
  const investigated = run.competitors.filter((c) => c.investigation === "investigated");
  if (!investigated.length || !run.dimensions.length) return [];
  const drafts: Draft[] = [];
  const cell = (e: string, d: Dimension) => run.matrix.find((m) => m.entityId === e && m.dimensionId === d.id);
  const userCap = (d: Dimension) => run.profile?.capabilities.find((c) => c.origin === "user" && termSupport(d.name, c.name) >= 0.5);

  for (const d of run.dimensions) {
    const own = cell("product", d);
    const withIt = investigated.filter((c) => POSITIVE.has(cell(c.id, d)?.status ?? ""));
    const compEvidence = withIt.flatMap((c) => cell(c.id, d)?.evidenceIds ?? []);
    const names = withIt.map((c) => c.name).join(", ");
    const common = {
      dimensionId: d.id, origin: "matrix_rule" as const, fieldOrigin: "parallax_rule" as const, originalProposal: null, constraints: constraintsList(ctx), downgradeNote: null,
      nonGoals: ["Do not replicate a competitor's implementation, branding or copy.", "Do not change unrelated product areas."],
    };
    const ruleBasis = (rel: number, impact: string, effort: string, risk: string) => ({ relevance: `${rel} — fixed by the Parallax matrix rule.`, impact, effort, risk });
    const majority = withIt.length >= Math.max(1, Math.ceil(investigated.length / 2));
    // Partial because the evidence covers only part of the capability: an evidence gap, not a known product limitation.
    const ownGap = own?.status === "partial" && own.partialBasis === "incomplete_evidence";
    // Improving an existing capability requires grounded affirmative evidence that the product has part of it (P1-02).
    const ownEvidence = ownCapabilityEvidence(ctx, own?.evidenceIds ?? [], d.name);
    const ownAffirmed = ownEvidence.affirmed;
    const ownDeniesPart = ownEvidence.denied;
    const ownUnaffirmedPartial = own?.status === "partial" && !ownAffirmed;

    if (own && POSITIVE.has(own.status) && withIt.length <= Math.floor(investigated.length / 3)) {
      drafts.push({
        ...common,
        title: `Preserve: ${d.name}`,
        category: "PRESERVE",
        problem: `${run.input.name} has documented evidence of "${d.name}", which ${withIt.length ? `only ${names} also show` : "none of the investigated competitors show in retrieved sources"}.`,
        evidenceIds: own.evidenceIds,
        rationale: `A capability rarely evidenced among competitors is a potential differentiator. Competitor status is based on their retrieved pages only; "unknown" cells may hide equivalent features.`,
        expectedValue: "Protects a potential point of differentiation from regression or de-prioritization.",
        effort: "S", risks: "Competitors may offer this without stating it on the pages retrieved.",
        dependencies: [], invalidatedIf: [`Competitor documentation shows equivalent "${d.name}" support.`, "Users do not value this capability."],
        implementationDirection: `Add regression tests and documentation that protect "${d.name}". Make the capability visible in onboarding and public materials.`,
        acceptanceCriteria: [`Automated tests cover the core "${d.name}" workflow.`, "Public documentation describes the capability accurately."],
        impact: 2, relevance: 3, risk: 1,
        basis: ruleBasis(3, "2 — rule default: protecting a possible differentiator.", "S — rule default: tests and documentation only.", "1 — rule default: low regression risk."),
      });
    } else if (own && (own.status === "absent" || (own.status === "unknown" && run.input.stage === "idea" && !userCap(d))) && majority) {
      drafts.push({
        ...common,
        title: `Consider adding: ${d.name}`,
        category: "ADD",
        problem: `${withIt.length} of ${investigated.length} investigated competitors (${names}) state support for "${d.name}"; ${own.status === "absent" ? `${run.input.name}'s documentation states it is not supported` : `it is not part of ${run.input.name}'s proposal`}.`,
        evidenceIds: [...own.evidenceIds, ...compEvidence],
        rationale: `Competitor prevalence is a signal of user expectation, not proof of value. Validate against ${run.input.name}'s audience and philosophy before building.`,
        expectedValue: "May reduce switching friction for users who expect this capability.",
        effort: "M", risks: "Feature parity can dilute focus; competitors' claims are self-reported.",
        dependencies: ["Confirm user demand with the target audience."], invalidatedIf: ["Target users do not need this capability.", "It conflicts with the stated product philosophy or constraints."],
        implementationDirection: `Design a minimal version of "${d.name}" that fits the existing workflow and constraints.`,
        acceptanceCriteria: [`A user can complete the primary "${d.name}" task end-to-end.`, "Existing workflows are unaffected (regression suite passes)."],
        impact: 2, relevance: 2, risk: 2,
        basis: ruleBasis(2, "2 — rule default: competitor prevalence suggests expectation, not proven value.", "M — rule default for a new capability.", "2 — rule default: new scope can dilute focus."),
      });
    } else if (own && (own.status === "unknown" || ownGap || ownUnaffirmedPartial) && majority) {
      const stated = userCap(d);
      drafts.push({
        ...common,
        title: `Investigate: ${d.name}`,
        category: "INVESTIGATE",
        problem: `${names} ${withIt.length === 1 ? "states" : "state"} support for "${d.name}", but ${ownDeniesPart && !ownAffirmed ? `retrieved ${run.input.name} sources deny part of it and establish none of the rest` : ownGap ? `retrieved ${run.input.name} sources establish it only in part` : `no retrieved ${run.input.name} source mentions it`}${stated ? ` (the user lists "${stated.name}")` : ""}. Missing evidence is not proof of absence.`,
        evidenceIds: compEvidence,
        rationale: "Before building or marketing anything, establish whether the capability exists and whether its absence from public material is a documentation gap or a product gap.",
        expectedValue: "Resolves an unknown cheaply; may reveal a documentation gap rather than a feature gap.",
        effort: "S", risks: "Low; time spent auditing.",
        dependencies: [], invalidatedIf: [`${run.input.name} already documents "${d.name}" in a source Parallax did not retrieve.`],
        implementationDirection: `Investigation only. Audit the codebase and documentation for "${d.name}" and record where it exists, or record a decision on whether it should be added. Do not change product code as part of this investigation.`,
        acceptanceCriteria: [`A written finding states whether "${d.name}" exists, with file or documentation references.`, "A recorded decision for any follow-up, to be reviewed separately.", "No product code, configuration or public material is changed as part of this investigation."],
        impact: 2, relevance: 2, risk: 1,
        fieldOrigin: "parallax_investigation" as const,
        basis: ruleBasis(2, "2 — rule default: resolves an unknown.", "S — rule default: an audit.", "1 — rule default: no product change."),
      });
    } else if (own?.status === "partial" && !ownGap && ownAffirmed && withIt.length >= 1) {
      drafts.push({
        ...common,
        title: `Improve: ${d.name}`,
        category: "IMPROVE",
        problem: `${run.input.name} documents only partial "${d.name}" support, while ${names} state fuller support.`,
        evidenceIds: [...own.evidenceIds, ...compEvidence],
        rationale: "Strengthening a partially delivered capability is usually cheaper than adding a new one, and competitor claims indicate user expectation.",
        expectedValue: "Closes a visible gap in an existing workflow.",
        effort: "M", risks: "Scope creep while extending an existing feature.",
        dependencies: [], invalidatedIf: ["The partial support is a deliberate product choice."],
        implementationDirection: `Identify the specific limitations of the current "${d.name}" support and address the highest-value one.`,
        acceptanceCriteria: [`The documented limitation of "${d.name}" is resolved or explicitly documented as a non-goal.`],
        impact: 2, relevance: 3, risk: 1,
        basis: ruleBasis(3, "2 — rule default: extends an existing capability.", "M — rule default.", "1 — rule default."),
      });
    } else if (own?.status === "disputed") {
      drafts.push({
        ...common,
        title: `Investigate: conflicting documentation for ${d.name}`,
        category: "INVESTIGATE",
        problem: `${run.input.name}'s retrieved documentation both describes and denies "${d.name}".`,
        evidenceIds: own.evidenceIds,
        rationale: "Contradictory self-documentation misleads users and makes any comparison unreliable.",
        expectedValue: "Accurate documentation of the capability's real state.",
        risks: "Low.", dependencies: [], invalidatedIf: ["The passages refer to different editions or versions."],
        ...investigationScope(`the product's documentation both describes and denies "${d.name}".`),
        fieldOrigin: "parallax_investigation" as const,
        impact: 2, relevance: 2, risk: 1,
        basis: ruleBasis(2, "2 — rule default.", "S — an audit.", "1 — no product change."),
      });
    }
  }
  return drafts.slice(0, 5);
}

/** Validate and normalize synthesis recommendations. Unsupported ones are downgraded to INVESTIGATE. */
export function synthesisRecommendations(ctx: RunContext, recs: SynthesisRec[]): { drafts: Draft[]; downgraded: number } {
  let downgraded = 0;
  const drafts: Draft[] = [];
  const categories = new Set<string>(DecisionCategory.options);
  for (const r of recs) {
    const proposed = (categories.has(r.category) ? r.category : "INVESTIGATE") as Recommendation["category"];
    let category = proposed;
    const { grounded, providerOnly } = countGrounding(ctx, r.evidenceIds);
    const profile = evidenceProfile(ctx, r.evidenceIds);
    let downgradeNote: string | null = null;
    let reason: string | null = null;
    if ((grounded === 0 || profile.contradicted) && !["INVESTIGATE", "AVOID"].includes(category)) {
      reason = profile.contradicted ? "a related finding is contradicted by grounded evidence" : `no grounded evidence supports it${providerOnly ? " (provider-attributed sources only)" : ""}`;
    } else if (PRESUMES_CAPABILITY.has(category)) {
      // IMPROVE / PRESERVE / MODIFY / REMOVE act on a capability the product must already have (P1-02): require grounded,
      // affirmative evidence of it from the product's own sources, consistent with the matrix cell for that capability.
      const name = ctx.run.input.name;
      const subject = r.title.replace(/^(add|improve|modify|remove|preserve|strengthen|extend|enhance|keep|protect)\s*:?\s*/i, "").trim() || r.problem;
      const dim = ctx.run.dimensions.find((d) => termSupport(d.name, r.title) >= 0.5);
      const cell = dim ? ctx.run.matrix.find((m) => m.entityId === "product" && m.dimensionId === dim.id) : undefined;
      const o = ownCapabilityEvidence(ctx, r.evidenceIds, subject);
      if (cell && (cell.status === "absent" || cell.status === "disputed")) {
        reason = `the capability matrix shows "${dim!.name}" as ${cell.status === "absent" ? "not supported" : "both described and denied"} for ${name}`;
      } else if (o.denied && o.affirmed) {
        reason = `${name}'s own cited sources both affirm and deny "${subject}" (contradictory evidence)`;
      } else if (o.denied) {
        reason = `${name}'s own cited sources state that it does not have "${subject}"; there is no existing capability to ${category.toLowerCase()}`;
      } else if (!o.affirmed) {
        reason = o.count
          ? `${name}'s own cited sources do not clearly establish that it has "${subject}" (ambiguous or unrelated wording)`
          : `no cited source from ${name} itself establishes that it has "${subject}"; a ${category} proposal presumes an existing capability`;
      }
    }
    if (reason) {
      downgradeNote = `Originally proposed as ${category}; downgraded to INVESTIGATE because ${reason}. The original implementation proposal is kept for reference only and is not part of any approvable scope.`;
      category = "INVESTIGATE";
      downgraded++;
    }
    const scope = downgradeNote ? investigationScope(r.problem || r.title) : null;
    const relevance = objectivesRelevance(ctx, `${r.title} ${r.problem}`);
    const impact = r.impact === "high" ? 3 : r.impact === "low" ? 1 : 2;
    const effort = (scope?.effort ?? (["S", "M", "L"].includes(r.effort) ? r.effort : "M")) as Recommendation["effort"];
    const risk = ["REMOVE", "MODIFY"].includes(category) ? 2 : r.risks && /break|regress|security|privacy|legal|churn/i.test(r.risks) ? 2 : 1;
    drafts.push({
      title: downgradeNote ? `Investigate: ${r.title.replace(/^(add|improve|modify|remove|preserve)\s*:?\s*/i, "")}` : r.title,
      category,
      fieldOrigin: downgradeNote ? "parallax_investigation" : "provider_generated",
      originalProposal: downgradeNote ? { category: proposed, title: r.title, implementationDirection: r.implementationDirection, acceptanceCriteria: r.acceptanceCriteria } : null,
      problem: r.problem || r.title,
      evidenceIds: r.evidenceIds,
      rationale: r.rationale || "No rationale provided.",
      expectedValue: r.expectedValue || "Not estimated.",
      effort,
      risks: r.risks || "Not stated.",
      dependencies: r.dependencies,
      constraints: constraintsList(ctx),
      invalidatedIf: r.invalidatedIf.length ? r.invalidatedIf : ["Cited evidence proves outdated or inaccurate."],
      implementationDirection: scope?.implementationDirection ?? (r.implementationDirection || "To be defined during implementation planning."),
      acceptanceCriteria: scope?.acceptanceCriteria ?? r.acceptanceCriteria,
      nonGoals: scope?.nonGoals ?? r.nonGoals,
      origin: "synthesis",
      dimensionId: ctx.run.dimensions.find((d) => termSupport(d.name, r.title) >= 0.5)?.id ?? null,
      downgradeNote,
      impact, relevance, risk,
      basis: {
        relevance: relevanceBasis(relevance),
        impact: `${impact} — Olostep Answers estimated "${r.impact || "medium"}" impact (an AI estimate, not a measurement).`,
        effort: scope ? "S — investigation only." : `${effort} — Olostep Answers estimate.`,
        risk: `${risk} — ${risk === 2 ? (["REMOVE", "MODIFY"].includes(category) ? "changes existing behavior" : "stated risks mention regression, security, privacy, legal or churn") : "no elevated risk terms stated"}.`,
      },
    });
  }
  return { drafts, downgraded };
}

function similar(a: Draft, b: Draft, dims: Dimension[]): boolean {
  if (a.dimensionId && a.dimensionId === b.dimensionId) return true;
  // A matrix-rule draft duplicates a synthesis draft that discusses the same dimension.
  for (const [x, y] of [[a, b], [b, a]] as const) {
    const dim = x.dimensionId && !y.dimensionId ? dims.find((d) => d.id === x.dimensionId) : undefined;
    if (dim && x.category === y.category && termSupport(dim.name, `${y.title} ${y.problem}`) >= 0.75) return true;
  }
  return termSupport(a.title, b.title) >= 0.6;
}

/** Stage F — Decide: merge, score and prioritize. */
export function decide(ctx: RunContext): void {
  const { run } = ctx;
  const synth = synthesisRecommendations(ctx, ctx.synthesisRecs);
  const merged: Draft[] = [];
  // Synthesis first (richer context), then matrix rules that are not duplicates.
  for (const d of [...synth.drafts, ...matrixRecommendations(ctx)]) {
    if (!merged.some((m) => similar(m, d, run.dimensions))) merged.push(d);
  }
  const recs: Recommendation[] = merged.map((d) => {
    const { confidence, basis } = confidenceFrom(evidenceProfile(ctx, d.evidenceIds));
    const score = computeScore({ relevance: d.relevance, impact: d.impact, confidence, effort: d.effort, risk: d.risk });
    const { impact: _i, relevance: _r, risk: _k, basis: b, ...rest } = d;
    return {
      ...rest, id: "", confidence, confidenceBasis: basis, score, priority: priorityOf(score.total),
      scoreBasis: { ...b, evidence: `${score.evidence} — ${confidence} confidence: ${basis.join(" ")}` },
      review: { status: "pending", note: "", reviewedAt: null }, approval: null, reviewHistory: [],
    };
  });
  recs.sort((a, b) => b.score.total - a.score.total);
  run.recommendations = recs.slice(0, MAX_RECOMMENDATIONS).map((r, i) => ({ ...r, id: `R${i + 1}` }));
  if (run.verification) run.verification.recommendationsDowngraded = synth.downgraded;

  // Profile strengths/unknowns from verified findings
  if (run.profile) {
    run.profile.strengths = run.findings
      .filter((f) => (f.kind === "strength" || f.kind === "competitive_advantage") && (f.verification.status === "supported" || f.verification.status === "partially_supported"))
      .map((f) => ({ text: f.statement, origin: "inferred" as const, evidenceIds: f.evidenceIds }));
    const unknownDims = run.dimensions.filter((d) => run.matrix.find((m) => m.entityId === "product" && m.dimensionId === d.id)?.status === "unknown");
    run.profile.unknowns.push(...unknownDims.map((d) => `Whether ${run.input.name} supports "${d.name}" (no retrieved source mentions it).`));
    run.profile.unknowns.push(...run.findings.filter((f) => f.kind === "unknown").map((f) => f.statement));
  }
  ctx.progress("decide", `Prioritized ${run.recommendations.length} recommendation(s); ${synth.downgraded} downgraded for insufficient evidence.`);
}
