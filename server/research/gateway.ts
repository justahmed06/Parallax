import type { Budget, UsageEntry } from "../../shared/schemas.js";
import { OlostepError } from "../olostep/client.js";
import { redactDiagnostic } from "./provenance.js";

export class BudgetExceededError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetExceededError";
  }
}

export class CancelledError extends Error {
  constructor() {
    super("Research run cancelled");
    this.name = "CancelledError";
  }
}

interface GatewayOptions {
  budget: Budget;
  concurrency: number;
  maxRetries: number;
  signal: AbortSignal;
  onUsage: (entry: UsageEntry) => void;
  retryDelayMs?: number;
  /** Longest provider-requested wait (Retry-After) the gateway will honor before giving up instead. */
  maxRetryAfterMs?: number;
}

/** Abortable sleep: resolves after `ms`, rejects with CancelledError as soon as the signal aborts. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new CancelledError());
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new CancelledError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

/** Normalize a budget so the ledger fields exist (new runs) without inventing history for legacy ones. */
export function ensureLedger(b: Budget): Required<Pick<Budget, "inFlightCredits" | "committedCredits" | "unreportedAttempts" | "uncertainAttempts" | "overEstimateEvents">> & Budget {
  b.inFlightCredits ??= 0;
  b.committedCredits ??= 0;
  b.unreportedAttempts ??= 0;
  b.uncertainAttempts ??= 0;
  b.overEstimateEvents ??= 0;
  b.halted ??= null;
  return b as ReturnType<typeof ensureLedger>;
}

/**
 * Wraps every provider call with an estimate ledger (OMEGA-04) and bounded execution (OMEGA-09):
 * - each ATTEMPT reserves its estimate before dispatch (retries included) and counts against the request limit;
 * - settlement reconciles the reservation to the provider-reported charge when one is reported, otherwise keeps the estimate;
 * - attempts that end in cancellation, timeout or a network failure after dispatch keep their estimate and are marked uncertain —
 *   cancellation does not prove the provider did not charge;
 * - if reconciliation removes the remaining headroom, no further work is scheduled;
 * - queue waits and retry delays are abortable, and nothing is dispatched after cancellation.
 * The ceiling is a local estimate ceiling: Olostep offers no provider-enforced per-run spending cap.
 */
export class ResearchGateway {
  private active = 0;
  private readonly queue: Array<{ resolve: () => void; reject: (e: Error) => void }> = [];
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly budgetRef: ReturnType<typeof ensureLedger>;

  constructor(private readonly opts: GatewayOptions) {
    this.budgetRef = ensureLedger(opts.budget);
    opts.signal.addEventListener("abort", () => {
      for (const w of this.queue.splice(0)) w.reject(new CancelledError());
    }, { once: true });
  }

  get budget(): Budget {
    return this.budgetRef;
  }

  /** Credits counted against the run now: settled (reconciled) plus in-flight estimates. */
  get exposure(): number {
    return this.budgetRef.committedCredits + this.budgetRef.inFlightCredits;
  }

  get remainingCredits(): number {
    return Math.max(0, this.budgetRef.maxCredits - this.exposure);
  }

  canAfford(credits: number): boolean {
    const b = this.budgetRef;
    return !b.halted && !this.opts.signal.aborted && this.exposure + credits <= b.maxCredits && b.requestsIssued + 1 <= b.maxRequests;
  }

  private async acquire(): Promise<void> {
    if (this.opts.signal.aborted) throw new CancelledError();
    if (this.active < this.opts.concurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve, reject) => this.queue.push({ resolve, reject }));
    this.active++;
  }

  private release(): void {
    this.active--;
    this.queue.shift()?.resolve();
  }

  private reserve(credits: number, endpoint: string, purpose: string): void {
    if (this.opts.signal.aborted) throw new CancelledError();
    if (!this.canAfford(credits)) {
      const b = this.budgetRef;
      const why = b.halted ?? `Would exceed the estimate ceiling (${this.exposure} counted + ${credits} > ${b.maxCredits} credits, or ${b.requestsIssued}/${b.maxRequests} requests)`;
      this.log({ endpoint, purpose, estimatedCredits: credits, actualCredits: null, status: "skipped_budget", durationMs: 0, detail: why, settlement: "not_dispatched", committedCredits: 0 });
      throw new BudgetExceededError(`Research budget would be exceeded by "${purpose}"`);
    }
    this.budgetRef.reservedCredits += credits;
    this.budgetRef.inFlightCredits += credits;
    this.budgetRef.requestsIssued += 1;
  }

  private settle(estimate: number, actual: number | null): { committed: number; settlement: NonNullable<UsageEntry["settlement"]> } {
    const b = this.budgetRef;
    b.inFlightCredits = Math.max(0, b.inFlightCredits - estimate);
    if (actual !== null) {
      b.committedCredits += actual;
      b.actualCreditsReported += actual;
      if (actual > estimate) {
        b.overEstimateEvents += 1;
        if (b.committedCredits + b.inFlightCredits >= b.maxCredits) {
          b.halted = `Provider-reported charges exceeded their estimates and used the remaining budget (${b.committedCredits}/${b.maxCredits}); no further requests are scheduled.`;
        }
      }
      return { committed: actual, settlement: "reported" };
    }
    b.committedCredits += estimate;
    b.unreportedAttempts += 1;
    return { committed: estimate, settlement: "unreported" };
  }

  private settleUncertain(estimate: number): number {
    const b = this.budgetRef;
    b.inFlightCredits = Math.max(0, b.inFlightCredits - estimate);
    b.committedCredits += estimate;
    b.uncertainAttempts += 1;
    return estimate;
  }

  private log(e: Omit<UsageEntry, "at">): void {
    this.opts.onUsage({ at: new Date().toISOString(), ...e });
  }

  /**
   * Execute a provider call. `key` deduplicates identical requests within the run.
   * `extractCredits` reads actual credits from the response when the provider reports them.
   */
  async call<T>(params: {
    key: string;
    endpoint: string;
    purpose: string;
    estimatedCredits: number;
    run: (signal: AbortSignal) => Promise<T>;
    extractCredits?: (result: T) => number | null;
  }): Promise<T> {
    if (this.opts.signal.aborted) throw new CancelledError();
    const existing = this.inflight.get(params.key);
    if (existing) {
      this.log({ endpoint: params.endpoint, purpose: params.purpose, estimatedCredits: 0, actualCredits: 0, status: "deduplicated", durationMs: 0, detail: null, settlement: "not_dispatched", committedCredits: 0 });
      return existing as Promise<T>;
    }
    const promise = this.execute(params);
    this.inflight.set(params.key, promise);
    promise.catch(() => this.inflight.delete(params.key)); // failed requests may be retried later by key
    return promise;
  }

  private async execute<T>(params: {
    endpoint: string;
    purpose: string;
    estimatedCredits: number;
    run: (signal: AbortSignal) => Promise<T>;
    extractCredits?: (result: T) => number | null;
  }): Promise<T> {
    await this.acquire();
    try {
      let attempt = 0;
      for (;;) {
        const purpose = attempt ? `${params.purpose} (retry ${attempt})` : params.purpose;
        this.reserve(params.estimatedCredits, params.endpoint, purpose);
        const started = Date.now();
        try {
          if (this.opts.signal.aborted) throw new CancelledError();
          const result = await params.run(this.opts.signal);
          const actual = params.extractCredits?.(result) ?? null;
          const s = this.settle(params.estimatedCredits, actual);
          this.log({ endpoint: params.endpoint, purpose, estimatedCredits: params.estimatedCredits, actualCredits: actual, status: "ok", durationMs: Date.now() - started,
            detail: actual !== null && actual > params.estimatedCredits ? `Reported charge ${actual} exceeded the ${params.estimatedCredits}-credit estimate.` : null,
            settlement: s.settlement, committedCredits: s.committed, attempt, errorCode: null });
          return result;
        } catch (err) {
          const cancelled = this.opts.signal.aborted || err instanceof CancelledError;
          const oe = err instanceof OlostepError ? err : null;
          // No HTTP response (cancel, timeout, network): the provider may still have charged.
          const noResponse = cancelled || !oe || oe.status === 0;
          const committed = noResponse ? this.settleUncertain(params.estimatedCredits) : this.settle(params.estimatedCredits, null).committed;
          this.log({ endpoint: params.endpoint, purpose, estimatedCredits: params.estimatedCredits, actualCredits: null,
            status: cancelled ? "cancelled" : "error", durationMs: Date.now() - started, detail: redactDiagnostic((err as Error).message, 300),
            settlement: noResponse ? "uncertain" : "unreported", committedCredits: committed, attempt, errorCode: oe?.code ?? (cancelled ? "cancelled" : "unknown") });
          if (cancelled) throw new CancelledError();
          const retryAfter = oe?.retryAfterMs ?? null;
          const retryable = !!oe?.retryable && (retryAfter === null || retryAfter <= (this.opts.maxRetryAfterMs ?? 15_000));
          if (!retryable || attempt >= this.opts.maxRetries) throw err;
          attempt++;
          await sleep(Math.max((this.opts.retryDelayMs ?? 1_500) * attempt, retryAfter ?? 0), this.opts.signal);
        }
      }
    } finally {
      this.release();
    }
  }
}
