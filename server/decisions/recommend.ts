import { DecisionCategory, type Dimension, type Evidence, type Recommendation } from "../../shared/schemas.js";
import type { RunContext, SynthesisRec } from "../research/context.js";
import { contentTokens, termSupport } from "../research/text.js";
import { computeScore, confidenceFrom, priorityOf } from "./scoring.js";

const GROUNDED = new Set<Evidence["grounding"]>(["verbatim", "near_verbatim", "listing", "user_supplied"]);
const POSITIVE = new Set(["confirmed", "claimed"]);
const MAX_RECOMMENDATIONS = 8;

type Draft = Omit<Recommendation, "id" | "priority" | "score" | "confidence" | "review"> & { impact: number; relevance: number; risk: number };

function countGrounding(ctx: Pick<RunContext, "registry">, ids: string[]) {
  const ev = ids.map((id) => ctx.registry.get(id)).filter((e): e is Evidence => !!e);
  return { grounded: ev.filter((e) => GROUNDED.has(e.grounding)).length, providerOnly: ev.filter((e) => e.grounding === "provider_attributed").length };
}

function constraintsList(ctx: RunContext): string[] {
  return ctx.run.input.constraints ? ctx.run.input.constraints.split(/\r?\n|;\s*/).map((s) => s.trim()).filter(Boolean).slice(0, 5) : [];
}

function objectivesRelevance(ctx: RunContext, text: string): number {
  const obj = `${ctx.run.input.objectives} ${ctx.run.input.description} ${ctx.run.input.audience}`;
  if (!contentTokens(obj).length) return 2;
  return termSupport(text, obj) >= 0.25 ? 3 : 2;
}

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
    const common = { dimensionId: d.id, origin: "matrix_rule" as const, constraints: constraintsList(ctx), downgradeNote: null, nonGoals: ["Do not replicate a competitor's implementation, branding or copy.", "Do not change unrelated product areas."] };
    const majority = withIt.length >= Math.max(1, Math.ceil(investigated.length / 2));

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
      });
    } else if (own && own.status === "unknown" && majority) {
      const stated = userCap(d);
      drafts.push({
        ...common,
        title: `Investigate: ${d.name}`,
        category: "INVESTIGATE",
        problem: `${names} ${withIt.length === 1 ? "states" : "state"} support for "${d.name}", but no retrieved ${run.input.name} source mentions it${stated ? ` (the user lists "${stated.name}")` : ""}. Missing evidence is not proof of absence.`,
        evidenceIds: compEvidence,
        rationale: "Before building or marketing anything, establish whether the capability exists and whether its absence from public material is a documentation gap or a product gap.",
        expectedValue: "Resolves an unknown cheaply; may reveal a documentation gap rather than a feature gap.",
        effort: "S", risks: "Low; time spent auditing.",
        dependencies: [], invalidatedIf: [`${run.input.name} already documents "${d.name}" in a source Parallax did not retrieve.`],
        implementationDirection: `Audit the codebase and documentation for "${d.name}". If present, document it publicly; if absent, record a decision on whether to add it.`,
        acceptanceCriteria: [`A written finding states whether "${d.name}" exists, with file or documentation references.`, "If present, public documentation is updated."],
        impact: 2, relevance: 2, risk: 1,
      });
    } else if (own?.status === "partial" && withIt.length >= 1) {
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
    let category = (categories.has(r.category) ? r.category : "INVESTIGATE") as Recommendation["category"];
    const { grounded, providerOnly } = countGrounding(ctx, r.evidenceIds);
    let downgradeNote: string | null = null;
    if (grounded === 0 && !["INVESTIGATE", "AVOID"].includes(category)) {
      downgradeNote = `Originally proposed as ${category}; downgraded to INVESTIGATE because no grounded evidence supports it${providerOnly ? " (provider-attributed sources only)" : ""}.`;
      category = "INVESTIGATE";
      downgraded++;
    }
    drafts.push({
      title: downgradeNote ? `Investigate: ${r.title.replace(/^(add|improve|modify|remove|preserve)\s*:?\s*/i, "")}` : r.title,
      category,
      problem: r.problem || r.title,
      evidenceIds: r.evidenceIds,
      rationale: r.rationale || "No rationale provided.",
      expectedValue: r.expectedValue || "Not estimated.",
      effort: (["S", "M", "L"].includes(r.effort) ? r.effort : "M") as Recommendation["effort"],
      risks: r.risks || "Not stated.",
      dependencies: r.dependencies,
      constraints: constraintsList(ctx),
      invalidatedIf: r.invalidatedIf.length ? r.invalidatedIf : ["Cited evidence proves outdated or inaccurate."],
      implementationDirection: r.implementationDirection || "To be defined during implementation planning.",
      acceptanceCriteria: r.acceptanceCriteria,
      nonGoals: r.nonGoals,
      origin: "synthesis",
      dimensionId: ctx.run.dimensions.find((d) => termSupport(d.name, r.title) >= 0.5)?.id ?? null,
      downgradeNote,
      impact: r.impact === "high" ? 3 : r.impact === "low" ? 1 : 2,
      relevance: objectivesRelevance(ctx, `${r.title} ${r.problem}`),
      risk: ["REMOVE", "MODIFY"].includes(category) ? 2 : r.risks && /break|regress|security|privacy|legal|churn/i.test(r.risks) ? 2 : 1,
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
    const { grounded, providerOnly } = countGrounding(ctx, d.evidenceIds);
    const confidence = confidenceFrom(grounded, providerOnly, false);
    const score = computeScore({ relevance: d.relevance, impact: d.impact, confidence, effort: d.effort, risk: d.risk });
    const { impact: _i, relevance: _r, risk: _k, ...rest } = d;
    return { ...rest, id: "", confidence, score, priority: priorityOf(score.total), review: { status: "pending", note: "", reviewedAt: null } };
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
