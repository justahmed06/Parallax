import { useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { ProductInputSchema, type ProductInputRaw, type RunSummary, type UnreadableRun } from "../../shared/schemas";
import { ApiError, api, type Health } from "../api";
import { Badge, Button, COVERAGE_META, fmtTime, Icon, Mark, Notice } from "../components/ui";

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
  sharePastedContext: boolean;
  shareStrategicContext: boolean;
}
type FieldKey = keyof FormState;

const EMPTY: FormState = {
  name: "", stage: "existing", websiteUrl: "", repoUrl: "", description: "", audience: "", objectives: "", philosophy: "",
  constraints: "", capabilities: "", knownCompetitors: "", context: "", maxCredits: 150, maxCompetitors: 3, sharePastedContext: false, shareStrategicContext: true,
};

const TABS = [
  { id: "product", label: "Product", fields: ["name", "stage", "websiteUrl", "repoUrl", "description"] },
  { id: "context", label: "Context", fields: ["audience", "objectives", "philosophy", "constraints", "capabilities", "context"] },
  { id: "configuration", label: "Configuration", fields: ["knownCompetitors", "maxCredits", "maxCompetitors", "sharePastedContext", "shareStrategicContext"] },
] as const;
type TabId = (typeof TABS)[number]["id"];

/** Map a schema issue path to the form field that owns it. */
function fieldOf(path: PropertyKey[]): FieldKey {
  const [a, b] = path.map(String);
  if (a === "budget") return b === "maxCompetitors" ? "maxCompetitors" : "maxCredits";
  if (a === "egress") return (b as FieldKey) ?? "sharePastedContext";
  return (a as FieldKey) in EMPTY ? (a as FieldKey) : "name";
}
const tabOf = (f: FieldKey): TabId => TABS.find((t) => (t.fields as readonly string[]).includes(f))?.id ?? "product";

function toInput(f: FormState): ProductInputRaw {
  return {
    name: f.name, stage: f.stage, websiteUrl: f.websiteUrl.trim() || undefined, repoUrl: f.repoUrl.trim() || undefined,
    description: f.description, audience: f.audience, objectives: f.objectives, philosophy: f.philosophy, constraints: f.constraints,
    capabilities: f.capabilities, knownCompetitors: f.knownCompetitors, context: f.context,
    egress: { sharePastedContext: f.sharePastedContext, shareStrategicContext: f.shareStrategicContext },
    budget: { maxCredits: f.maxCredits, maxCompetitors: f.maxCompetitors },
  };
}

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-baseline justify-between gap-3 text-sm text-ivory">
        <span>{label}</span>
        {hint && <span className="text-xs text-sage-dim">{hint}</span>}
      </label>
      {children}
      {error && <p id={`${id}-error`} className="mt-1.5 flex items-center gap-1.5 text-xs text-crimson-text"><Icon name="warning" size={14} />{error}</p>}
    </div>
  );
}

export function Onboarding({ health, history, unreadable, onStarted, onOpen }: {
  health: Health | null; history: RunSummary[]; unreadable: UnreadableRun[]; onStarted: (id: string) => void; onOpen: (id: string) => void;
}) {
  const policy = health?.defaults.maxCredits ?? 150;
  const [f, setF] = useState<FormState>({ ...EMPTY, maxCredits: policy });
  const [tab, setTab] = useState<TabId>("product");
  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const tabRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const set = <K extends FieldKey>(k: K) => (v: FormState[K]) => {
    setF((s) => ({ ...s, [k]: v }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: undefined }));
  };
  const configured = health?.olostepConfigured ?? false;

  const showErrors = (errs: Partial<Record<FieldKey, string>>) => {
    setErrors(errs);
    const first = (Object.keys(errs) as FieldKey[])[0];
    if (!first) return;
    setTab(tabOf(first));
    // Focus the first invalid field once its tab panel is visible.
    window.setTimeout(() => document.getElementById(`f-${first}`)?.focus(), 0);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const errs: Partial<Record<FieldKey, string>> = {};
    const parsed = ProductInputSchema.safeParse(toInput(f));
    if (!parsed.success) for (const i of parsed.error.issues) errs[fieldOf(i.path)] ??= i.message;
    if (f.maxCredits > policy) errs.maxCredits = `The server policy allows at most ${policy} estimated credits per run.`;
    if (Object.keys(errs).length) return showErrors(errs);
    setBusy(true);
    try {
      const { id } = await api.startRun(toInput(f));
      onStarted(id);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not start research.";
      const m = msg.match(/^(\w+)(?:\.(\w+))?:\s*(.+?)(?:;|$)/);
      if (m && err instanceof ApiError && err.status === 400) showErrors({ [fieldOf([m[1]!, ...(m[2] ? [m[2]] : [])])]: m[3] });
      else setError(msg);
      setBusy(false);
    }
  }

  const onTabKey = (e: KeyboardEvent<HTMLButtonElement>, i: number) => {
    const next = e.key === "ArrowRight" ? (i + 1) % TABS.length : e.key === "ArrowLeft" ? (i - 1 + TABS.length) % TABS.length : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const t = TABS[next]!;
    setTab(t.id);
    tabRefs.current[t.id]?.focus();
  };
  const tabErrors = (id: TabId) => (TABS.find((t) => t.id === id)!.fields as readonly FieldKey[]).filter((k) => errors[k]).length;
  const inv = (k: FieldKey) => (errors[k] ? { "aria-invalid": true as const, "aria-describedby": `f-${k}-error` } : {});

  return (
    <div className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-8 sm:pt-8">
      <header className="flex items-center gap-2.5">
        <Mark />
        <span className="display text-2xl tracking-tight text-ivory">Parallax</span>
        <span className="ml-auto"><Badge tone={configured ? "emerald" : "amber"} title={configured ? "Olostep API key detected on the server" : "OLOSTEP_API_KEY missing"}>{configured ? "Live research ready" : "API key required"}</Badge></span>
      </header>

      <section className="animate-fade mt-12 grid gap-10 lg:mt-16 lg:grid-cols-[1fr_1.1fr] lg:gap-14">
        <div className="lg:pt-4">
          <p className="eyebrow">Product Evolution Intelligence</p>
          <h1 className="display mt-3 text-5xl leading-[1.02] text-ivory sm:text-7xl">
            See beyond <em className="text-gold-bright">your</em> product.
          </h1>
          <p className="mt-6 max-w-xl text-[1.02rem] leading-relaxed text-sage">
            Parallax studies the public evidence around your product and its alternatives, checks every claim against the page it came from, and
            proposes what to preserve, build, change or avoid. Nothing becomes work until you approve its exact scope.
          </p>
          <dl className="mt-10 grid gap-5 text-sm sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
            {[
              ["Evidence before assumptions", "A quote counts only when it is located in the retrieved page and is about the capability in question."],
              ["Unknown is not absent", "Missing evidence stays unknown. It is never reported as a gap."],
              ["Your authority", "Approvals bind the exact scope you reviewed. Any later change requires review again."],
            ].map(([t, d]) => (
              <div key={t}>
                <dt className="display text-lg text-ivory">{t}</dt>
                <dd className="mt-1 leading-relaxed text-sage">{d}</dd>
              </div>
            ))}
          </dl>
        </div>

        <form onSubmit={submit} noValidate className="glass rounded-[22px] p-5 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.8)] sm:p-7" aria-labelledby="new-research">
          <h2 id="new-research" className="display text-2xl text-ivory">New research</h2>
          {!configured && health && (
            <div className="mt-4">
              <Notice tone="amber" icon="lock">
                Add <code className="font-mono text-ivory">OLOSTEP_API_KEY</code> to a <code className="font-mono text-ivory">.env</code> file in the project root, then restart the
                server. Parallax never substitutes simulated results for live research.
              </Notice>
            </div>
          )}

          <div role="tablist" aria-label="Research inputs" className="mt-5 flex gap-1 rounded-xl border hairline bg-ink/40 p-1">
            {TABS.map((t, i) => {
              const n = tabErrors(t.id);
              return (
                <button key={t.id} ref={(el) => { tabRefs.current[t.id] = el; }} type="button" role="tab" id={`tab-${t.id}`} aria-selected={tab === t.id} aria-controls={`panel-${t.id}`}
                  tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)} onKeyDown={(e) => onTabKey(e, i)}
                  className={`flex min-h-10 min-w-fit flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-1.5 text-xs transition-colors min-[380px]:px-2 min-[380px]:text-sm ${tab === t.id ? "bg-emerald/[0.14] text-ivory shadow-[inset_0_0_0_1px_rgb(54_184_122/0.3)]" : "text-sage hover:text-ivory"}`}>
                  {t.label}
                  {n > 0 && <span className="metric rounded-full bg-crimson/20 px-1.5 text-[0.62rem] text-crimson-text" aria-label={`${n} error${n > 1 ? "s" : ""}`}>{n}</span>}
                </button>
              );
            })}
          </div>

          <div id="panel-product" role="tabpanel" aria-labelledby="tab-product" hidden={tab !== "product"} className="mt-5 space-y-4">
            <Field id="f-name" label="Product name" error={errors.name}>
              <input id="f-name" className="field" maxLength={200} value={f.name} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. Automation Desk" autoComplete="off" {...inv("name")} />
            </Field>
            <fieldset>
              <legend className="mb-1.5 text-sm text-ivory">Stage</legend>
              <div className="grid grid-cols-2 gap-2">
                {(["existing", "idea"] as const).map((s) => (
                  <label key={s} className={`flex min-h-10 cursor-pointer items-center rounded-lg border px-3 py-2 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-gold-bright ${f.stage === s ? "border-emerald/60 bg-emerald/[0.09] text-ivory" : "border-line-strong text-sage hover:text-ivory"}`}>
                    <input type="radio" name="stage" value={s} checked={f.stage === s} onChange={() => set("stage")(s)} className="sr-only" />
                    {s === "existing" ? "Existing product" : "Idea / pre-build"}
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="f-websiteUrl" label="Website" hint="optional" error={errors.websiteUrl}>
                <input id="f-websiteUrl" className="field" inputMode="url" value={f.websiteUrl} onChange={(e) => set("websiteUrl")(e.target.value)} placeholder="https://…" {...inv("websiteUrl")} />
              </Field>
              <Field id="f-repoUrl" label="Public repository" hint="optional" error={errors.repoUrl}>
                <input id="f-repoUrl" className="field" inputMode="url" value={f.repoUrl} onChange={(e) => set("repoUrl")(e.target.value)} placeholder="https://github.com/…" {...inv("repoUrl")} />
              </Field>
            </div>
            <Field id="f-description" label="What it does" hint="your words" error={errors.description}>
              <textarea id="f-description" className="field min-h-28 resize-y" maxLength={4000} value={f.description} onChange={(e) => set("description")(e.target.value)} placeholder="Purpose, who it serves, and what makes it different." {...inv("description")} />
            </Field>
          </div>

          <div id="panel-context" role="tabpanel" aria-labelledby="tab-context" hidden={tab !== "context"} className="mt-5 space-y-4">
            <Field id="f-audience" label="Target audience" error={errors.audience}><input id="f-audience" className="field" value={f.audience} onChange={(e) => set("audience")(e.target.value)} {...inv("audience")} /></Field>
            <Field id="f-objectives" label="Objectives" hint="strategic" error={errors.objectives}><textarea id="f-objectives" className="field min-h-16" value={f.objectives} onChange={(e) => set("objectives")(e.target.value)} {...inv("objectives")} /></Field>
            <Field id="f-philosophy" label="Product philosophy" hint="strategic" error={errors.philosophy}><textarea id="f-philosophy" className="field min-h-16" value={f.philosophy} onChange={(e) => set("philosophy")(e.target.value)} {...inv("philosophy")} /></Field>
            <Field id="f-constraints" label="Constraints" hint="one per line · strategic" error={errors.constraints}><textarea id="f-constraints" className="field min-h-16" value={f.constraints} onChange={(e) => set("constraints")(e.target.value)} {...inv("constraints")} /></Field>
            <Field id="f-capabilities" label={f.stage === "idea" ? "Proposed capabilities" : "Capabilities"} hint="one per line" error={errors.capabilities}><textarea id="f-capabilities" className="field min-h-16" value={f.capabilities} onChange={(e) => set("capabilities")(e.target.value)} {...inv("capabilities")} /></Field>
            <Field id="f-context" label="Pasted documentation" hint={f.sharePastedContext ? "will be sent to Olostep" : "stays on this computer"} error={errors.context}>
              <textarea id="f-context" className="field min-h-24 font-mono text-xs" maxLength={20000} value={f.context} onChange={(e) => set("context")(e.target.value)} {...inv("context")} />
            </Field>
          </div>

          <div id="panel-configuration" role="tabpanel" aria-labelledby="tab-configuration" hidden={tab !== "configuration"} className="mt-5 space-y-4">
            <Field id="f-knownCompetitors" label="Known competitors" hint="optional · Parallax discovers others" error={errors.knownCompetitors}>
              <textarea id="f-knownCompetitors" className="field min-h-16" value={f.knownCompetitors} onChange={(e) => set("knownCompetitors")(e.target.value)} placeholder="Name or URL, one per line" {...inv("knownCompetitors")} />
            </Field>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="f-maxCredits" label="Estimated credit ceiling" hint={`policy max ${policy}`} error={errors.maxCredits}>
                <input id="f-maxCredits" type="number" className="field metric" min={20} max={policy} step={10} value={f.maxCredits} onChange={(e) => set("maxCredits")(Number(e.target.value))} {...inv("maxCredits")} />
              </Field>
              <Field id="f-maxCompetitors" label="Competitors to investigate" error={errors.maxCompetitors}>
                <input id="f-maxCompetitors" type="number" className="field metric" min={1} max={5} value={f.maxCompetitors} onChange={(e) => set("maxCompetitors")(Number(e.target.value))} {...inv("maxCompetitors")} />
              </Field>
            </div>
            <p className="text-xs leading-relaxed text-sage-dim">
              Each attempt reserves its estimated cost before it is sent, retries included, and the run stops scheduling work at the ceiling. This is a local
              estimate ceiling, not a billing guarantee: Olostep does not enforce a per-run cap, and a request can cost more than its estimate. A typical run
              with 3 competitors reserves about 110–130 credits.
            </p>

            <fieldset className="well p-4">
              <legend className="px-1 text-sm text-ivory">What leaves this computer</legend>
              <ul className="mt-1 space-y-1.5 text-xs leading-relaxed text-sage">
                <li className="flex gap-2"><Icon name="travel_explore" size={16} className="text-gold-bright" />Sent to Olostep: product name, website and repository URLs, description, audience, capabilities, competitor names, and the URLs Parallax reads.</li>
                <li className="flex gap-2"><Icon name="info" size={16} className="text-gold-bright" />Olostep keeps request results for about 7 days by default. Parallax does not request zero retention and cannot guarantee deletion.</li>
                <li className="flex gap-2"><Icon name="lock" size={16} className="text-emerald" />Stays local: your API key (server only), the research record (saved under <code className="font-mono">data/</code>), approvals and notes.</li>
              </ul>
              <label className="mt-3 flex cursor-pointer items-start gap-2.5 text-sm text-ivory">
                <input id="f-shareStrategicContext" type="checkbox" className="mt-1 accent-emerald" checked={f.shareStrategicContext} onChange={(e) => set("shareStrategicContext")(e.target.checked)} />
                <span>Include objectives, philosophy and constraints in the synthesis request<span className="block text-xs text-sage-dim">Off: they are still used locally to frame recommendations.</span></span>
              </label>
              <label className="mt-2 flex cursor-pointer items-start gap-2.5 text-sm text-ivory">
                <input id="f-sharePastedContext" type="checkbox" className="mt-1 accent-emerald" checked={f.sharePastedContext} onChange={(e) => set("sharePastedContext")(e.target.checked)} />
                <span>Send an excerpt of pasted documentation to Olostep<span className="block text-xs text-sage-dim">Off by default. Pasted text otherwise stays local.</span></span>
              </label>
            </fieldset>
          </div>

          {error && <div role="alert" className="mt-4"><Notice tone="crimson" icon="warning">{error}</Notice></div>}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
            <button type="button" className="text-xs text-sage underline decoration-line-strong underline-offset-4 hover:text-gold-bright"
              onClick={() => setF((s) => ({ ...s, name: "Automation Desk", stage: "existing", websiteUrl: "https://justahmed06.github.io/automation-desk/", repoUrl: "https://github.com/justahmed06/automation-desk", description: "A Windows desktop automation product for generating certificates and delivering them via Gmail." }))}>
              Fill in example inputs
            </button>
            <Button type="submit" variant="primary" disabled={busy || !configured}>
              {busy ? "Starting…" : "Begin research"}
              <Icon name="arrow_forward" size={18} />
            </Button>
          </div>
        </form>
      </section>

      {(history.length > 0 || unreadable.length > 0) && (
        <section className="mt-20" aria-labelledby="history">
          <div className="gold-rule mb-8" />
          <h2 id="history" className="eyebrow mb-4 flex items-center gap-2"><Icon name="history" size={16} />Research history</h2>
          <ul className="panel divide-y divide-line overflow-hidden !rounded-2xl">
            {history.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => onOpen(r.id)} className="flex w-full flex-wrap items-center gap-x-5 gap-y-1.5 px-5 py-4 text-left transition-colors hover:bg-ivory/[0.03]">
                  <span className="display min-w-0 flex-1 basis-40 text-xl text-ivory">{r.productName}</span>
                  <span className="flex flex-wrap gap-1.5">
                    <Badge tone={r.status === "completed" ? "emerald" : r.status === "failed" ? "crimson" : r.status === "running" ? "gold" : "amber"}>{r.status}</Badge>
                    {r.coverage && <Badge tone={COVERAGE_META[r.coverage].tone} title={COVERAGE_META[r.coverage].hint}>{r.coverage}</Badge>}
                    {r.legacy && <Badge tone="sage" title="Recorded by an earlier Parallax version; shown as recorded">legacy</Badge>}
                  </span>
                  <span className="metric text-xs text-sage">{r.recommendationCount} decisions · {r.approvedCount} approved</span>
                  <span className="metric text-xs text-sage-dim">{fmtTime(r.createdAt)}</span>
                </button>
              </li>
            ))}
            {unreadable.map((u) => (
              <li key={u.id} className="flex flex-wrap items-center gap-3 px-5 py-4 text-sm">
                <Icon name="warning" size={18} className="text-crimson-text" />
                <span className="metric text-xs text-ivory">{u.id}</span>
                <span className="text-xs text-sage">Could not be read: {u.error} The file was left untouched.</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <footer className="mt-20 flex items-center gap-3 text-xs text-sage-dim">
        <Mark size={18} /> Parallax runs locally and accepts connections from this computer only. Research is performed live through Olostep.
      </footer>
    </div>
  );
}
