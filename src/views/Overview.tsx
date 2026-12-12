import { useState } from "react";
import type { Finding, FindingKind, Run, Statement } from "../../shared/schemas";
import { api } from "../api";
import { Badge, Button, CATEGORY_META, CLASS_META, EvidenceRefs, SafeLink, SectionHeading, VERIFY_META } from "../components/ui";

const ORIGIN = { user: { label: "You", tone: "ivory" }, observed: { label: "Observed", tone: "emerald" }, inferred: { label: "Inferred", tone: "sage" } } as const;

function Statements({ items, empty }: { items: Statement[]; empty: string }) {
  if (!items.length) return <p className="text-sm text-sage-dim">{empty}</p>;
  return (
    <ul className="space-y-2.5">
      {items.map((s, i) => (
        <li key={i} className="text-sm leading-relaxed text-ivory">
          <Badge tone={ORIGIN[s.origin].tone}>{ORIGIN[s.origin].label}</Badge>{" "}
          <span className="align-middle">{s.text}</span> {s.evidenceIds.length > 0 && <EvidenceRefs ids={s.evidenceIds} />}
        </li>
      ))}
    </ul>
  );
}

const KIND_ORDER: { kind: FindingKind; label: string }[] = [
  { kind: "strength", label: "Strengths" },
  { kind: "competitive_advantage", label: "Competitive advantages" },
  { kind: "weakness", label: "Weaknesses" },
  { kind: "competitor_advantage", label: "Competitor advantages" },
  { kind: "competitor_shortcoming", label: "Competitor shortcomings" },
  { kind: "opportunity", label: "Opportunities" },
  { kind: "risk", label: "Risks" },
  { kind: "tradeoff", label: "Trade-offs" },
  { kind: "unsuitable_practice", label: "Industry practices to treat with caution" },
  { kind: "unknown", label: "Open questions" },
];

export function FindingItem({ f }: { f: Finding }) {
  const v = VERIFY_META[f.verification.status];
  const weak = ["unsupported", "contradicted"].includes(f.verification.status);
  return (
    <li className={`rounded-lg border p-3.5 ${weak ? "border-crimson/25 bg-crimson/[0.03]" : "border-line bg-ink/30"}`}>
      <p className={`text-sm leading-relaxed ${weak ? "text-sage" : "text-ivory"}`}>{f.statement}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Badge tone={v.tone} title={f.verification.detail}>{v.label}</Badge>
        <Badge tone={CLASS_META[f.classification].tone} title={CLASS_META[f.classification].hint}>{CLASS_META[f.classification].label}</Badge>
        <EvidenceRefs ids={f.evidenceIds} />
      </div>
      {f.verification.detail && <p className="mt-1.5 text-xs leading-relaxed text-sage-dim">{f.verification.detail}</p>}
    </li>
  );
}

function ProfileEditor({ run, onSaved, onClose }: { run: Run; onSaved: (r: Run) => void; onClose: () => void }) {
  const userText = (k: "purpose" | "audience" | "objectives" | "philosophy" | "constraints") => run.profile?.[k].find((s) => s.origin === "user")?.text ?? "";
  const [v, setV] = useState({ purpose: userText("purpose"), audience: userText("audience"), objectives: userText("objectives"), philosophy: userText("philosophy"), constraints: userText("constraints") });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          onSaved(await api.patchProfile(run.id, v));
          onClose();
        } catch (x) {
          setErr((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      {(Object.keys(v) as (keyof typeof v)[]).map((k) => (
        <label key={k} className="block text-sm capitalize text-sage">
          {k}
          <textarea className="field mt-1 min-h-14 normal-case" value={v[k]} onChange={(e) => setV((s) => ({ ...s, [k]: e.target.value }))} />
        </label>
      ))}
      {err && <p role="alert" className="text-sm text-crimson-text">{err}</p>}
      <p className="text-xs text-sage-dim">Your edits are saved as user-provided statements. Observed evidence is kept unchanged.</p>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy}>Save profile</Button>
        <Button type="button" variant="quiet" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

export function Overview({ run, onRun, go }: { run: Run; onRun: (r: Run) => void; go: (tab: string) => void }) {
  const [editing, setEditing] = useState(false);
  const p = run.profile;
  const investigated = run.competitors.filter((c) => c.investigation === "investigated");
  const v = run.verification;
  const top = run.recommendations.slice(0, 3);

  return (
    <div className="space-y-12">
      <section className="animate-rise">
        <p className="eyebrow">{p?.category ?? "Product assessment"} · {run.input.stage === "idea" ? "Idea stage" : "Existing product"}</p>
        <h1 className="display mt-2 text-5xl text-ivory sm:text-6xl">{run.input.name}</h1>
        <div className="gold-rule mt-6" />
        <dl className="mt-6 grid grid-cols-2 gap-6 sm:grid-cols-4">
          {[
            ["Competitors investigated", `${investigated.length}`, `of ${run.competitors.length} identified`],
            ["Evidence records", `${run.evidence.length}`, `${run.evidence.filter((e) => e.grounding === "verbatim" || e.grounding === "near_verbatim").length} with located quotes`],
            ["Findings supported", v ? `${v.findingsSupported}/${run.findings.length}` : "—", v ? `${v.findingsUnsupported + v.contradictions} unsupported or contradicted` : ""],
            ["Decisions", `${run.recommendations.length}`, `${run.recommendations.filter((r) => r.review.status === "approved").length} approved`],
          ].map(([k, n, sub]) => (
            <div key={k}>
              <dt className="text-xs text-sage">{k}</dt>
              <dd className="display mt-1 text-4xl text-ivory">{n}</dd>
              <dd className="font-mono text-[0.68rem] text-sage-dim">{sub}</dd>
            </div>
          ))}
        </dl>
      </section>

      {run.warnings.length > 0 && (
        <section role="status" className="rounded-xl border border-amber/30 bg-amber/[0.05] p-5">
          <h2 className="eyebrow !text-amber">Research gaps</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-sage">
            {run.warnings.slice(0, 8).map((w, i) => <li key={i}>{w}</li>)}
          </ul>
        </section>
      )}
      {run.error && <section role="alert" className="rounded-xl border border-crimson/40 bg-crimson/[0.06] p-5 text-sm text-crimson-text">Run failed: {run.error}</section>}

      {top.length > 0 && (
        <section>
          <SectionHeading eyebrow="Executive assessment" title="Where to focus">
            The highest-priority decisions, ranked by a transparent score. None of them becomes work until you approve it.
          </SectionHeading>
          <ol className="grid gap-4 md:grid-cols-3">
            {top.map((r, i) => (
              <li key={r.id} className="panel flex flex-col p-5">
                <div className="flex items-center justify-between">
                  <span className="display text-3xl text-gold">{["I", "II", "III"][i]}</span>
                  <Badge tone={CATEGORY_META[r.category].tone}>{r.category}</Badge>
                </div>
                <h3 className="display mt-3 text-xl leading-snug text-ivory">{r.title}</h3>
                <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-sage">{r.problem}</p>
                <div className="mt-auto flex items-center gap-2 pt-4 font-mono text-[0.68rem] text-sage-dim">
                  {r.priority} · {r.confidence} confidence
                </div>
              </li>
            ))}
          </ol>
          <Button variant="ghost" className="mt-5" onClick={() => go("decisions")}>Review all decisions →</Button>
        </section>
      )}

      <section className="grid gap-8 lg:grid-cols-[1.1fr_1fr]">
        <div className="panel p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Product profile</p>
              <h2 className="display mt-1 text-2xl text-ivory">What Parallax understands</h2>
            </div>
            {!editing && run.status !== "running" && <Button variant="quiet" onClick={() => setEditing(true)}>Edit</Button>}
          </div>
          {editing ? (
            <ProfileEditor run={run} onSaved={onRun} onClose={() => setEditing(false)} />
          ) : p ? (
            <div className="mt-5 space-y-5">
              <div><h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">Purpose</h3><Statements items={p.purpose} empty="Not stated." /></div>
              <div><h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">Audience</h3><Statements items={p.audience} empty="Not stated." /></div>
              <div>
                <h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">Capabilities</h3>
                {p.capabilities.length ? (
                  <ul className="flex flex-wrap gap-2">
                    {p.capabilities.map((c, i) => (
                      <li key={i} className="flex items-center gap-1.5 rounded-lg border hairline px-2.5 py-1 text-sm text-ivory" title={`${c.origin === "user" ? "Stated by you" : "Observed in retrieved sources"} · ${c.status}`}>
                        <span className={c.origin === "observed" ? "text-emerald" : "text-sage"} aria-hidden="true">{c.origin === "observed" ? "●" : "○"}</span>
                        {c.name}
                        <span className="sr-only">({c.origin === "observed" ? "observed" : "user-stated"}, {c.status})</span>
                        {c.evidenceIds.length > 0 && <EvidenceRefs ids={c.evidenceIds.slice(0, 1)} />}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-sage-dim">None identified.</p>}
                <p className="mt-2 text-xs text-sage-dim">● observed in retrieved sources · ○ stated by you{run.input.stage === "idea" ? " (proposed)" : ""}</p>
              </div>
              {(["objectives", "philosophy", "constraints"] as const).map((k) => p[k].length > 0 && (
                <div key={k}><h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">{k}</h3><Statements items={p[k]} empty="" /></div>
              ))}
              {p.strengths.length > 0 && <div><h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">Evidence-backed strengths</h3><Statements items={p.strengths} empty="" /></div>}
              <div className="border-t hairline pt-4">
                <h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">Sources inspected</h3>
                <ul className="space-y-1 text-xs">
                  {p.sourcesInspected.map((s, i) => (
                    <li key={i} className="flex flex-wrap gap-2"><Badge tone={s.status === "retrieved" ? "emerald" : "crimson"}>{s.status}</Badge><SafeLink url={s.url} className="break-all text-sage" /></li>
                  ))}
                  {!p.sourcesInspected.length && <li className="text-sage-dim">No public sources were inspected.</li>}
                </ul>
                <p className="mt-3 text-xs italic text-sage-dim">{p.scopeNote}</p>
              </div>
            </div>
          ) : null}
        </div>

        <div className="space-y-6">
          <div className="panel p-6">
            <p className="eyebrow">Unknowns</p>
            <h2 className="display mt-1 text-2xl text-ivory">What remains unestablished</h2>
            {p?.unknowns.length ? (
              <ul className="mt-4 space-y-2 text-sm leading-relaxed text-sage">{p.unknowns.slice(0, 8).map((u, i) => <li key={i} className="flex gap-2"><span className="text-gold" aria-hidden="true">?</span>{u}</li>)}</ul>
            ) : <p className="mt-4 text-sm text-sage-dim">None recorded.</p>}
          </div>
        </div>
      </section>

      <section>
        <SectionHeading eyebrow="Critical evaluation" title="Findings">
          Each finding was synthesized by Olostep Answers and then checked mechanically against the evidence it cites. Unsupported and contradicted
          findings stay visible but are labelled as such.
        </SectionHeading>
        {run.findings.length === 0 ? (
          <p className="text-sm text-sage-dim">No findings were produced for this run.</p>
        ) : (
          <div className="grid gap-8 md:grid-cols-2">
            {KIND_ORDER.map(({ kind, label }) => {
              const items = run.findings.filter((f) => f.kind === kind);
              if (!items.length) return null;
              return (
                <div key={kind}>
                  <h3 className={`mb-3 text-sm font-medium ${kind === "risk" || kind === "weakness" ? "text-crimson-text" : "text-ivory"}`}>{label}</h3>
                  <ul className="space-y-2.5">{items.map((f) => <FindingItem key={f.id} f={f} />)}</ul>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
