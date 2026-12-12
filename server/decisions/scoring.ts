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

/** Confidence from the grounding quality of cited evidence and the verification outcome. */
export function confidenceFrom(groundedCount: number, providerOnlyCount: number, contradicted: boolean): Recommendation["confidence"] {
  if (contradicted) return "assumption";
  if (groundedCount >= 2) return "high";
  if (groundedCount === 1) return "moderate";
  if (providerOnlyCount > 0) return "low";
  return "assumption";
}
