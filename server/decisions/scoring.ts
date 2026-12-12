import type { Recommendation, Score } from "../../shared/schemas.js";

/**
 * Transparent priority score. All inputs are ordinal estimates (1–3), not measurements.
 *   total = 2·relevance + 2·impact + 2·evidence − effort − risk      (range −5 … 16)
 *   P1 ≥ 11, P2 ≥ 7, otherwise P3.
 */
export const SCORING_FORMULA = "2×relevance + 2×impact + 2×evidence − effort − risk";

export const EVIDENCE_POINTS: Record<Recommendation["confidence"], number> = { high: 3, moderate: 2, low: 1, assumption: 0 };
export const EFFORT_POINTS: Record<Recommendation["effort"], number> = { S: 1, M: 2, L: 3 };

export function computeScore(f: { relevance: number; impact: number; confidence: Recommendation["confidence"]; effort: Recommendation["effort"]; risk: number }): Score {
  const clamp = (n: number) => Math.max(1, Math.min(3, Math.round(n)));
  const relevance = clamp(f.relevance);
  const impact = clamp(f.impact);
  const evidence = EVIDENCE_POINTS[f.confidence];
  const effort = EFFORT_POINTS[f.effort];
  const risk = clamp(f.risk);
  const total = 2 * relevance + 2 * impact + 2 * evidence - effort - risk;
  return {
    relevance, impact, evidence, effort, risk, total,
    explanation: `${SCORING_FORMULA} = 2×${relevance} + 2×${impact} + 2×${evidence} − ${effort} − ${risk} = ${total}. Ordinal estimates, not measured values.`,
  };
}

export function priorityOf(total: number): Recommendation["priority"] {
  return total >= 11 ? "P1" : total >= 7 ? "P2" : "P3";
}

/** What the cited evidence actually establishes, independent of how many rows cite it (OMEGA-02). */
export interface EvidenceProfile {
  grounded: number;
  providerOnly: number;
  /** Distinct publishers among grounded evidence (several excerpts of one README count once). */
  publishers: number;
  /** Publishers that are neither the subject nor a competitor (independent coverage or genuine reviews). */
  independentPublishers: number;
  /** Every grounded item is a search listing or a user statement. */
  weakOnly: boolean;
  /** Grounded excerpts whose owner could not be identified: kept as evidence, never counted toward owner thresholds. */
  unknownOwnerExcerpts?: number;
  /** Every grounded item establishes a capability only in part, or only as a usage instruction. */
  partialOnly?: boolean;
  contradicted: boolean;
  disputed: boolean;
  linkedPartial: boolean;
  linkedUnsupported: boolean;
}

/** Conservative, explainable confidence. Returns the level and the reasons that produced it. */
export function confidenceFrom(p: EvidenceProfile): { confidence: Recommendation["confidence"]; basis: string[] } {
  const basis: string[] = [];
  if (p.contradicted) return { confidence: "assumption", basis: ["Contradicted by grounded evidence."] };
  if (!p.grounded) {
    return p.providerOnly
      ? { confidence: "low", basis: ["Only provider citations Parallax has not inspected."] }
      : { confidence: "assumption", basis: ["No grounded evidence."] };
  }
  if (p.weakOnly) return { confidence: "low", basis: ["Only search listings or user statements; neither confirms a claim."] };
  if (p.partialOnly) return { confidence: "low", basis: ["Cited passages establish the capability only in part or as usage instructions."] };
  let level: Recommendation["confidence"] = "moderate";
  basis.push(`${p.grounded} grounded excerpt(s) from ${p.publishers} owner(s)${p.independentPublishers ? `, ${p.independentPublishers} independent` : ", none independent"}.`);
  if (p.unknownOwnerExcerpts) basis.push(`${p.unknownOwnerExcerpts} excerpt(s) of unknown ownership are kept as evidence but not counted as owners.`);
  if (p.publishers >= 2 && p.independentPublishers >= 1) level = "high";
  else basis.push(p.publishers < 2 ? "A single source: no independent corroboration." : "No independent source: self-published material only.");
  if (p.linkedPartial && level === "high") {
    level = "moderate";
  }
  if (p.linkedPartial) basis.push("A related finding is only partially supported.");
  if (p.disputed || p.linkedUnsupported) {
    level = "low";
    basis.push(p.disputed ? "Cited evidence includes a disputed capability (passages both describe and deny it)." : "A related finding is unsupported.");
  }
  return { confidence: level, basis };
}
