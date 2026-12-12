import { existsSync } from "node:fs";
import path from "node:path";

if (existsSync(".env")) {
  try {
    process.loadEnvFile(".env");
  } catch (err) {
    console.warn(`Could not load .env: ${(err as Error).message}`);
  }
}

/**
 * The MVP has no authentication, so it may only listen on a loopback interface (OMEGA-07). Returns an error message for any other
 * host. There is deliberately no override: exposing Parallax needs authentication and per-user budgets, which are out of scope.
 */
export function loopbackBindError(host: string): string | null {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (h === "localhost" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h)) return null;
  return `Refusing to start: HOST=${JSON.stringify(host)} is not a loopback address. Parallax has no authentication and spends paid credits, so it only binds to 127.0.0.1, ::1 or localhost.`;
}

const int = (v: string | undefined, fallback: number, min: number, max: number) => {
  const n = Number.parseInt(v ?? "", 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

export const config = {
  port: int(process.env.PORT, 8787, 1, 65535),
  host: process.env.HOST || "127.0.0.1",
  dataDir: path.resolve(process.env.PARALLAX_DATA_DIR || "data"),
  maxCreditsPerRun: int(process.env.PARALLAX_MAX_CREDITS_PER_RUN, 150, 20, 600),
  maxRequestsPerRun: int(process.env.PARALLAX_MAX_REQUESTS_PER_RUN, 40, 4, 120),
  maxCompetitors: 3,
  concurrency: int(process.env.PARALLAX_CONCURRENCY, 3, 1, 8),
  requestTimeoutMs: int(process.env.PARALLAX_REQUEST_TIMEOUT_MS, 60_000, 5_000, 180_000),
  maxRetries: 1,
  get olostepKey(): string {
    return (process.env.OLOSTEP_API_KEY ?? "").trim();
  },
};
