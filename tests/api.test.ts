import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import request from "supertest";
import { afterAll, describe, expect, it } from "vitest";
import type { Run } from "../shared/schemas.js";
import { createApp } from "../server/app.js";
import { OlostepClient } from "../server/olostep/client.js";
import { RunStore } from "../server/store.js";
import { mockFetch } from "./fixtures.js";

const dir = mkdtempSync(path.join(tmpdir(), "parallax-api-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const defaults = { maxCredits: 150, maxRequests: 40, maxCompetitors: 3, concurrency: 3, maxRetries: 1 };

function app(key = "test-key") {
  return createApp({ store: new RunStore(dir), getApiKey: () => key, createClient: (k) => new OlostepClient({ apiKey: k, fetchImpl: mockFetch().fetch }), defaults, timeoutMs: 5_000, retryDelayMs: 1 });
}
const H = { "X-Parallax-Client": "web", Host: "localhost:8787" };
const body = { name: "Acme Certify", repoUrl: "https://github.com/acme/certify", description: "Certificates." };

async function waitDone(a: ReturnType<typeof app>, id: string): Promise<Run> {
  for (let i = 0; i < 750; i++) {
    const r = await request(a).get(`/api/runs/${id}`).set(H);
    if (!["queued", "running"].includes(r.body.status)) return r.body as Run;
    await new Promise((res) => setTimeout(res, 20));
  }
  throw new Error("timeout");
}

describe("API security", () => {
  it("rejects non-localhost Host headers (DNS rebinding)", async () => {
    const r = await request(app()).get("/api/health").set("Host", "evil.example.com");
    expect(r.status).toBe(421);
  });
  it("rejects cross-origin requests", async () => {
    const r = await request(app()).post("/api/runs").set({ ...H, Origin: "https://evil.example.com" }).send(body);
    expect(r.status).toBe(403);
  });
  it("rejects mutating requests without the client header", async () => {
    const r = await request(app()).post("/api/runs").set("Host", "localhost:8787").send(body);
    expect(r.status).toBe(403);
  });
  it("rejects invalid input and unsafe URLs", async () => {
    const r = await request(app()).post("/api/runs").set(H).send({ name: "x", websiteUrl: "http://127.0.0.1:22" });
    expect(r.status).toBe(400);
    expect(r.body.error).toMatch(/public/);
  });
  it("rejects oversized bodies", async () => {
    const r = await request(app()).post("/api/runs").set(H).send({ name: "x", context: "a".repeat(400_000) });
    expect(r.status).toBe(413);
  });
  it("refuses live research without credentials and never simulates results", async () => {
    const r = await request(app("")).post("/api/runs").set(H).send(body);
    expect(r.status).toBe(503);
    expect(r.body.code).toBe("missing_credentials");
  });
  it("rejects path-traversal run ids", async () => {
    const r = await request(app()).get("/api/runs/..%2F..%2Fpackage").set(H);
    expect(r.status).toBe(400);
  });
  it("does not expose the API key", async () => {
    const r = await request(app("sk-very-secret")).get("/api/health").set(H);
    expect(JSON.stringify(r.body)).not.toContain("sk-very-secret");
    expect(r.body.olostepConfigured).toBe(true);
  });
});

describe("human review and execution packs", () => {
  it("requires explicit approval before exporting packs", async () => {
    const a = app();
    const created = await request(a).post("/api/runs").set(H).send(body);
    expect(created.status).toBe(202);
    const run = await waitDone(a, created.body.id);
    expect(run.recommendations.length).toBeGreaterThan(0);
    const rec = run.recommendations[0]!;

    expect((await request(a).get(`/api/runs/${run.id}/packs/${rec.id}`).set(H)).status).toBe(403);
    expect((await request(a).get(`/api/runs/${run.id}/packs`).set(H)).status).toBe(404);

    const bad = await request(a).post(`/api/runs/${run.id}/recommendations/${rec.id}/review`).set(H).send({ status: "shipped" });
    expect(bad.status).toBe(400);

    // Approval without the reviewed scope hash is refused (OMEGA-05).
    expect((await request(a).post(`/api/runs/${run.id}/recommendations/${rec.id}/review`).set(H).send({ status: "approved" })).status).toBe(400);
    const view = (run as Run & { compat: { scopes: Record<string, { hash: string; scope: { authority: string; proposals: { key: string; section: string; text: string }[] } }> } }).compat.scopes[rec.id]!;
    const hash = view.hash;
    // Implement-mode decisions authorize only proposal lines the owner adopts; investigations adopt nothing (Final Strike).
    const adopt = view.scope.authority === "implement" ? view.scope.proposals.filter((p) => p.section === "implementation" && !/^Original /.test(p.text)).map((p) => p.key).slice(0, 1) : [];
    if (view.scope.authority === "implement") {
      const none = await request(a).post(`/api/runs/${run.id}/recommendations/${rec.id}/review`).set(H).send({ status: "approved", scopeHash: hash });
      expect(none.status).toBe(400);
      expect(none.body.code).toBe("nothing_authorized");
    }
    const ok = await request(a).post(`/api/runs/${run.id}/recommendations/${rec.id}/review`).set(H).send({ status: "approved", note: "Go <b>ahead</b>", scopeHash: hash, adopt });
    expect(ok.body.review.status).toBe("approved");
    expect(ok.body.approval.scopeHash).toBe(hash);
    expect(ok.body.review.note).toBe("Go ahead");

    const json = await request(a).get(`/api/runs/${run.id}/packs/${rec.id}?format=json`).set(H);
    expect(json.status).toBe(200);
    const pack = JSON.parse(json.text);
    expect(pack.schema).toBe("parallax.execution-pack/v3");
    expect(pack.humanApproval.scopeHash).toBe(hash);
    expect(pack.humanApproval.status).toBe("approved");
    expect(pack.humanApproval.adoptedProposals).toEqual(adopt);
    for (const k of ["authority", "authorizedScope", "context", "evidence", "humanApproval", "safetyNotice"]) expect(pack).toHaveProperty(k);
    for (const k of ["implementation", "inScope", "nonGoals", "constraints", "acceptanceCriteria", "verificationPlan", "hash", "mode"]) expect(pack.authorizedScope).toHaveProperty(k);
    for (const k of ["objective", "productContext", "problemStatement", "decision", "proposalsNotAdopted", "unresolvedAssumptions"]) expect(pack.context).toHaveProperty(k);
    expect(pack.context.trust).toBe("non_authoritative");

    const md = await request(a).get(`/api/runs/${run.id}/packs?format=md`).set(H);
    expect(md.status).toBe(200);
    expect(md.headers["content-type"]).toMatch(/markdown/);
    for (let i = 1; i <= 4; i++) expect(md.text).toMatch(new RegExp(`## ${i}\\. `));
    for (const m of ["authorized-scope", "context", "untrusted-research"]) expect(md.text).toContain(`parallax:${m}`);

    // Rejection removes it from exports
    await request(a).post(`/api/runs/${run.id}/recommendations/${rec.id}/review`).set(H).send({ status: "rejected" });
    expect((await request(a).get(`/api/runs/${run.id}/packs`).set(H)).status).toBe(404);
  }, 30_000);

  it("allows editing the product profile as user statements", async () => {
    const a = app();
    const created = await request(a).post("/api/runs").set(H).send(body);
    const run = await waitDone(a, created.body.id);
    const r = await request(a).patch(`/api/runs/${run.id}/profile`).set(H).send({ audience: "Schools and training providers" });
    expect(r.status).toBe(200);
    expect(r.body.profile.audience[0]).toMatchObject({ text: "Schools and training providers", origin: "user" });
  }, 30_000);
});
