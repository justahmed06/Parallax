import express, { type NextFunction, type Request, type Response } from "express";
import { ProductInputSchema, ProfilePatchSchema, ReviewPatchSchema, type Run, type Statement } from "../shared/schemas.js";
import { interpret } from "./compat.js";
import { existingCapabilityCheck } from "./decisions/recommend.js";
import { BriefUnavailableError, briefToMarkdown, buildBrief, selectedBriefs } from "./execution/brief.js";
import { APPROVAL_MEANING, AUTHORITY_DISABLED_MESSAGE, RELEASE_POLICY } from "./execution/policy.js";
import { authorizedScope, authorizedScopeHash, effectiveScope, scopeHash, validateAdoption } from "./execution/scope.js";
import { OlostepClient, OlostepError } from "./olostep/client.js";
import { executeRun, newRun, type PipelineDeps } from "./research/pipeline.js";
import { EvidenceRegistry } from "./research/evidence.js";
import { redactDiagnostic } from "./research/provenance.js";
import { cleanText } from "./research/text.js";
import { isRunId, StoreConflict, type RunStore } from "./store.js";

export interface AppDeps {
  store: RunStore;
  getApiKey: () => string;
  createClient?: (apiKey: string) => OlostepClient;
  defaults: PipelineDeps["defaults"];
  timeoutMs: number;
  retryDelayMs?: number;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function hostname(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  const m = hostHeader.match(/^(\[[^\]]+\]|[^:]+)(?::\d+)?$/);
  return m?.[1]?.toLowerCase() ?? null;
}

/** True for 127.0.0.0/8, ::1 and IPv4-mapped loopback. */
export function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.toLowerCase();
  return a === "::1" || /^127\.\d+\.\d+\.\d+$/.test(a) || /^::ffff:127\.\d+\.\d+\.\d+$/.test(a);
}

/** Refuse any connection whose physical peer is not this machine, whatever the headers claim (OMEGA-07). */
export function loopbackPeer(req: Request, res: Response, next: NextFunction): void {
  if (!isLoopbackAddress(req.socket.remoteAddress)) {
    res.status(403).json({ error: "Parallax accepts connections from this computer only." });
    return;
  }
  next();
}

/** Reject DNS-rebinding hosts, foreign origins, and mutating requests without the client header. */
export function localOnly(req: Request, res: Response, next: NextFunction): void {
  const host = hostname(req.headers.host);
  if (!host || !LOCAL_HOSTS.has(host)) {
    res.status(421).json({ error: "Parallax only accepts requests addressed to localhost." });
    return;
  }
  const origin = req.headers.origin;
  if (origin) {
    let ok: boolean;
    try {
      const o = new URL(origin);
      ok = (o.protocol === "http:" || o.protocol === "https:") && LOCAL_HOSTS.has(o.hostname === "::1" ? "[::1]" : o.hostname) && o.host === req.headers.host;
    } catch {
      ok = false;
    }
    if (!ok) {
      res.status(403).json({ error: "Cross-origin requests are not allowed." });
      return;
    }
  }
  if (req.method !== "GET" && req.method !== "HEAD" && req.headers["x-parallax-client"] !== "web") {
    res.status(403).json({ error: "Missing client header." });
    return;
  }
  next();
}

export function securityHeaders(production: boolean) {
  return (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Frame-Options", "DENY");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
    if (production) {
      res.setHeader(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      );
    }
    next();
  };
}

function zodMessage(err: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return err.issues.map((i) => `${i.path.map(String).join(".") || "input"}: ${i.message}`).join("; ");
}

export function createApi(deps: AppDeps) {
  const api = express.Router();
  const active = new Map<string, AbortController>();
  const createClient = deps.createClient ?? ((apiKey: string) => new OlostepClient({ apiKey, timeoutMs: deps.timeoutMs }));

  api.use(localOnly);
  api.use(express.json({ limit: "300kb" }));

  const runId = (req: Request, res: Response): string | null => {
    const id = String(req.params.id ?? "");
    if (!isRunId(id)) {
      res.status(400).json({ error: "Invalid run id." });
      return null;
    }
    return id;
  };

  const loadRun = async (req: Request, res: Response): Promise<Run | null> => {
    const id = runId(req, res);
    if (!id) return null;
    const r = await deps.store.read(id);
    if (!r.ok) {
      res.status(r.kind === "missing" ? 404 : 422).json({ error: r.kind === "missing" ? "Run not found." : r.error, code: r.kind });
      return null;
    }
    return r.run;
  };

  /** Map store refusals to HTTP answers. */
  const fail = (res: Response, err: unknown) => {
    if (err instanceof StoreConflict) return void res.status(err.status).json({ error: err.message, code: err.code, ...err.extra });
    throw err;
  };

  api.get("/health", (_req, res) => {
    res.json({ ok: true, olostepConfigured: !!deps.getApiKey(), defaults: deps.defaults, policy: { maxCreditsPerRun: deps.defaults.maxCredits, estimateCeiling: true }, activeRuns: [...active.keys()] });
  });

  api.get("/credits", async (_req, res) => {
    const key = deps.getApiKey();
    if (!key) return void res.status(503).json({ error: "OLOSTEP_API_KEY is not configured on the server.", code: "missing_credentials" });
    try {
      res.json(await createClient(key).credits());
    } catch (err) {
      res.status(502).json({ error: redactDiagnostic((err as Error).message) });
    }
  });

  api.get("/runs", async (_req, res) => {
    res.json(await deps.store.list());
  });

  api.post("/runs", async (req, res) => {
    const parsed = ProductInputSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: zodMessage(parsed.error) });
    const key = deps.getApiKey();
    if (!key) {
      return void res.status(503).json({
        error: "Live research requires OLOSTEP_API_KEY in the server's .env file. Parallax does not substitute simulated results.",
        code: "missing_credentials",
      });
    }
    // Admission is reserved synchronously, before any await, so overlapping requests cannot both start (OMEGA-09).
    if (active.size >= 1) return void res.status(409).json({ error: "A research run is already in progress. Wait for it to finish or cancel it.", code: "run_active" });
    let client: OlostepClient;
    try {
      client = createClient(key);
    } catch (err) {
      return void res.status(503).json({ error: (err as OlostepError).message });
    }
    const run = newRun(parsed.data, deps.defaults);
    const controller = new AbortController();
    active.set(run.id, controller);
    try {
      await deps.store.save(run);
    } catch (err) {
      active.delete(run.id);
      throw err;
    }
    void executeRun(run, { store: deps.store, client, defaults: deps.defaults, ...(deps.retryDelayMs !== undefined ? { retryDelayMs: deps.retryDelayMs } : {}) }, controller)
      .catch((e) => console.error("run crashed", redactDiagnostic(String(e))))
      .finally(() => active.delete(run.id));
    res.status(202).json({ id: run.id });
  });

  api.get("/runs/:id", async (req, res) => {
    const run = await loadRun(req, res);
    if (run) res.json(interpret(run));
  });

  api.post("/runs/:id/cancel", async (req, res) => {
    const id = runId(req, res);
    if (!id) return;
    const c = active.get(id);
    if (c) {
      c.abort();
      return void res.json({ ok: true, state: "cancelling" });
    }
    // Not running in this process: an orphan from a previous server process can be closed, never resumed (OMEGA-10).
    try {
      const { result } = await deps.store.update(id, (run) => {
        if (run.status !== "queued" && run.status !== "running") throw new StoreConflict("Run is not active.", 409, "not_active");
        run.status = "interrupted";
        run.error = "Marked interrupted: the run was not executing in this server process. Research was not resumed.";
        run.progress.push({ at: new Date().toISOString(), stage: run.stage, level: "warn", message: "Orphaned run closed by user; not resumed." });
        return "interrupted";
      });
      res.json({ ok: true, state: result });
    } catch (err) {
      fail(res, err);
    }
  });

  api.patch("/runs/:id/profile", async (req, res) => {
    const id = runId(req, res);
    if (!id) return;
    if (active.has(id)) return void res.status(409).json({ error: "Cannot edit while research is running.", code: "run_active" });
    const parsed = ProfilePatchSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: zodMessage(parsed.error) });
    const expected = parsed.data.expectedRevision ?? null;
    try {
      const { run } = await deps.store.update(id, (run) => {
        if (expected !== null && (run.revision ?? 0) !== expected) {
          throw new StoreConflict("This research changed since you opened it. Reload to see the latest version before editing.", 409, "revision_conflict", { revision: run.revision ?? 0 });
        }
        if (!run.profile) throw new StoreConflict("No profile.", 400, "no_profile");
        const p = run.profile;
        for (const field of ["purpose", "audience", "objectives", "philosophy", "constraints"] as const) {
          const value = parsed.data[field];
          if (value === undefined) continue;
          const kept: Statement[] = p[field].filter((s) => s.origin !== "user");
          p[field] = value ? [{ text: cleanText(value, 2_000), origin: "user", evidenceIds: [] }, ...kept] : kept;
        }
      });
      res.json(interpret(run));
    } catch (err) {
      fail(res, err);
    }
  });

  api.post("/runs/:id/recommendations/:rid/review", async (req, res) => {
    const id = runId(req, res);
    if (!id) return;
    if (active.has(id)) return void res.status(409).json({ error: "Wait for research to finish before reviewing.", code: "run_active" });
    const parsed = ReviewPatchSchema.safeParse(req.body);
    if (!parsed.success) return void res.status(400).json({ error: zodMessage(parsed.error) });
    const { status, note, scopeHash: shown, adopt } = parsed.data;
    try {
      const { run, result } = await deps.store.update(id, (run) => {
        const rec = run.recommendations.find((r) => r.id === req.params.rid);
        if (!rec) throw new StoreConflict("Recommendation not found.", 404, "not_found");
        const scope = effectiveScope(run, rec);
        const current = scopeHash(scope);
        // Approval binds the exact scope the reviewer saw. A stale view must be refreshed and re-reviewed (OMEGA-05).
        if (status === "approved" || (status !== "pending" && shown !== undefined)) {
          if (!shown) throw new StoreConflict("Approval must reference the scope you reviewed (scopeHash).", 400, "scope_required");
          if (shown !== current) throw new StoreConflict("The recommendation's effective scope changed since you reviewed it. Review the current scope and decide again.", 409, "scope_changed", { currentHash: current });
        }
        // Release policy: approval selects a proposal for further consideration. No generated line can be adopted into an
        // authorized scope, whatever the client sends; the adoption path is dormant (see execution/policy.ts).
        if (adopt.length && !RELEASE_POLICY.implementationAuthority) throw new StoreConflict(AUTHORITY_DISABLED_MESSAGE, 400, "authority_unavailable");
        if (status !== "approved" && adopt.length) throw new StoreConflict("Lines can only be adopted when approving.", 400, "invalid_adoption");
        const adoption = status === "approved" && RELEASE_POLICY.implementationAuthority ? validateAdoption(scope, adopt) : null;
        if (adoption) throw new StoreConflict(adoption.message, 400, adoption.code);
        // A proposal whose existing-capability premise the evidence does not establish cannot be selected as that proposal (P1-02).
        if (status === "approved") {
          const capability = existingCapabilityCheck({ run, registry: new EvidenceRegistry(run.evidence) }, rec);
          if (!capability.ok) throw new StoreConflict(`This ${rec.category} presumes an existing capability, but ${capability.reason}. It cannot be selected as proposed; review it as an investigation instead.`, 409, "evidence_insufficient");
        }
        const at = new Date().toISOString();
        const cleanNote = cleanText(note, 2_000);
        const adopted = [...new Set(adopt)].sort();
        rec.review = { status, note: cleanNote, reviewedAt: status === "pending" ? null : at };
        rec.approval = status === "approved"
          ? { scopeHash: current, approvedAt: at, note: cleanNote, authorizedFlagged: [], adopted, authorizedScopeHash: authorizedScopeHash(authorizedScope(scope, adopted)), scope, meaning: APPROVAL_MEANING }
          : null;
        rec.reviewHistory = [...(rec.reviewHistory ?? []), { status, note: cleanNote, at, scopeHash: status === "pending" ? null : current }];
        return rec;
      });
      res.json({ ...result, revision: run.revision });
    } catch (err) {
      fail(res, err);
    }
  });

  const send = (res: Response, format: unknown, base: string, json: unknown, md: () => string) => {
    if (format === "md") {
      res.setHeader("Content-Type", "text/markdown; charset=utf-8");
      res.setHeader("Content-Disposition", `attachment; filename="${base}.md"`);
      res.send(md());
    } else {
      res.setHeader("Content-Disposition", `attachment; filename="${base}.json"`);
      res.type("application/json").send(JSON.stringify(json, null, 2));
    }
  };

  // Execution packs (implementation authority) are unavailable in this release, in every format, individually and as a bundle.
  const packsDisabled = (_req: Request, res: Response) => void res.status(403).json({ error: AUTHORITY_DISABLED_MESSAGE, code: "implementation_authority_disabled" });
  api.get("/runs/:id/packs", packsDisabled);
  api.get("/runs/:id/packs/:rid", packsDisabled);

  api.get("/runs/:id/briefs", async (req, res) => {
    const run = await loadRun(req, res);
    if (!run) return;
    const briefs = selectedBriefs(run);
    if (!briefs.length) return void res.status(404).json({ error: "No current selections. Select (or re-review) at least one proposal in Decisions." });
    send(res, req.query.format, `parallax-${run.id}-briefs`, { schema: "parallax.product-evolution-brief-bundle/v1", runId: run.id, implementationAuthority: "none", briefs },
      () => briefs.map(briefToMarkdown).join("\n---\n\n"));
  });

  api.get("/runs/:id/briefs/:rid", async (req, res) => {
    const run = await loadRun(req, res);
    if (!run) return;
    const rec = run.recommendations.find((r) => r.id === req.params.rid);
    if (!rec) return void res.status(404).json({ error: "Recommendation not found." });
    try {
      const brief = buildBrief(run, rec);
      res.setHeader("X-Parallax-Scope-Hash", brief.humanReview.scopeHash);
      send(res, req.query.format, `parallax-${run.id}-${rec.id}-brief`, brief, () => briefToMarkdown(brief));
    } catch (err) {
      if (err instanceof BriefUnavailableError) return void res.status(403).json({ error: err.message, code: err.code });
      throw err;
    }
  });

  api.get("/runs/:id/export", async (req, res) => {
    const run = await loadRun(req, res);
    if (!run) return;
    res.setHeader("Content-Disposition", `attachment; filename="parallax-${run.id}-research.json"`);
    const { compat, ...record } = interpret(run);
    res.type("application/json").send(JSON.stringify({
      schema: "parallax.research-run/v2",
      releasePolicy: { implementationAuthority: "none", notice: "Research record for reference. Approvals in it mean selection for consideration; scope lines, adopted lines and recommendations are not implementation instructions." },
      record, currentInterpretation: compat,
    }, null, 2));
  });

  api.use((err: Error & { type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (err.type === "entity.too.large") return void res.status(413).json({ error: "Request body too large." });
    if (err.type === "entity.parse.failed") return void res.status(400).json({ error: "Invalid JSON body." });
    console.error(redactDiagnostic(err.stack ?? err.message, 2_000));
    res.status(500).json({ error: "Internal server error." });
  });

  return api;
}

export function createApp(deps: AppDeps, production = false) {
  const app = express();
  app.disable("x-powered-by");
  app.use(loopbackPeer);
  app.use(securityHeaders(production));
  app.use("/api", createApi(deps));
  return app;
}
