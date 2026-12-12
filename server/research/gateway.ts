import type { Budget, UsageEntry } from "../../shared/schemas.js";
import { OlostepError } from "../olostep/client.js";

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
}

/**
 * Wraps every provider call with: budget reservation (before the request, per attempt),
 * request limits, bounded concurrency, duplicate-request avoidance, limited retries and cancellation.
 */
export class ResearchGateway {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly inflight = new Map<string, Promise<unknown>>();

  constructor(private readonly opts: GatewayOptions) {}

  get budget(): Budget {
    return this.opts.budget;
  }

  get remainingCredits(): number {
    return this.opts.budget.maxCredits - this.opts.budget.reservedCredits;
  }

  canAfford(credits: number): boolean {
    const b = this.opts.budget;
    return b.reservedCredits + credits <= b.maxCredits && b.requestsIssued + 1 <= b.maxRequests;
  }

  private async acquire(): Promise<void> {
    if (this.active < this.opts.concurrency) {
      this.active++;
      return;
    }
    await new Promise<void>((resolve) => this.queue.push(resolve));
    this.active++;
  }

  private release(): void {
    this.active--;
    this.queue.shift()?.();
  }

  private reserve(credits: number, endpoint: string, purpose: string): void {
    if (this.opts.signal.aborted) throw new CancelledError();
    if (!this.canAfford(credits)) {
      const b = this.opts.budget;
      this.log({ endpoint, purpose, estimatedCredits: credits, actualCredits: null, status: "skipped_budget", durationMs: 0,
        detail: `Would exceed budget (${b.reservedCredits}/${b.maxCredits} credits, ${b.requestsIssued}/${b.maxRequests} requests)` });
      throw new BudgetExceededError(`Research budget would be exceeded by "${purpose}"`);
    }
    this.opts.budget.reservedCredits += credits;
    this.opts.budget.requestsIssued += 1;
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
    const existing = this.inflight.get(params.key);
    if (existing) {
      this.log({ endpoint: params.endpoint, purpose: params.purpose, estimatedCredits: 0, actualCredits: 0, status: "deduplicated", durationMs: 0, detail: null });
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
        this.reserve(params.estimatedCredits, params.endpoint, attempt ? `${params.purpose} (retry ${attempt})` : params.purpose);
        const started = Date.now();
        try {
          const result = await params.run(this.opts.signal);
          const actual = params.extractCredits?.(result) ?? null;
          if (actual !== null) this.opts.budget.actualCreditsReported += actual;
          this.log({ endpoint: params.endpoint, purpose: params.purpose, estimatedCredits: params.estimatedCredits, actualCredits: actual, status: "ok", durationMs: Date.now() - started, detail: null });
          return result;
        } catch (err) {
          const cancelled = this.opts.signal.aborted;
          const retryable = !cancelled && err instanceof OlostepError && err.retryable;
          this.log({ endpoint: params.endpoint, purpose: params.purpose, estimatedCredits: params.estimatedCredits, actualCredits: null,
            status: cancelled ? "cancelled" : "error", durationMs: Date.now() - started, detail: (err as Error).message.slice(0, 300) });
          if (cancelled) throw new CancelledError();
          if (!retryable || attempt >= this.opts.maxRetries) throw err;
          attempt++;
          await new Promise((r) => setTimeout(r, (this.opts.retryDelayMs ?? 1_500) * attempt));
        }
      }
    } finally {
      this.release();
    }
  }
}
