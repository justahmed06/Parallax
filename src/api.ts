import type { ProductInputRaw, Recommendation, ReviewStatus, Run, RunSummary, UnreadableRun } from "../shared/schemas";
import type { RunCompat } from "../server/compat";

export type RunView = Run & { compat: RunCompat };

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", "X-Parallax-Client": "web", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  let data: unknown;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; code?: string };
    throw new ApiError(d.error ?? `Request failed (${res.status})`, res.status, d.code);
  }
  return data as T;
}

export interface Health {
  ok: boolean;
  olostepConfigured: boolean;
  defaults: { maxCredits: number; maxRequests: number; maxCompetitors: number };
  activeRuns: string[];
}

export const api = {
  health: () => call<Health>("/health"),
  credits: () => call<{ credits: number | null; allowUsage: boolean | null }>("/credits"),
  listRuns: () => call<{ runs: RunSummary[]; unreadable: UnreadableRun[]; truncated: boolean }>("/runs"),
  getRun: (id: string) => call<RunView>(`/runs/${encodeURIComponent(id)}`),
  startRun: (input: ProductInputRaw) => call<{ id: string }>("/runs", { method: "POST", body: JSON.stringify(input) }),
  cancelRun: (id: string) => call<{ ok: boolean }>(`/runs/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" }),
  review: (id: string, rid: string, status: ReviewStatus, note: string, scopeHash?: string, authorizeFlagged: string[] = []) =>
    call<Recommendation & { revision: number }>(`/runs/${encodeURIComponent(id)}/recommendations/${encodeURIComponent(rid)}/review`, {
      method: "POST", body: JSON.stringify({ status, note, ...(scopeHash ? { scopeHash } : {}), authorizeFlagged }),
    }),
  patchProfile: (id: string, patch: Record<string, string | number>) => call<RunView>(`/runs/${encodeURIComponent(id)}/profile`, { method: "PATCH", body: JSON.stringify(patch) }),
  packText: async (id: string, rid: string) => {
    const res = await fetch(`/api/runs/${encodeURIComponent(id)}/packs/${encodeURIComponent(rid)}?format=md`);
    if (!res.ok) {
      const d = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
      throw new ApiError(d.error ?? "Pack unavailable", res.status, d.code);
    }
    return { text: await res.text(), scopeHash: res.headers.get("X-Parallax-Scope-Hash") };
  },
  packUrl: (id: string, rid: string, format: "md" | "json") => `/api/runs/${encodeURIComponent(id)}/packs/${encodeURIComponent(rid)}?format=${format}`,
  bundleUrl: (id: string, format: "md" | "json") => `/api/runs/${encodeURIComponent(id)}/packs?format=${format}`,
  exportUrl: (id: string) => `/api/runs/${encodeURIComponent(id)}/export`,
};
