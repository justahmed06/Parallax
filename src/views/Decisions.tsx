import { useState } from "react";
import type { Recommendation, ReviewStatus, Run } from "../../shared/schemas";
import { api, type RunView } from "../api";
import { Badge, Button, CATEGORY_META, EmptyState, EvidenceRefs, SectionHeading } from "../components/ui";

const REVIEW_TONE = { pending: "sage", approved: "emerald", rejected: "crimson", deferred: "amber" } as const;

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[0.7rem] uppercase tracking-wider text-sage-dim">{label}</dt>
      <dd className="mt-1 text-sm leading-relaxed text-ivory">{children}</dd>
    </div>
  );
}

function RecCard({ rec, run, onChange, readOnly }: { rec: Recommendation; run: Run; onChange: (r: Recommendation) => void; readOnly: boolean }) {
  const [note, setNote] = useState(rec.review.note);
  const [busy, setBusy] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const dim = rec.dimensionId ? run.dimensions.find((d) => d.id === rec.dimensionId) : null;

  async function review(status: ReviewStatus) {
    setBusy(status);
    setError(null);
    try {
      onChange(await api.review(run.id, rec.id, status, note, (run as RunView).compat?.scopes[rec.id]?.hash));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className={`panel overflow-hidden ${rec.review.status === "approved" ? "border-emerald/40" : rec.review.status === "rejected" ? "opacity-70" : ""}`} aria-labelledby={`rec-${rec.id}`}>
      <div className="flex flex-col gap-5 p-6 lg:flex-row">
        <div className="flex shrink-0 flex-row items-center gap-3 lg:w-24 lg:flex-col lg:items-start">
          <span className="display text-4xl leading-none text-gold">{rec.priority}</span>
          <span className="font-mono text-[0.66rem] text-sage-dim">score {rec.score.total}</span>
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={CATEGORY_META[rec.category].tone} title={CATEGORY_META[rec.category].hint}>{rec.category}</Badge>
            <Badge tone={rec.confidence === "high" ? "emerald" : rec.confidence === "moderate" ? "gold" : rec.confidence === "low" ? "amber" : "crimson"}>{rec.confidence} confidence</Badge>
            <Badge tone="sage">effort {rec.effort}</Badge>
            <Badge tone="sage">{rec.origin === "matrix_rule" ? "Matrix rule" : "Synthesis"}</Badge>
            {dim && <span className="font-mono text-[0.66rem] text-sage-dim">{dim.name}</span>}
            <span className="ml-auto"><Badge tone={REVIEW_TONE[rec.review.status]}>{rec.review.status}</Badge></span>
          </div>
          <h3 id={`rec-${rec.id}`} className="display mt-3 text-2xl leading-snug text-ivory">{rec.title}</h3>
          <p className="mt-2 text-sm leading-relaxed text-sage">{rec.problem}</p>
          {rec.downgradeNote && <p className="mt-3 rounded-lg border border-amber/30 bg-amber/[0.05] px-3 py-2 text-xs text-amber">{rec.downgradeNote}</p>}

          <dl className="mt-5 grid gap-5 md:grid-cols-2">
            <Detail label="Rationale">{rec.rationale}</Detail>
            <Detail label="Expected value (estimate)">{rec.expectedValue}</Detail>
            <Detail label="Risks and trade-offs"><span className={rec.risks && rec.risks !== "Not stated." ? "text-crimson-text" : ""}>{rec.risks}</span></Detail>
            <Detail label="Evidence"><EvidenceRefs ids={rec.evidenceIds} empty="No grounded evidence" /></Detail>
          </dl>

          <details className="group mt-5 rounded-lg border hairline">
            <summary className="flex cursor-pointer list-none items-center justify-between px-3 py-2 text-xs text-sage hover:text-ivory">
              Dependencies, constraints, invalidation conditions and score <span className="font-mono text-gold group-open:rotate-45" aria-hidden="true">+</span>
            </summary>
            <dl className="grid gap-4 border-t hairline p-4 md:grid-cols-2">
              <Detail label="Dependencies">{rec.dependencies.length ? <ul className="list-disc pl-4">{rec.dependencies.map((d, i) => <li key={i}>{d}</li>)}</ul> : "None identified."}</Detail>
              <Detail label="Constraints">{rec.constraints.length ? <ul className="list-disc pl-4">{rec.constraints.map((d, i) => <li key={i}>{d}</li>)}</ul> : "None stated."}</Detail>
              <Detail label="Invalidated if">{<ul className="list-disc pl-4">{rec.invalidatedIf.map((d, i) => <li key={i}>{d}</li>)}</ul>}</Detail>
              <Detail label="Implementation direction">{rec.implementationDirection}</Detail>
              <div className="md:col-span-2">
                <dt className="text-[0.7rem] uppercase tracking-wider text-sage-dim">Priority score</dt>
                <dd className="mt-2 grid grid-cols-5 gap-2 font-mono text-xs">
                  {([["relevance", rec.score.relevance, "+2×"], ["impact", rec.score.impact, "+2×"], ["evidence", rec.score.evidence, "+2×"], ["effort", rec.score.effort, "−"], ["risk", rec.score.risk, "−"]] as const).map(([k, n, w]) => (
                    <div key={k} className="rounded border hairline px-2 py-1.5 text-center"><span className="block text-sage-dim">{k}</span><span className="text-ivory">{w}{n}</span></div>
                  ))}
                </dd>
                <dd className="mt-2 font-mono text-[0.68rem] text-sage-dim">{rec.score.explanation}</dd>
              </div>
            </dl>
          </details>
        </div>
      </div>

      {!readOnly && (
        <div className="flex flex-col gap-3 border-t hairline bg-ink/40 px-6 py-4 md:flex-row md:items-center">
          <label className="sr-only" htmlFor={`note-${rec.id}`}>Review note for {rec.title}</label>
          <input id={`note-${rec.id}`} className="field flex-1 !py-2 text-sm" placeholder="Review note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
          <div className="flex gap-2">
            <Button variant={rec.review.status === "approved" ? "primary" : "ghost"} disabled={!!busy} onClick={() => review("approved")} aria-pressed={rec.review.status === "approved"}>
              {busy === "approved" ? "…" : "Approve"}
            </Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => review("deferred")} aria-pressed={rec.review.status === "deferred"}>{busy === "deferred" ? "…" : "Defer"}</Button>
            <Button variant="danger" disabled={!!busy} onClick={() => review("rejected")} aria-pressed={rec.review.status === "rejected"}>{busy === "rejected" ? "…" : "Reject"}</Button>
          </div>
          {error && <p role="alert" className="text-xs text-crimson-text">{error}</p>}
        </div>
      )}
    </article>
  );
}

export function Decisions({ run, onRun }: { run: Run; onRun: (r: Run) => void }) {
  const [filter, setFilter] = useState<"all" | "pending" | "approved" | "deferred" | "rejected">("all");
  const recs = run.recommendations.filter((r) => filter === "all" || r.review.status === filter);
  const update = (rec: Recommendation) => onRun({ ...run, recommendations: run.recommendations.map((r) => (r.id === rec.id ? rec : r)) });
  const readOnly = run.status === "running" || run.status === "queued";

  return (
    <div>
      <SectionHeading eyebrow="Decisions" title="What is worth doing">
        Recommendations are ranked by <span className="font-mono text-ivory">2×relevance + 2×impact + 2×evidence − effort − risk</span>. Each input is an
        ordinal estimate. Recommendations without grounded evidence are downgraded to INVESTIGATE. Approve, defer or reject each one: only approved
        decisions become execution packs.
      </SectionHeading>
      <div className="mb-6 flex flex-wrap gap-2" role="tablist" aria-label="Filter by review status">
        {(["all", "pending", "approved", "deferred", "rejected"] as const).map((s) => (
          <button key={s} role="tab" aria-selected={filter === s} onClick={() => setFilter(s)}
            className={`rounded-full border px-3 py-1 text-xs capitalize transition-colors ${filter === s ? "border-gold/60 bg-gold/10 text-gold-bright" : "border-line text-sage hover:text-ivory"}`}>
            {s} <span className="font-mono text-sage-dim">{s === "all" ? run.recommendations.length : run.recommendations.filter((r) => r.review.status === s).length}</span>
          </button>
        ))}
      </div>
      {run.recommendations.length === 0 ? (
        <EmptyState title="No recommendations yet">{readOnly ? "Research is still running." : "This run produced no recommendations. See the research gaps on the Overview."}</EmptyState>
      ) : recs.length === 0 ? (
        <p className="text-sm text-sage-dim">No recommendations with this status.</p>
      ) : (
        <div className="space-y-5">{recs.map((r) => <RecCard key={r.id} rec={r} run={run} onChange={update} readOnly={readOnly} />)}</div>
      )}
    </div>
  );
}
