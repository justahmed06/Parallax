import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { RunSchema, type Run, type RunSummary, type UnreadableRun } from "../shared/schemas.js";
import { assessCoverage } from "./research/coverage.js";

const ID_PATTERN = /^run_[a-f0-9]{16}$/;
export const HISTORY_LIMIT = 200;

export function isRunId(id: string): boolean {
  return ID_PATTERN.test(id);
}

export type ReadResult =
  | { ok: true; run: Run }
  | { ok: false; kind: "missing" | "invalid_json" | "invalid_shape" | "io"; error: string };

/** Thrown from inside `update` to abort without saving and answer with an HTTP status. */
export class StoreConflict extends Error {
  constructor(message: string, readonly status: number, readonly code: string, readonly extra: Record<string, unknown> = {}) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RETRY_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);

/** JSON-file persistence: one file per run, atomic writes, validated reads, per-run serialized updates. */
export class RunStore {
  private readonly runsDir: string;
  private writes = new Map<string, Promise<void>>();
  private locks = new Map<string, Promise<unknown>>();

  constructor(dataDir: string) {
    this.runsDir = path.join(dataDir, "runs");
  }

  private file(id: string): string {
    if (!isRunId(id)) throw new Error("Invalid run id");
    return path.join(this.runsDir, `${id}.json`);
  }

  /** Before the first modification of a Genesis (v1) record, keep a verified byte-for-byte backup. */
  private async backupLegacy(id: string, target: string): Promise<void> {
    if (!existsSync(target)) return;
    const backupDir = path.join(this.runsDir, ".backup");
    const backup = path.join(backupDir, `${id}.v1.json`);
    if (existsSync(backup)) return;
    const original = await readFile(target, "utf8");
    let legacy: boolean;
    try {
      legacy = (JSON.parse(original) as { schemaVersion?: number }).schemaVersion === undefined;
    } catch {
      legacy = true; // unreadable originals are preserved too
    }
    if (!legacy) return;
    await mkdir(backupDir, { recursive: true });
    await copyFile(target, backup);
    if ((await readFile(backup, "utf8")) !== original) throw new Error(`Backup verification failed for ${id}; refusing to modify the original.`);
  }

  async save(run: Run): Promise<void> {
    const prev = this.writes.get(run.id) ?? Promise.resolve();
    const next = prev.then(async () => {
      await mkdir(this.runsDir, { recursive: true });
      const target = this.file(run.id);
      await this.backupLegacy(run.id, target);
      const { compat: _compat, ...persisted } = run as Run & { compat?: unknown };
      const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
      await writeFile(tmp, JSON.stringify(persisted, null, 2), "utf8");
      // Windows can briefly lock a file that is being read; retry the atomic rename.
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(tmp, target);
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code ?? "";
          if (attempt >= 8 || !RETRY_CODES.has(code)) throw err;
          await sleep(25 * (attempt + 1));
        }
      }
    });
    this.writes.set(run.id, next.catch(() => undefined));
    return next;
  }

  /** Validated read. Distinguishes a missing record from an unreadable one. */
  async read(id: string): Promise<ReadResult> {
    if (!isRunId(id)) return { ok: false, kind: "missing", error: "Invalid run id" };
    let text: string | null = null;
    let lastError = "";
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        text = await readFile(this.file(id), "utf8");
        break;
      } catch (err) {
        const code = (err as NodeJS.ErrnoException).code ?? "";
        if (code === "ENOENT") return { ok: false, kind: "missing", error: "Run not found" };
        lastError = code || (err as Error).message;
        if (!RETRY_CODES.has(code)) break;
        await sleep(25 * (attempt + 1));
      }
    }
    if (text === null) return { ok: false, kind: "io", error: `Could not read the record (${lastError}).` };
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      return { ok: false, kind: "invalid_json", error: "The record is not valid JSON (it may have been truncated or edited by hand)." };
    }
    const parsed = RunSchema.safeParse(data);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { ok: false, kind: "invalid_shape", error: `The record does not match the run schema (${issue?.path.join(".") || "root"}: ${issue?.message ?? "invalid"}).` };
    }
    if (parsed.data.id !== id) return { ok: false, kind: "invalid_shape", error: "The record's id does not match its file name." };
    return { ok: true, run: parsed.data as Run };
  }

  async get(id: string): Promise<Run | null> {
    const r = await this.read(id);
    return r.ok ? r.run : null;
  }

  /**
   * Atomic per-run read-modify-write. Calls are serialized per run, so concurrent edits never overwrite each other; `fn` may
   * throw StoreConflict to refuse a stale or invalid change. Each successful update increments `revision`.
   */
  async update<T>(id: string, fn: (run: Run) => T | Promise<T>): Promise<{ run: Run; result: T }> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const task = prev.catch(() => undefined).then(async () => {
      const r = await this.read(id);
      if (!r.ok) throw new StoreConflict(r.error, r.kind === "missing" ? 404 : 422, r.kind);
      const run = r.run;
      const result = await fn(run);
      run.revision = (run.revision ?? 0) + 1;
      run.updatedAt = new Date().toISOString();
      await this.save(run);
      return { run, result };
    });
    this.locks.set(id, task.catch(() => undefined));
    return task;
  }

  /** Bounded, failure-isolated history: newest files first; one bad record never hides the others. */
  async list(limit = HISTORY_LIMIT): Promise<{ runs: RunSummary[]; unreadable: UnreadableRun[]; truncated: boolean }> {
    let files: string[];
    try {
      files = (await readdir(this.runsDir)).filter((f) => /^run_[a-f0-9]{16}\.json$/.test(f));
    } catch {
      return { runs: [], unreadable: [], truncated: false };
    }
    const stamped = await Promise.all(files.map(async (f) => ({ f, t: await stat(path.join(this.runsDir, f)).then((s) => s.mtimeMs, () => 0) })));
    stamped.sort((a, b) => b.t - a.t);
    const chosen = stamped.slice(0, limit);
    const runs: RunSummary[] = [];
    const unreadable: UnreadableRun[] = [];
    for (let i = 0; i < chosen.length; i += 8) {
      const batch = await Promise.all(chosen.slice(i, i + 8).map(async ({ f }) => ({ id: f.replace(/\.json$/, ""), r: await this.read(f.replace(/\.json$/, "")) })));
      for (const { id, r } of batch) {
        if (!r.ok) {
          if (r.kind !== "missing") unreadable.push({ id, unreadable: true, error: r.error });
          continue;
        }
        const run = r.run;
        runs.push({
          id: run.id, createdAt: run.createdAt, updatedAt: run.updatedAt, status: run.status, stage: run.stage,
          productName: String((run.input as { name?: unknown }).name ?? "Untitled"), recommendationCount: run.recommendations.length,
          approvedCount: run.recommendations.filter((x) => x.review.status === "approved").length,
          creditsReserved: run.budget.reservedCredits, legacy: run.schemaVersion === undefined,
          coverage: (run.coverage ?? assessCoverage(run)).level,
        });
      }
    }
    runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return { runs, unreadable, truncated: stamped.length > limit };
  }

  /**
   * After a restart no run can still be executing. Mark orphaned queued/running records as interrupted. Paid work is never
   * resumed automatically; the user can start a new run.
   */
  async recoverOrphans(activeIds: ReadonlySet<string> = new Set()): Promise<string[]> {
    const recovered: string[] = [];
    let files: string[];
    try {
      files = (await readdir(this.runsDir)).filter((f) => /^run_[a-f0-9]{16}\.json$/.test(f));
    } catch {
      return recovered;
    }
    for (const f of files) {
      const id = f.replace(/\.json$/, "");
      if (activeIds.has(id)) continue;
      const r = await this.read(id);
      if (!r.ok || (r.run.status !== "queued" && r.run.status !== "running")) continue;
      const run = r.run;
      const at = new Date().toISOString();
      run.status = "interrupted";
      run.error = "The server stopped while this run was in progress. Partial results are kept; research was not resumed automatically, and credits already reserved may have been charged.";
      run.progress.push({ at, stage: run.stage, level: "warn", message: "Run interrupted by a server restart; not resumed." });
      run.updatedAt = at;
      await this.save(run);
      recovered.push(id);
    }
    return recovered;
  }
}
