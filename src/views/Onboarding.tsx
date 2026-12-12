import { useState, type FormEvent, type ReactNode } from "react";
import type { RunSummary } from "../../shared/schemas";
import { ApiError, api, type Health } from "../api";
import { Badge, Button, fmtTime, Mark } from "../components/ui";

const JOURNEY = ["Understand", "Discover", "Investigate", "Evaluate", "Verify", "Decide", "Review", "Execute"];

interface FormState {
  name: string;
  stage: "existing" | "idea";
  websiteUrl: string;
  repoUrl: string;
  description: string;
  audience: string;
  objectives: string;
  philosophy: string;
  constraints: string;
  capabilities: string;
  knownCompetitors: string;
  context: string;
  maxCredits: number;
  maxCompetitors: number;
}

const EMPTY: FormState = {
  name: "", stage: "existing", websiteUrl: "", repoUrl: "", description: "", audience: "", objectives: "", philosophy: "",
  constraints: "", capabilities: "", knownCompetitors: "", context: "", maxCredits: 150, maxCompetitors: 3,
};

function Field({ label, hint, children, id }: { label: string; hint?: string; children: ReactNode; id: string }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-3 text-sm text-ivory">
        <span>{label}</span>
        {hint && <span className="text-xs text-sage-dim">{hint}</span>}
      </label>
      {children}
    </div>
  );
}

export function Onboarding({ health, history, onStarted, onOpen }: { health: Health | null; history: RunSummary[]; onStarted: (id: string) => void; onOpen: (id: string) => void }) {
  const [f, setF] = useState<FormState>({ ...EMPTY, maxCredits: health?.defaults.maxCredits ?? 150 });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = <K extends keyof FormState>(k: K) => (v: FormState[K]) => setF((s) => ({ ...s, [k]: v }));
  const configured = health?.olostepConfigured ?? false;
  const canSubmit = f.name.trim() && (f.description.trim() || f.websiteUrl.trim() || f.repoUrl.trim() || f.context.trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { id } = await api.startRun({
        name: f.name, stage: f.stage, websiteUrl: f.websiteUrl || undefined, repoUrl: f.repoUrl || undefined,
        description: f.description, audience: f.audience, objectives: f.objectives, philosophy: f.philosophy,
        constraints: f.constraints, capabilities: f.capabilities, knownCompetitors: f.knownCompetitors, context: f.context,
        budget: { maxCredits: f.maxCredits, maxCompetitors: f.maxCompetitors },
      });
      onStarted(id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not start research.");
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-6xl px-5 pb-24 pt-10 sm:px-8 sm:pt-16">
      <section className="animate-rise grid gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
        <div className="lg:pt-6">
          <p className="eyebrow">Product Evolution Intelligence</p>
          <h1 className="display mt-3 text-5xl leading-[1.02] text-ivory sm:text-7xl">
            See beyond <em className="text-gold-bright">your</em> product.
          </h1>
          <p className="mt-6 max-w-xl text-[1.02rem] leading-relaxed text-sage">
            Parallax researches your competitive landscape, gathers evidence from the public web and checks it. It then tells you what is worth
            building, preserving, changing or avoiding, and why. Every conclusion links to its evidence. You approve what becomes work.
          </p>
          <ol className="mt-10 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4" aria-label="How Parallax works">
            {JOURNEY.map((s, i) => (
              <li key={s} className="flex items-baseline gap-2 border-t hairline pt-2.5">
                <span className="font-mono text-[0.65rem] text-gold">{String(i + 1).padStart(2, "0")}</span>
                <span className="text-sm text-ivory">{s}</span>
              </li>
            ))}
          </ol>
          <div className="mt-10 grid gap-4 text-sm text-sage sm:grid-cols-3">
            {[
              ["Evidence before assumptions", "A quote counts only when it is found in the page Parallax retrieved."],
              ["Unknown is not absent", "Missing evidence is reported as unknown. It never counts as a gap."],
              ["Human authority", "Nothing becomes an engineering task until you approve it."],
            ].map(([t, d]) => (
              <div key={t}>
                <p className="display text-lg text-ivory">{t}</p>
                <p className="mt-1 leading-relaxed">{d}</p>
              </div>
            ))}
          </div>
        </div>

        <form onSubmit={submit} className="glass rounded-2xl p-6 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.8)] sm:p-8" aria-labelledby="new-research">
          <div className="flex items-center justify-between">
            <h2 id="new-research" className="display text-2xl text-ivory">New research</h2>
            <Badge tone={configured ? "emerald" : "amber"} title={configured ? "Olostep API key detected on the server" : "OLOSTEP_API_KEY missing"}>
              {configured ? "Live research ready" : "API key required"}
            </Badge>
          </div>
          {!configured && health && (
            <p role="note" className="mt-4 rounded-lg border border-amber/30 bg-amber/[0.06] p-3 text-xs leading-relaxed text-sage">
              Add <code className="font-mono text-ivory">OLOSTEP_API_KEY</code> to a <code className="font-mono text-ivory">.env</code> file in the project root, then restart the server.
              Parallax never substitutes simulated results for live research.
            </p>
          )}

          <div className="mt-6 space-y-4">
            <Field id="name" label="Product name">
              <input id="name" className="field" required maxLength={200} value={f.name} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. Automation Desk" autoComplete="off" />
            </Field>
            <fieldset>
              <legend className="mb-1.5 text-sm text-ivory">Stage</legend>
              <div className="grid grid-cols-2 gap-2" role="radiogroup">
                {(["existing", "idea"] as const).map((s) => (
                  <label key={s} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm transition-colors ${f.stage === s ? "border-emerald/60 bg-emerald/[0.09] text-ivory" : "border-line text-sage hover:border-line-strong"}`}>
                    <input type="radio" name="stage" value={s} checked={f.stage === s} onChange={() => set("stage")(s)} className="sr-only" />
                    {s === "existing" ? "Existing product" : "Idea / pre-build"}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="web" label="Website" hint="optional">
                <input id="web" className="field" inputMode="url" value={f.websiteUrl} onChange={(e) => set("websiteUrl")(e.target.value)} placeholder="https://…" />
              </Field>
              <Field id="repo" label="Public repository" hint="optional">
                <input id="repo" className="field" inputMode="url" value={f.repoUrl} onChange={(e) => set("repoUrl")(e.target.value)} placeholder="https://github.com/…" />
              </Field>
            </div>
            <Field id="desc" label="What it does" hint="your words">
              <textarea id="desc" className="field min-h-24 resize-y" maxLength={4000} value={f.description} onChange={(e) => set("description")(e.target.value)} placeholder="Purpose, who it serves, and what makes it different." />
            </Field>

            <details className="group rounded-lg border hairline">
              <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-sm text-sage hover:text-ivory">
                <span>Deeper context <span className="text-sage-dim">— audience, philosophy, constraints, competitors</span></span>
                <span className="font-mono text-gold transition-transform group-open:rotate-45" aria-hidden="true">+</span>
              </summary>
              <div className="space-y-4 border-t hairline p-3">
                <Field id="aud" label="Target audience"><input id="aud" className="field" value={f.audience} onChange={(e) => set("audience")(e.target.value)} /></Field>
                <Field id="obj" label="Objectives"><textarea id="obj" className="field min-h-16" value={f.objectives} onChange={(e) => set("objectives")(e.target.value)} /></Field>
                <Field id="phil" label="Product philosophy"><textarea id="phil" className="field min-h-16" value={f.philosophy} onChange={(e) => set("philosophy")(e.target.value)} /></Field>
                <Field id="con" label="Constraints" hint="one per line"><textarea id="con" className="field min-h-16" value={f.constraints} onChange={(e) => set("constraints")(e.target.value)} /></Field>
                <Field id="cap" label={f.stage === "idea" ? "Proposed capabilities" : "Capabilities"} hint="one per line"><textarea id="cap" className="field min-h-16" value={f.capabilities} onChange={(e) => set("capabilities")(e.target.value)} /></Field>
                <Field id="comp" label="Known competitors" hint="optional · Parallax discovers others"><textarea id="comp" className="field min-h-14" value={f.knownCompetitors} onChange={(e) => set("knownCompetitors")(e.target.value)} placeholder="Name or URL, one per line" /></Field>
                <Field id="ctx" label="Pasted documentation or context" hint="treated as user-provided"><textarea id="ctx" className="field min-h-20 font-mono text-xs" maxLength={20000} value={f.context} onChange={(e) => set("context")(e.target.value)} /></Field>
              </div>
            </details>

            <details className="group rounded-lg border hairline">
              <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2.5 text-sm text-sage hover:text-ivory">
                <span>Research budget <span className="font-mono text-xs text-sage-dim">≤ {f.maxCredits} credits · {f.maxCompetitors} competitors</span></span>
                <span className="font-mono text-gold transition-transform group-open:rotate-45" aria-hidden="true">+</span>
              </summary>
              <div className="grid gap-4 border-t hairline p-3 sm:grid-cols-2">
                <Field id="cr" label="Max estimated credits">
                  <input id="cr" type="number" className="field font-mono" min={40} max={600} step={10} value={f.maxCredits} onChange={(e) => set("maxCredits")(Number(e.target.value))} />
                </Field>
                <Field id="mc" label="Competitors to investigate">
                  <input id="mc" type="number" className="field font-mono" min={1} max={5} value={f.maxCompetitors} onChange={(e) => set("maxCompetitors")(Number(e.target.value))} />
                </Field>
                <p className="text-xs leading-relaxed text-sage-dim sm:col-span-2">
                  Credits are reserved before every request, retries included. A typical run uses about 2 page reads, 1 search, 2 synthesis calls and one structured
                  extraction per entity, roughly 110–130 credits with 3 competitors. The run stops issuing requests when the budget is reached.
                </p>
              </div>
            </details>
          </div>

          {error && <p role="alert" className="mt-4 rounded-lg border border-crimson/40 bg-crimson/[0.08] p-3 text-sm text-crimson-text">{error}</p>}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              className="text-xs text-sage-dim underline decoration-line-strong underline-offset-4 hover:text-gold-bright"
              onClick={() => setF((s) => ({ ...s, name: "Automation Desk", stage: "existing", websiteUrl: "https://justahmed06.github.io/automation-desk/", repoUrl: "https://github.com/justahmed06/automation-desk", description: "A Windows desktop automation product for generating certificates and delivering them via Gmail." }))}
            >
              Fill in example inputs (Automation Desk)
            </button>
            <Button type="submit" variant="primary" disabled={!canSubmit || busy || !configured}>
              {busy ? "Starting…" : "Begin research"}
              <span aria-hidden="true">→</span>
            </Button>
          </div>
        </form>
      </section>

      {history.length > 0 && (
        <section className="mt-20" aria-labelledby="history">
          <div className="gold-rule mb-8" />
          <h2 id="history" className="eyebrow mb-4">Research history</h2>
          <ul className="divide-y divide-line overflow-hidden rounded-xl border hairline">
            {history.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} className="flex w-full flex-wrap items-center gap-x-6 gap-y-1 bg-surface/40 px-5 py-4 text-left transition-colors hover:bg-surface">
                  <span className="display min-w-40 flex-1 text-xl text-ivory">{r.productName}</span>
                  <Badge tone={r.status === "completed" ? "emerald" : r.status === "failed" ? "crimson" : r.status === "running" ? "gold" : "amber"}>{r.status}</Badge>
                  <span className="font-mono text-xs text-sage">{r.recommendationCount} decisions · {r.approvedCount} approved</span>
                  <span className="font-mono text-xs text-sage-dim">{r.creditsReserved} cr</span>
                  <span className="font-mono text-xs text-sage-dim">{fmtTime(r.createdAt)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-20 flex items-center gap-3 text-xs text-sage-dim">
        <Mark size={18} /> Parallax runs locally. Research is performed live through Olostep. Your API key never leaves the server.
      </footer>
    </div>
  );
}
