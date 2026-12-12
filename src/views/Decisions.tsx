import { useState, type ReactNode } from "react";
import type { Recommendation, ReviewStatus } from "../../shared/schemas";
import { ApiError, api, type RunView } from "../api";
import { Badge, Button, CATEGORY_META, EmptyState, EvidenceRefs, Icon, Notice, ORIGIN_LABEL, SectionHeading, type Tone } from "../components/ui";

const REVIEW_TONE = { pending: "sage", approved: "emerald", rejected: "crimson", deferred: "amber" } as const;
const SECTION_LABEL: Record<string, string> = {
  implementation: "Implementation direction", in_scope: "In scope", non_goal: "Non-goals", constraint: "Constraints", acceptance: "Acceptance criteria",
  dependency: "Dependencies", risk: "Risks", reevaluation: "Re-evaluation",
};

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.7rem] uppercase tracking-wider text-sage-dim">{label}</dt>
      <dd className="mt-1 text-sm leading-relaxed text-ivory [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function ApprovalBanner({ run, rec }: { run: RunView; rec: Recommendation }) {
  const a = run.compat.approvals[rec.id];
  if (!a || a.state === "none") return null;
  if (a.state === "valid") return <Notice tone="emerald" icon="check_circle">Approved {rec.approval ? new Date(rec.approval.approvedAt).toLocaleString() : ""} for scope <span className="metric">{a.scopeHash?.slice(0, 19)}…</span>. Exportable.</Notice>;
  if (a.state === "stale") return <Notice tone="amber" icon="warning" title="Approval no longer matches the scope">{a.detail} Review the current scope below and approve again to export.</Notice>;
  return <Notice tone="sage" icon="history" title="Historical approval">{rec.review.note ? `“${rec.review.note}” — ` : ""}{a.detail}</Notice>;
}

function RecCard({ rec, run, onRun, readOnly }: { rec: Recommendation; run: RunView; onRun: (r: RunView) => void; readOnly: boolean }) {
  const [note, setNote] = useState(rec.review.note);
  const [busy, setBusy] = useState<ReviewStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adopted, setAdopted] = useState<string[]>(rec.approval?.adopted ?? []);
  const dim = rec.dimensionId ? run.dimensions.find((d) => d.id === rec.dimensionId) : null;
  const scope = run.compat.scopes[rec.id];
  const investigate = scope?.scope.authority === "investigate";
  const authSections = scope ? [...new Set(scope.scope.authorized.map((i) => i.section))] : [];
  const adoptable = (key: string, section: string, text: string) => !investigate && ["implementation", "in_scope", "non_goal", "acceptance"].includes(section) && !/^Original /.test(text) && !!key;

  async function review(status: ReviewStatus) {
    setBusy(status);
    setError(null);
    try {
      await api.review(run.id, rec.id, status, note, scope?.hash, status === "approved" ? adopted : []);
      onRun(await api.getRun(run.id));
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        onRun(await api.getRun(run.id));
        setError(`${e.message} The current scope is now shown.`);
      } else setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const confTone: Tone = rec.confidence === "high" ? "emerald" : rec.confidence === "moderate" ? "gold" : rec.confidence === "low" ? "amber" : "crimson";
  return (
    <article className={`panel min-w-0 overflow-hidden ${rec.review.status === "rejected" ? "opacity-75" : ""}`} aria-labelledby={`rec-${rec.id}`}>
      <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row">
        <div className="flex shrink-0 flex-row items-center gap-3 lg:w-20 lg:flex-col lg:items-start">
          <span className="display text-4xl leading-none text-gold">{rec.priority}</span>
          <span className="metric text-[0.66rem] text-sage-dim">score {rec.score.total}</span>
        </div>
        <div className="min-w-0 flex-1 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={CATEGORY_META[rec.category].tone} title={CATEGORY_META[rec.category].hint}>{rec.category}</Badge>
            <Badge tone={confTone}>{rec.confidence} confidence</Badge>
            <Badge tone="sage">effort {rec.effort}</Badge>
            <Badge tone="sage">{ORIGIN_LABEL[rec.fieldOrigin ?? (rec.origin === "matrix_rule" ? "parallax_rule" : "provider_generated")]}</Badge>
            {dim && <span className="metric text-[0.66rem] text-sage-dim">{dim.name}</span>}
            <span className="ml-auto"><Badge tone={REVIEW_TONE[rec.review.status]}>{rec.review.status}</Badge></span>
          </div>
          <div>
            <h3 id={`rec-${rec.id}`} className="ui-heading text-xl text-ivory [overflow-wrap:anywhere]">{rec.title}</h3>
            <p className="mt-2 text-sm leading-relaxed text-sage">{rec.problem}</p>
          </div>
          <ApprovalBanner run={run} rec={rec} />
          {rec.downgradeNote && <Notice tone="amber" icon="info">{rec.downgradeNote}</Notice>}

          <dl className="grid gap-5 md:grid-cols-2">
            <Detail label="Rationale">{rec.rationale}</Detail>
            <Detail label="Evidence"><EvidenceRefs ids={rec.evidenceIds} empty="No grounded evidence" /></Detail>
            {rec.confidenceBasis && rec.confidenceBasis.length > 0 && (
              <Detail label="Why this confidence"><ul className="list-disc space-y-0.5 pl-4 text-sage">{rec.confidenceBasis.map((b, i) => <li key={i}>{b}</li>)}</ul></Detail>
            )}
            <Detail label="Risks and trade-offs">{rec.risks}</Detail>
          </dl>

          {scope && (
            <details className="group rounded-xl border hairline" open={rec.review.status === "pending" && !readOnly}>
              <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-2.5 text-sm text-ivory">
                <span>Scope you are approving <span className="metric text-xs text-sage-dim">{scope.hash.slice(0, 19)}…</span></span>
                <Icon name="expand_more" className="text-sage transition-transform group-open:rotate-180" />
              </summary>
              <div className="space-y-4 border-t hairline p-4">
                <Notice tone={investigate ? "sage" : "emerald"} icon={investigate ? "search" : "gavel"} title={investigate ? "Investigation only" : "What approval authorizes"}>
                  {investigate
                    ? "Approving authorizes investigation and a written finding only. Proposals below are context and cannot be adopted; any implementation needs a new scope and approval."
                    : "Approval authorizes Parallax's fixed safeguards, your own constraints, and only the proposal lines you adopt below. Proposals you do not adopt stay context."}
                </Notice>
                {authSections.map((s) => (
                  <div key={`a-${s}`}>
                    <h4 className="text-[0.7rem] uppercase tracking-wider text-sage-dim">Authorized · {SECTION_LABEL[s] ?? s}</h4>
                    <ul className="mt-1.5 space-y-1.5">
                      {scope!.scope.authorized.filter((i) => i.section === s).map((i) => (
                        <li key={i.key} className="text-sm leading-relaxed text-sage [overflow-wrap:anywhere]">
                          {i.text} <span className="text-[0.68rem] text-sage-dim">· {ORIGIN_LABEL[i.origin]}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
                {scope && scope.scope.proposals.length > 0 && (
                  <div>
                    <h4 className="text-[0.7rem] uppercase tracking-wider text-sage-dim">Proposals · not authorized{investigate ? "" : " unless adopted"}</h4>
                    <ul className="mt-1.5 space-y-1.5">
                      {scope.scope.proposals.map((i) => {
                        const canAdopt = adoptable(i.key, i.section, i.text);
                        return (
                          <li key={i.key} className={`rounded-lg border p-2.5 text-sm leading-relaxed [overflow-wrap:anywhere] ${i.flagged ? "border-crimson/40 bg-crimson/[0.05]" : "border-line-strong"}`}>
                            <span className="text-[0.68rem] uppercase tracking-wider text-sage-dim">{SECTION_LABEL[i.section] ?? i.section}</span>
                            <p className="text-sage">{i.text} <span className="text-[0.68rem] text-sage-dim">· {ORIGIN_LABEL[i.origin]}</span></p>
                            {i.flagged && <p className="mt-1 text-xs text-crimson-text">Flagged: {i.flagged}. Read carefully before adopting.</p>}
                            {canAdopt && (
                              <label className="mt-2 flex items-start gap-2 text-xs text-ivory">
                                <input type="checkbox" className="mt-0.5 accent-emerald" disabled={readOnly} checked={adopted.includes(i.key)}
                                  onChange={(e) => setAdopted((a) => (e.target.checked ? [...a, i.key] : a.filter((k) => k !== i.key)))} />
                                <span>Adopt this line into the authorized scope</span>
                              </label>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {rec.originalProposal && (
                  <div className="rounded-lg border border-line-strong p-3 text-xs text-sage-dim">
                    <p className="text-sage">Original proposal (reference only — not part of the approvable scope)</p>
                    <p className="mt-1">{rec.originalProposal.category}: {rec.originalProposal.title}</p>
                  </div>
                )}
              </div>
            </details>
          )}

          <details className="group rounded-xl border hairline">
            <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-2.5 text-xs text-sage hover:text-ivory">
              Score breakdown{rec.reviewHistory && rec.reviewHistory.length > 0 ? " and review history" : ""}
              <Icon name="expand_more" className="transition-transform group-open:rotate-180" />
            </summary>
            <div className="space-y-4 border-t hairline p-4">
              <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-5">
                {([["relevance", rec.score.relevance, "+2×"], ["impact", rec.score.impact, "+2×"], ["evidence", rec.score.evidence, "+2×"], ["effort", rec.score.effort, "−"], ["risk", rec.score.risk, "−"]] as const).map(([k, n, w]) => (
                  <div key={k} className="rounded-lg border hairline px-2 py-1.5" title={rec.scoreBasis?.[k]}>
                    <dt className="text-sage-dim">{k}</dt>
                    <dd className="metric text-ivory">{w}{n}</dd>
                    {rec.scoreBasis?.[k] && <dd className="mt-0.5 text-[0.65rem] leading-snug text-sage-dim">{rec.scoreBasis[k]}</dd>}
                  </div>
                ))}
              </dl>
              <p className="metric text-[0.68rem] text-sage-dim">{rec.score.explanation}</p>
              {rec.reviewHistory && rec.reviewHistory.length > 0 && (
                <ol className="space-y-1 text-xs text-sage">
                  {rec.reviewHistory.map((h, i) => (
                    <li key={i}><span className="metric text-sage-dim">{new Date(h.at).toLocaleString()}</span> · {h.status}{h.note ? ` — “${h.note}”` : ""}{h.scopeHash ? <span className="metric text-sage-dim"> · {h.scopeHash.slice(0, 15)}…</span> : null}</li>
                  ))}
                </ol>
              )}
            </div>
          </details>
        </div>
      </div>

      {!readOnly && (
        <div className="flex flex-col gap-3 border-t hairline bg-ink/40 px-5 py-4 sm:px-6 md:flex-row md:items-center">
          <label className="sr-only" htmlFor={`note-${rec.id}`}>Review note for {rec.title}</label>
          <input id={`note-${rec.id}`} className="field min-w-0 flex-1 !py-2 text-sm" placeholder="Review note (optional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} />
          <div className="flex flex-wrap gap-2">
            <Button variant={run.compat.approvals[rec.id]?.state === "valid" ? "primary" : "ghost"} disabled={!!busy || !scope} onClick={() => review("approved")}
              aria-pressed={run.compat.approvals[rec.id]?.state === "valid"}>
              {busy === "approved" ? "…" : run.compat.approvals[rec.id]?.state === "stale" || run.compat.approvals[rec.id]?.state === "legacy" ? "Re-approve current scope" : "Approve scope"}
            </Button>
            <Button disabled={!!busy} onClick={() => review("deferred")} aria-pressed={rec.review.status === "deferred"}>{busy === "deferred" ? "…" : "Defer"}</Button>
            <Button variant="danger" disabled={!!busy} onClick={() => review("rejected")} aria-pressed={rec.review.status === "rejected"}>{busy === "rejected" ? "…" : "Reject"}</Button>
          </div>
          {error && <p role="alert" className="text-xs text-crimson-text md:basis-full">{error}</p>}
        </div>
      )}
    </article>
  );
}

const FILTERS = ["all", "pending", "approved", "deferred", "rejected"] as const;

export function Decisions({ run, onRun }: { run: RunView; onRun: (r: RunView) => void }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("all");
  const recs = run.recommendations.filter((r) => filter === "all" || r.review.status === filter);
  const readOnly = run.status === "running" || run.status === "queued";

  return (
    <div className="min-w-0">
      <SectionHeading eyebrow="Decisions" title="What is worth doing" as="h1">
        Ranked by <span className="metric text-ivory">2×relevance + 2×impact + 2×evidence − effort − risk</span>, each an ordinal estimate. Approval binds the
        exact scope shown; if anything in it changes later, the approval must be renewed before export.
      </SectionHeading>
      <div className="mb-6 flex flex-wrap gap-2" role="group" aria-label="Filter by review status">
        {FILTERS.map((s) => (
          <button key={s} type="button" aria-pressed={filter === s} onClick={() => setFilter(s)}
            className={`min-h-9 rounded-full border px-3 text-xs capitalize transition-colors ${filter === s ? "border-gold/60 bg-gold/10 text-gold-bright" : "border-line-strong text-sage hover:text-ivory"}`}>
            {s} <span className="metric text-sage-dim">{s === "all" ? run.recommendations.length : run.recommendations.filter((r) => r.review.status === s).length}</span>
          </button>
        ))}
      </div>
      {run.recommendations.length === 0 ? (
        <EmptyState title="No recommendations">{readOnly ? "Research is still running." : "This run produced no recommendations. See what remains uncertain on the Overview."}</EmptyState>
      ) : recs.length === 0 ? (
        <p className="text-sm text-sage-dim">No recommendations with this status.</p>
      ) : (
        <div className="space-y-5">{recs.map((r) => <RecCard key={`${r.id}:${run.compat.scopes[r.id]?.hash}`} rec={r} run={run} onRun={onRun} readOnly={readOnly} />)}</div>
      )}
    </div>
  );
}
