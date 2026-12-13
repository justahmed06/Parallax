import { useState } from "react";
import type { Finding, FindingKind, Statement } from "../../shared/schemas";
import { api, type RunView } from "../api";
import { Badge, Button, CATEGORY_META, CLASS_META, COVERAGE_META, EvidenceRefs, Icon, Notice, ROLE_META, SafeLink, SectionHeading, VERIFY_META } from "../components/ui";
import { ledger } from "./Progress";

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
    <li className={`rounded-xl border p-3.5 ${weak ? "border-crimson/25 bg-crimson/[0.03]" : "border-line bg-ink/30"}`}>
      <p className={`text-sm leading-relaxed [overflow-wrap:anywhere] ${weak ? "text-sage" : "text-ivory"}`}>{f.statement}</p>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Badge tone={v.tone} title={f.verification.detail}>{v.label}</Badge>
        <Badge tone={CLASS_META[f.classification].tone} title={CLASS_META[f.classification].hint}>{CLASS_META[f.classification].label}</Badge>
        <EvidenceRefs ids={f.evidenceIds} />
      </div>
      {f.verification.detail && <p className="mt-1.5 text-xs leading-relaxed text-sage-dim">{f.verification.detail}</p>}
      {f.assessment && f.assessment.clauses.length > 1 && (
        <details className="mt-2 text-xs">
          <summary className="cursor-pointer text-sage hover:text-ivory">Clause check ({f.assessment.clauses.filter((c) => c.status === "supported").length}/{f.assessment.clauses.length} supported)</summary>
          <ul className="mt-1.5 space-y-1 pl-1">
            {f.assessment.clauses.map((c, i) => (
              <li key={i} className="flex gap-2"><span className={c.status === "supported" ? "text-emerald" : c.status === "partially_supported" ? "text-amber" : "text-crimson-text"}>{c.status}</span><span className="text-sage">{c.text}</span></li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

function ProfileEditor({ run, onSaved, onClose }: { run: RunView; onSaved: (r: RunView) => void; onClose: () => void }) {
  const userText = (k: "purpose" | "audience" | "objectives" | "philosophy" | "constraints") => run.profile?.[k].find((s) => s.origin === "user")?.text ?? "";
  const [v, setV] = useState({ purpose: userText("purpose"), audience: userText("audience"), objectives: userText("objectives"), philosophy: userText("philosophy"), constraints: userText("constraints") });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const approved = run.recommendations.filter((r) => r.review.status === "approved").length;
  return (
    <form
      className="mt-4 space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        try {
          onSaved(await api.patchProfile(run.id, { ...v, expectedRevision: run.revision ?? 0 }));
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
      {approved > 0 && <Notice tone="amber" icon="warning">Editing the profile changes the selected proposals. They will need to be selected again before their briefs can be exported.</Notice>}
      <div className="flex gap-2">
        <Button type="submit" variant="primary" disabled={busy}>Save profile</Button>
        <Button variant="quiet" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-sage">{label}</dt>
      <dd className="metric mt-1 text-2xl text-ivory">{value}</dd>
      {sub && <dd className="mt-0.5 text-[0.7rem] leading-snug text-sage-dim">{sub}</dd>}
    </div>
  );
}

export function Overview({ run, onRun, go }: { run: RunView; onRun: (r: RunView) => void; go: (view: string) => void }) {
  const [editing, setEditing] = useState(false);
  const p = run.profile;
  const c = run.compat;
  const cov = COVERAGE_META[c.coverage.level];
  const investigated = run.competitors.filter((x) => x.investigation === "investigated");
  const located = run.evidence.filter((e) => e.grounding === "verbatim" || e.grounding === "near_verbatim");
  const roles = new Map<string, number>();
  for (const e of located) if (e.sourceRole) roles.set(e.sourceRole, (roles.get(e.sourceRole) ?? 0) + 1);
  const learned = run.findings.filter((f) => f.verification.status === "supported" || f.verification.status === "partially_supported").slice(0, 4);
  const weakFindings = run.findings.filter((f) => ["unsupported", "contradicted", "provider_attributed"].includes(f.verification.status)).length;
  const unknownCells = c.coverage.totalCells - c.coverage.knownCells;
  const top = run.recommendations.slice(0, 3);
  const l = ledger(run);

  return (
    <div className="space-y-12">
      <section>
        <p className="eyebrow">{p?.category ?? "Product assessment"} · {run.input.stage === "idea" ? "Idea stage" : "Existing product"}</p>
        <h1 className="display mt-2 text-5xl text-ivory sm:text-6xl [overflow-wrap:anywhere]">{run.input.name}</h1>
        <div className="mt-4 flex flex-wrap gap-2">
          <Badge tone={cov.tone} title={cov.hint}>{cov.label}</Badge>
          <Badge tone="sage">{run.status}</Badge>
          {c.legacy && <Badge tone="sage">Recorded by Parallax Genesis</Badge>}
        </div>
      </section>

      {c.legacy && (
        <Notice tone="sage" icon="history" title="Historical record — shown as recorded">
          <p>{c.notes[0]}</p>
          <details className="mt-2">
            <summary className="cursor-pointer text-ivory hover:text-gold-bright">What the current rules would read differently ({c.notes.length - 1})</summary>
            <ul className="mt-2 list-disc space-y-1 pl-4">{c.notes.slice(1).map((n, i) => <li key={i}>{n}</li>)}</ul>
          </details>
        </Notice>
      )}
      {run.error && <Notice tone="crimson" icon="warning" title={run.status === "interrupted" ? "Run interrupted" : "Run failed"}>{run.error}</Notice>}

      <section aria-labelledby="ov-investigated" className="grid gap-5 lg:grid-cols-3">
        <div className="panel p-6 lg:col-span-1">
          <h2 id="ov-investigated" className="eyebrow">What was investigated</h2>
          <dl className="mt-4 grid grid-cols-2 gap-5">
            <Metric label="Competitors investigated" value={`${investigated.length}`} sub={`of ${run.competitors.length} identified${c.coverage.provisionalCompetitors ? ` · ${c.coverage.provisionalCompetitors} provisional` : ""}`} />
            <Metric label="Quotes located" value={`${located.length}`} sub={`of ${run.evidence.length} evidence records`} />
          </dl>
          {roles.size > 0 && (
            <ul className="mt-4 flex flex-wrap gap-1.5">
              {[...roles].map(([r, n]) => <li key={r}><Badge tone="sage" title={ROLE_META[r as keyof typeof ROLE_META]?.hint}>{ROLE_META[r as keyof typeof ROLE_META]?.label ?? r} · {n}</Badge></li>)}
            </ul>
          )}
          <p className="mt-4 text-xs leading-relaxed text-sage-dim">One page per entity. Capabilities documented elsewhere appear as unknown.</p>
        </div>

        <div className="panel p-6 lg:col-span-2">
          <h2 className="eyebrow">What was learned</h2>
          {learned.length ? (
            <ul className="mt-4 space-y-2.5">{learned.map((f) => <FindingItem key={f.id} f={f} />)}</ul>
          ) : (
            <p className="mt-4 text-sm text-sage">No finding was supported by the evidence Parallax could check.</p>
          )}
        </div>
      </section>

      <section aria-labelledby="ov-uncertain" className="panel p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="ov-uncertain" className="eyebrow">What remains uncertain</h2>
          <Badge tone={cov.tone}>{cov.label}</Badge>
        </div>
        <dl className="mt-4 grid grid-cols-2 gap-5 sm:grid-cols-4">
          <Metric label="Unknown matrix cells" value={`${unknownCells}`} sub={`of ${c.coverage.totalCells} — unknown is not absent`} />
          <Metric label="Weak findings" value={`${weakFindings}`} sub="unsupported, contradicted or provider-only" />
          <Metric label="Downgraded decisions" value={`${run.verification?.recommendationsDowngraded ?? 0}`} sub="now investigation-only" />
          <Metric label="Open questions" value={`${p?.unknowns.length ?? 0}`} sub="recorded unknowns" />
        </dl>
        <ul className="mt-5 space-y-1.5 text-sm text-sage">
          {c.coverage.notes.map((n, i) => <li key={`c${i}`} className="flex gap-2"><Icon name="info" size={16} className="mt-0.5 text-gold-bright" />{n}</li>)}
          {run.warnings.slice(0, 6).map((w, i) => <li key={`w${i}`} className="flex gap-2"><Icon name="warning" size={16} className="mt-0.5 text-amber" />{w}</li>)}
          {(p?.unknowns ?? []).slice(0, 4).map((u, i) => <li key={`u${i}`} className="flex gap-2"><Icon name="help" size={16} className="mt-0.5 text-sage-dim" />{u}</li>)}
        </ul>
      </section>

      {top.length > 0 && (
        <section>
          <SectionHeading eyebrow="Top recommendations" title="Where to focus">
            Ranked by a transparent score of ordinal estimates. They are proposals for independent assessment; selecting one exports a brief, not an instruction to implement.
          </SectionHeading>
          <ol className="grid gap-4 md:grid-cols-3">
            {top.map((r, i) => (
              <li key={r.id} className="panel flex min-w-0 flex-col p-5">
                <div className="flex items-center justify-between gap-2">
                  <span className="display text-3xl text-gold">{["I", "II", "III"][i]}</span>
                  <Badge tone={CATEGORY_META[r.category].tone}>{r.category}</Badge>
                </div>
                <h3 className="ui-heading mt-3 text-lg text-ivory [overflow-wrap:anywhere]">{r.title}</h3>
                <p className="mt-2 line-clamp-4 text-sm leading-relaxed text-sage">{r.problem}</p>
                <p className="metric mt-auto pt-4 text-[0.68rem] text-sage-dim">{r.priority} · {r.confidence} confidence · {c.approvals[r.id]?.state === "valid" ? "selected" : c.approvals[r.id]?.state === "legacy" ? "approved (re-review to export)" : c.approvals[r.id]?.state === "stale" ? "selection stale" : r.review.status}</p>
              </li>
            ))}
          </ol>
          <Button className="mt-5" onClick={() => go("decisions")}>Review all decisions <Icon name="arrow_forward" size={18} /></Button>
        </section>
      )}

      <section aria-labelledby="ov-spend" className="panel p-6">
        <h2 id="ov-spend" className="eyebrow">Expenditure</h2>
        <dl className="mt-4 grid grid-cols-2 gap-5 sm:grid-cols-4">
          <Metric label={l.reconciled ? "Committed (ledger)" : "Reserved (estimate)"} value={`${l.committed}`} sub={`ceiling ${l.ceiling}${l.policy ? ` · policy ${l.policy}` : ""}`} />
          <Metric label="Reported by Olostep" value={`${l.reported}`} sub="Answers calls report no cost" />
          <Metric label="Requests" value={`${l.requests}`} sub={`of ${l.maxRequests} allowed`} />
          <Metric label="Unreported / uncertain" value={`${l.unreported} / ${l.uncertain}`} sub="estimates kept as spend" />
        </dl>
        <p className="mt-4 text-xs text-sage-dim">An estimate ceiling, not a billing guarantee. Your Olostep dashboard is the authority on actual charges.</p>
      </section>

      <section className="grid gap-6 lg:grid-cols-[1.15fr_1fr]">
        <div className="panel min-w-0 p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Product profile</p>
              <h2 className="ui-heading mt-1 text-xl text-ivory">What Parallax understands</h2>
            </div>
            {!editing && <Button variant="quiet" onClick={() => setEditing(true)}><Icon name="edit" size={18} />Edit</Button>}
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
                    {p.capabilities.map((cap, i) => (
                      <li key={i} className="flex max-w-full items-center gap-1.5 rounded-lg border hairline px-2.5 py-1 text-sm text-ivory" title={`${cap.origin === "user" ? "Stated by you" : "Documented in retrieved sources"} · ${cap.status}`}>
                        <span className={cap.origin === "observed" ? "text-emerald" : "text-sage"} aria-hidden="true">{cap.origin === "observed" ? "●" : "○"}</span>
                        <span className="min-w-0 [overflow-wrap:anywhere]">{cap.name}</span>
                        <span className="sr-only">({cap.origin === "observed" ? "documented" : "user-stated"}, {cap.status})</span>
                        {cap.evidenceIds.length > 0 && <EvidenceRefs ids={cap.evidenceIds.slice(0, 1)} />}
                      </li>
                    ))}
                  </ul>
                ) : <p className="text-sm text-sage-dim">None identified.</p>}
                <p className="mt-2 text-xs text-sage-dim">● documented in retrieved sources (not observed running) · ○ stated by you{run.input.stage === "idea" ? " (proposed)" : ""}</p>
              </div>
              {(["objectives", "philosophy", "constraints"] as const).map((k) => p[k].length > 0 && (
                <div key={k}><h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">{k}</h3><Statements items={p[k]} empty="" /></div>
              ))}
              <div className="border-t hairline pt-4">
                <h3 className="mb-2 text-xs uppercase tracking-wider text-sage-dim">Sources inspected</h3>
                <ul className="space-y-1 text-xs">
                  {p.sourcesInspected.map((s, i) => (
                    <li key={i} className="flex flex-wrap items-center gap-2"><Badge tone={s.status === "retrieved" ? "emerald" : "crimson"}>{s.status}</Badge><SafeLink url={s.url} className="min-w-0 text-sage" /></li>
                  ))}
                  {!p.sourcesInspected.length && <li className="text-sage-dim">No public sources were inspected.</li>}
                </ul>
                <p className="mt-3 text-xs italic text-sage-dim">{p.scopeNote}</p>
              </div>
            </div>
          ) : null}
        </div>

        <div className="panel min-w-0 p-6">
          <p className="eyebrow">Critical evaluation</p>
          <h2 className="ui-heading mt-1 text-xl text-ivory">All findings</h2>
          <p className="mt-2 text-xs leading-relaxed text-sage-dim">Synthesized by Olostep Answers, then checked clause by clause against the evidence each one cites.</p>
          {run.findings.length === 0 ? (
            <p className="mt-4 text-sm text-sage-dim">No findings were produced for this run.</p>
          ) : (
            <div className="mt-5 space-y-6">
              {KIND_ORDER.map(({ kind, label }) => {
                const items = run.findings.filter((f) => f.kind === kind);
                if (!items.length) return null;
                return (
                  <div key={kind}>
                    <h3 className={`mb-2.5 text-sm font-semibold ${kind === "risk" || kind === "weakness" ? "text-crimson-text" : "text-ivory"}`}>{label}</h3>
                    <ul className="space-y-2.5">{items.map((f) => <FindingItem key={f.id} f={f} />)}</ul>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
