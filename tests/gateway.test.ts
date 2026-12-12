import { describe, expect, it } from "vitest";
import type { Budget, UsageEntry } from "../shared/schemas.js";
import { OlostepError } from "../server/olostep/client.js";
import { BudgetExceededError, CancelledError, ResearchGateway } from "../server/research/gateway.js";

const budget = (maxCredits: number, maxRequests = 50): Budget => ({ maxCredits, maxRequests, maxCompetitors: 3, reservedCredits: 0, requestsIssued: 0, actualCreditsReported: 0 });

function gw(b: Budget, controller = new AbortController(), concurrency = 2) {
  const usage: UsageEntry[] = [];
  return { g: new ResearchGateway({ budget: b, concurrency, maxRetries: 1, signal: controller.signal, onUsage: (e) => usage.push(e), retryDelayMs: 1 }), usage, controller };
}

describe("research budget", () => {
  it("reserves credits before issuing and refuses calls that would exceed the budget", async () => {
    const b = budget(30);
    const { g, usage } = gw(b);
    let issued = 0;
    await g.call({ key: "a", endpoint: "e", purpose: "p", estimatedCredits: 20, run: async () => ++issued });
    await expect(g.call({ key: "b", endpoint: "e", purpose: "p2", estimatedCredits: 20, run: async () => ++issued })).rejects.toBeInstanceOf(BudgetExceededError);
    expect(issued).toBe(1);
    expect(b.reservedCredits).toBe(20);
    expect(usage.at(-1)?.status).toBe("skipped_budget");
  });

  it("enforces request limits", async () => {
    const { g } = gw(budget(1000, 1));
    await g.call({ key: "a", endpoint: "e", purpose: "p", estimatedCredits: 1, run: async () => 1 });
    await expect(g.call({ key: "b", endpoint: "e", purpose: "p", estimatedCredits: 1, run: async () => 1 })).rejects.toBeInstanceOf(BudgetExceededError);
  });

  it("counts retries against the budget and stops after the retry limit", async () => {
    const b = budget(100);
    const { g } = gw(b);
    let attempts = 0;
    await expect(g.call({ key: "r", endpoint: "e", purpose: "p", estimatedCredits: 10, run: async () => { attempts++; throw new OlostepError("x", 503, "upstream", true); } })).rejects.toBeInstanceOf(OlostepError);
    expect(attempts).toBe(2);
    expect(b.reservedCredits).toBe(20);
  });

  it("does not retry non-retryable errors", async () => {
    const { g } = gw(budget(100));
    let attempts = 0;
    await expect(g.call({ key: "r", endpoint: "e", purpose: "p", estimatedCredits: 1, run: async () => { attempts++; throw new OlostepError("bad", 400, "bad", false); } })).rejects.toThrow();
    expect(attempts).toBe(1);
  });

  it("deduplicates identical requests", async () => {
    const b = budget(100);
    const { g, usage } = gw(b);
    let n = 0;
    const [a, c] = await Promise.all([
      g.call({ key: "same", endpoint: "e", purpose: "p", estimatedCredits: 5, run: async () => ++n }),
      g.call({ key: "same", endpoint: "e", purpose: "p", estimatedCredits: 5, run: async () => ++n }),
    ]);
    expect(a).toBe(1);
    expect(c).toBe(1);
    expect(b.reservedCredits).toBe(5);
    expect(usage.some((u) => u.status === "deduplicated")).toBe(true);
  });

  it("bounds concurrency", async () => {
    const { g } = gw(budget(100), new AbortController(), 2);
    let active = 0;
    let peak = 0;
    await Promise.all(Array.from({ length: 6 }, (_, i) => g.call({ key: `k${i}`, endpoint: "e", purpose: "p", estimatedCredits: 1,
      run: async () => { active++; peak = Math.max(peak, active); await new Promise((r) => setTimeout(r, 5)); active--; } })));
    expect(peak).toBeLessThanOrEqual(2);
  });

  it("cancels pending work", async () => {
    const controller = new AbortController();
    const { g } = gw(budget(100), controller);
    controller.abort();
    await expect(g.call({ key: "x", endpoint: "e", purpose: "p", estimatedCredits: 1, run: async () => 1 })).rejects.toBeInstanceOf(CancelledError);
  });

  it("records actual credits when the provider reports them", async () => {
    const b = budget(100);
    const { g } = gw(b);
    await g.call({ key: "x", endpoint: "e", purpose: "p", estimatedCredits: 11, run: async () => ({ c: 10 }), extractCredits: (r) => r.c });
    expect(b.actualCreditsReported).toBe(10);
  });
});
