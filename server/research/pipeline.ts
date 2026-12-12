import { randomBytes } from "node:crypto";
import { RUN_SCHEMA_VERSION, type ProductInput, type Run, type Stage } from "../../shared/schemas.js";
import { decide } from "../decisions/recommend.js";
import type { OlostepClient } from "../olostep/client.js";
import type { RunStore } from "../store.js";
import type { RunContext } from "./context.js";
import { assessCoverage } from "./coverage.js";
import { discover } from "./discover.js";
import { evaluate } from "./evaluate.js";
import { EvidenceRegistry } from "./evidence.js";
import { CancelledError, ResearchGateway } from "./gateway.js";
import { redactDiagnostic } from "./provenance.js";
import { investigate } from "./investigate.js";
import { initialProfile, understand } from "./understand.js";
import { verify } from "./verify.js";

export interface PipelineDeps {
  store: RunStore;
  client: OlostepClient;
  defaults: { maxCredits: number; maxRequests: number; maxCompetitors: number; concurrency: number; maxRetries: number };
  retryDelayMs?: number;
}

/**
 * The server configuration is the policy ceiling (default 150 estimated credits). A submitted budget can lower it, never raise it
 * (OMEGA-04).
 */
export function newRun(input: ProductInput, defaults: PipelineDeps["defaults"]): Run {
  const now = new Date().toISOString();
  const userCredits = input.budget.maxCredits ?? defaults.maxCredits;
  return {
    schemaVersion: RUN_SCHEMA_VERSION,
    revision: 0,
    coverage: null,
    id: `run_${randomBytes(8).toString("hex")}`,
    createdAt: now, updatedAt: now, status: "queued", stage: "understand", input,
    profile: initialProfile(input), competitors: [], dimensions: [], matrix: [], evidence: [], findings: [], recommendations: [],
    verification: null, usage: [], progress: [], warnings: [], error: null,
    budget: {
      maxCredits: Math.min(userCredits, defaults.maxCredits),
      maxRequests: Math.min(input.budget.maxRequests ?? defaults.maxRequests, defaults.maxRequests),
      maxCompetitors: Math.min(input.budget.maxCompetitors ?? defaults.maxCompetitors, 5),
      reservedCredits: 0, requestsIssued: 0, actualCreditsReported: 0,
      policyMaxCredits: defaults.maxCredits, userMaxCredits: Math.min(userCredits, defaults.maxCredits),
      inFlightCredits: 0, committedCredits: 0, unreportedAttempts: 0, uncertainAttempts: 0, overEstimateEvents: 0, halted: null,
    },
  };
}

/** Orchestrates Understand → Discover → Investigate → Evaluate → Verify → Decide for one run. */
export async function executeRun(run: Run, deps: PipelineDeps, controller: AbortController): Promise<Run> {
  const registry = new EvidenceRegistry(run.evidence);
  let persistTimer: NodeJS.Timeout | null = null;
  const persist = async () => {
    run.updatedAt = new Date().toISOString();
    await deps.store.save(run);
  };
  const schedulePersist = () => {
    if (persistTimer) return;
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void persist().catch((e) => console.error("persist failed", e));
    }, 250);
  };

  const ctx: RunContext = {
    run, registry, client: deps.client, signal: controller.signal, pages: new Map(), providerSources: new Set(), synthesisRecs: [],
    gateway: new ResearchGateway({
      budget: run.budget, concurrency: deps.defaults.concurrency, maxRetries: deps.defaults.maxRetries, signal: controller.signal,
      retryDelayMs: deps.retryDelayMs, onUsage: (e) => { run.usage.push(e); schedulePersist(); },
    }),
    progress: (stage, message, level = "info") => {
      run.stage = stage;
      run.progress.push({ at: new Date().toISOString(), stage, level, message });
      schedulePersist();
    },
    warn: (message) => {
      run.warnings.push(message);
      run.progress.push({ at: new Date().toISOString(), stage: run.stage, level: "warn", message });
      schedulePersist();
    },
    persist,
  };

  const step = async (stage: Stage, fn: () => Promise<void> | void) => {
    if (controller.signal.aborted) throw new CancelledError();
    run.stage = stage;
    await fn();
    await persist();
  };

  run.status = "running";
  await persist();
  try {
    await step("understand", () => understand(ctx));
    await step("discover", () => discover(ctx));
    let stats = { quotesChecked: 0, quotesGrounded: 0 };
    await step("investigate", async () => { stats = await investigate(ctx); });
    await step("evaluate", () => evaluate(ctx));
    await step("verify", () => verify(ctx, stats));
    await step("decide", () => decide(ctx));
    run.stage = "complete";
    run.coverage = assessCoverage(run);
    if (run.budget.halted) ctx.warn(run.budget.halted);
    if (run.coverage.level === "insufficient") ctx.warn(`Research coverage is insufficient: ${run.coverage.notes.slice(1).join(" ") || "too little could be established."}`);
    const investigated = run.competitors.filter((c) => c.investigation === "investigated").length;
    run.status = run.warnings.length || investigated === 0 || !run.findings.length ? "partial" : "completed";
    ctx.progress("complete", `${run.status === "completed" ? "Pipeline complete." : "Pipeline complete with gaps — see warnings."} Coverage: ${run.coverage.level}.`, run.status === "completed" && run.coverage.level !== "insufficient" ? "info" : "warn");
  } catch (err) {
    if (err instanceof CancelledError) {
      run.status = "cancelled";
      ctx.progress(run.stage, `Run cancelled by user. ${run.budget.uncertainAttempts ? `${run.budget.uncertainAttempts} in-flight request(s) were abandoned; the provider may still have charged for them.` : "No request was in flight."}`, "warn");
    } else {
      run.status = "failed";
      run.error = redactDiagnostic((err as Error).message, 500);
      ctx.progress(run.stage, `Run failed: ${run.error}`, "error");
    }
  } finally {
    if (persistTimer) clearTimeout(persistTimer);
    await persist();
  }
  return run;
}
