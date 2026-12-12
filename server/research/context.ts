import type { Run, Stage } from "../../shared/schemas.js";
import type { OlostepClient } from "../olostep/client.js";
import type { EvidenceRegistry } from "./evidence.js";
import type { ResearchGateway } from "./gateway.js";
import type { PageRecord } from "./provenance.js";

/** Raw synthesis output retained between evaluate → verify → decide. */
export interface SynthesisRec {
  title: string;
  category: string;
  problem: string;
  rationale: string;
  expectedValue: string;
  effort: string;
  impact: string;
  risks: string;
  dependencies: string[];
  invalidatedIf: string[];
  evidenceIds: string[];
  implementationDirection: string;
  acceptanceCriteria: string[];
  nonGoals: string[];
  providerSourceUrls: string[];
}

export interface RunContext {
  run: Run;
  registry: EvidenceRegistry;
  gateway: ResearchGateway;
  client: OlostepClient;
  signal: AbortSignal;
  /** Retrieved pages keyed by requested URL, kept in memory for grounding checks (not persisted whole). */
  pages: Map<string, PageRecord>;
  /** Provider-returned source URLs from Answers calls (provider-attributed, not inspected). */
  providerSources: Set<string>;
  synthesisRecs: SynthesisRec[];
  progress: (stage: Stage, message: string, level?: "info" | "warn" | "error") => void;
  warn: (message: string) => void;
  persist: () => Promise<void>;
}
