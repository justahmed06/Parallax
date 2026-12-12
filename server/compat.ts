/**
 * Read-time interpretation of stored runs (OMEGA-03 / OMEGA-05 / OMEGA-10).
 *
 * Genesis (schema v1) records are shown exactly as recorded. This module adds a separate `compat` block describing the CURRENT
 * interpretation: which provenance is missing, which labels the current rules would not have produced, and whether any approval
 * is currently eligible for export. Nothing here is written back to the original record.
 */
import { RUN_SCHEMA_VERSION, type Run } from "../shared/schemas.js";
import { approvalState, effectiveScope, scopeHash, type EffectiveScope } from "./execution/scope.js";
import { assessCoverage } from "./research/coverage.js";

export interface RunCompat {
  schemaVersion: number;
  legacy: boolean;
  notes: string[];
  coverage: ReturnType<typeof assessCoverage>;
  coverageSource: "recorded" | "derived_now";
  approvals: Record<string, { state: "none" | "valid" | "stale" | "legacy"; detail: string; scopeHash?: string; currentHash?: string }>;
  /** The effective scope each recommendation would authorize now, with its hash — what the reviewer approves. */
  scopes: Record<string, { hash: string; scope: EffectiveScope }>;
  ledger: "reconciled" | "legacy_estimates_only";
}

export function interpret(run: Run): Run & { compat: RunCompat } {
  const version = run.schemaVersion ?? 1;
  const legacy = version < RUN_SCHEMA_VERSION;
  const notes: string[] = [];
  if (legacy) {
    notes.push("Recorded by Parallax Genesis (schema v1). The original output is shown unchanged; the notes below are today's interpretation, not a re-run.");
    notes.push("Evidence predates provenance v2: source role, publisher, content hash, quote location and capability-relation checks were not recorded and are not reconstructed.");
    notes.push("Matrix cells relied on the extractor's quote-to-capability association; relevance, polarity and scope were not validated. Treat confirmed/claimed cells as unreviewed.");
    notes.push("Confidence labels were produced by Genesis rules, which counted excerpts rather than independent sources. A recorded 'high' confidence is not equivalent to 'high' under current rules.");
    if (run.evidence.some((e) => e.provider === "olostep.answers" && e.retrievedAt)) {
      notes.push("Provider synthesis and citation records carry the synthesis time in their 'retrieved' field; those pages were not retrieved at that time.");
    }
  }
  const approvals: RunCompat["approvals"] = {};
  const scopes: RunCompat["scopes"] = {};
  for (const r of run.recommendations) {
    const scope = effectiveScope(run, r);
    scopes[r.id] = { hash: scopeHash(scope), scope };
    const st = approvalState(run, r);
    approvals[r.id] =
      st.state === "valid" ? { state: "valid", detail: "Approval matches the current scope.", scopeHash: st.scopeHash }
      : st.state === "stale" ? { state: "stale", detail: "The scope changed after approval. Re-review required before export.", scopeHash: st.scopeHash, currentHash: st.currentHash }
      : st.state === "legacy" ? { state: "legacy", detail: st.reason }
      : { state: "none", detail: "" };
  }
  if (Object.values(approvals).some((a) => a.state === "legacy")) {
    notes.push("Historical approvals remain visible with their original notes and dates, but they cannot be exported until re-reviewed: the exact approved scope was not recorded.");
  }
  const coverage = run.coverage ?? assessCoverage(run);
  return {
    ...run,
    compat: {
      schemaVersion: version, legacy, notes, coverage, coverageSource: run.coverage ? "recorded" : "derived_now", approvals, scopes,
      ledger: run.budget.committedCredits === undefined ? "legacy_estimates_only" : "reconciled",
    },
  };
}
