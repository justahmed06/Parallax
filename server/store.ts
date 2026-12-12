import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Run, RunSummary } from "../shared/schemas.js";

const ID_PATTERN = /^run_[a-f0-9]{16}$/;

export function isRunId(id: string): boolean {
  return ID_PATTERN.test(id);
}

/** Lightweight JSON-file persistence. One file per run, written atomically. */
export class RunStore {
  private readonly runsDir: string;
  private writes = new Map<string, Promise<void>>();

  constructor(dataDir: string) {
    this.runsDir = path.join(dataDir, "runs");
  }

  private file(id: string): string {
    if (!isRunId(id)) throw new Error("Invalid run id");
    return path.join(this.runsDir, `${id}.json`);
  }

  async save(run: Run): Promise<void> {
    const prev = this.writes.get(run.id) ?? Promise.resolve();
    const next = prev.then(async () => {
      await mkdir(this.runsDir, { recursive: true });
      const target = this.file(run.id);
      const tmp = `${target}.${process.pid}.tmp`;
      await writeFile(tmp, JSON.stringify(run, null, 2), "utf8");
      // Windows can briefly lock a file that is being read; retry the atomic rename.
      for (let attempt = 0; ; attempt++) {
        try {
          await rename(tmp, target);
          break;
        } catch (err) {
          const code = (err as NodeJS.ErrnoException).code;
          if (attempt >= 8 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw err;
          await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
        }
      }
    });
    this.writes.set(run.id, next.catch(() => undefined));
    return next;
  }

  async get(id: string): Promise<Run | null> {
    if (!isRunId(id)) return null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        return JSON.parse(await readFile(this.file(id), "utf8")) as Run;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
        await new Promise((r) => setTimeout(r, 25 * (attempt + 1)));
      }
    }
    return null;
  }

  async list(): Promise<RunSummary[]> {
    let files: string[];
    try {
      files = (await readdir(this.runsDir)).filter((f) => f.endsWith(".json"));
    } catch {
      return [];
    }
    const runs = await Promise.all(files.map((f) => this.get(f.replace(/\.json$/, ""))));
    return runs
      .filter((r): r is Run => !!r)
      .map((r) => ({
        id: r.id, createdAt: r.createdAt, updatedAt: r.updatedAt, status: r.status, stage: r.stage,
        productName: r.input.name, recommendationCount: r.recommendations.length,
        approvedCount: r.recommendations.filter((x) => x.review.status === "approved").length,
        creditsReserved: r.budget.reservedCredits,
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}
