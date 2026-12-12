import { useEffect, useState } from "react";
import { STAGES, type Run } from "../../shared/schemas";
import { Badge, Button, fmtElapsed, Icon } from "../components/ui";

const LABELS: Record<string, { label: string; what: string }> = {
  understand: { label: "Understand", what: "Reading your product's public pages" },
  discover: { label: "Discover", what: "Finding competitors and alternatives" },
  investigate: { label: "Investigate", what: "Extracting capability evidence, one page per entity" },
  evaluate: { label: "Evaluate", what: "Synthesizing a critical assessment" },
  verify: { label: "Verify", what: "Checking every claim against its evidence" },
  decide: { label: "Decide", what: "Scoring and ranking recommendations" },
  complete: { label: "Complete", what: "" },
};

/** Ledger figures, honest about what is an estimate and what the provider reported. */
export function ledger(run: Run) {
  const b = run.budget;
  const reconciled = b.committedCredits !== undefined;
  const committed = b.committedCredits ?? b.reservedCredits;
  const inFlight = b.inFlightCredits ?? 0;
  return {
    reconciled, committed, inFlight, ceiling: b.maxCredits, policy: b.policyMaxCredits ?? null, reported: b.actualCreditsReported,
    requests: b.requestsIssued, maxRequests: b.maxRequests, unreported: b.unreportedAttempts ?? 0, uncertain: b.uncertainAttempts ?? 0,
    over: b.overEstimateEvents ?? 0, halted: b.halted ?? null,
  };
}

export function LedgerSummary({ run, compact = false }: { run: Run; compact?: boolean }) {
  const l = ledger(run);
  const exposure = l.committed + l.inFlight;
  const pct = Math.min(100, Math.round((exposure / Math.max(1, l.ceiling)) * 100));
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-[0.7rem] text-sage">
        <span>{l.reconciled ? "Committed credits" : compact ? "Reserved (est.)" : "Credits reserved (estimate)"}</span>
        <span className="metric whitespace-nowrap text-ivory">{exposure} / {l.ceiling}</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line" role="meter" aria-valuenow={exposure} aria-valuemin={0} aria-valuemax={l.ceiling}
        aria-label={`Credits ${l.reconciled ? "committed" : "reserved"}: ${exposure} of an estimate ceiling of ${l.ceiling}`}>
        <div className={`h-full rounded-full transition-[width] duration-500 ${pct > 90 ? "bg-crimson" : "bg-gradient-to-r from-gold to-emerald"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="metric mt-1.5 text-[0.66rem] leading-relaxed text-sage-dim">
        {l.requests}/{l.maxRequests} requests · {l.reported} reported by Olostep
        {!compact && l.unreported > 0 && ` · ${l.unreported} unreported (estimate kept)`}
        {!compact && l.uncertain > 0 && ` · ${l.uncertain} uncertain`}
      </p>
      {!compact && (
        <p className="mt-1 text-[0.66rem] leading-relaxed text-sage-dim">
          Estimate ceiling, not a billing guarantee: Olostep does not enforce a per-run cap. {l.reconciled ? "" : "This run predates reconciled ledgers; figures are reservations."}
        </p>
      )}
    </div>
  );
}

export function ProgressPanel({ run, onCancel }: { run: Run; onCancel: () => void }) {
  const current = STAGES.indexOf(run.stage);
  const [now, setNow] = useState(() => Date.now());
  const [open, setOpen] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, []);
  const started = new Date(run.createdAt).getTime();
  const l = ledger(run);
  const feed = [...run.progress].reverse();
  const counts = [
    ["Evidence records", run.evidence.length],
    ["Competitors found", run.competitors.length],
    ["Investigated", run.competitors.filter((c) => c.investigation === "investigated").length],
    ["Findings", run.findings.length],
  ] as const;

  return (
    <section className="glass mx-auto max-w-3xl rounded-[22px] p-6 sm:p-8" aria-labelledby="progress-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="eyebrow">Research in progress</p>
          <h1 id="progress-title" className="ui-heading mt-1 text-2xl text-ivory sm:text-3xl">Studying {run.input.name}</h1>
        </div>
        <p className="metric flex items-center gap-1.5 text-sm text-sage"><Icon name="schedule" size={16} />{fmtElapsed(now - started)}</p>
      </div>

      <ol className="mt-7 space-y-1" aria-label="Research stages">
        {STAGES.slice(0, 6).map((s, i) => {
          const state = i < current ? "done" : i === current ? "active" : "todo";
          return (
            <li key={s} className={`flex items-center gap-3 rounded-xl px-3 py-2 ${state === "active" ? "bg-emerald/[0.08]" : ""}`} aria-current={state === "active" ? "step" : undefined}>
              <span className={`flex h-6 w-6 items-center justify-center rounded-full border text-[0.6rem] ${state === "done" ? "border-emerald/50 text-emerald" : state === "active" ? "border-emerald text-emerald" : "border-line-strong text-sage-dim"}`}>
                {state === "done" ? <Icon name="check_circle" size={14} /> : <span className={`metric ${state === "active" ? "animate-breathe" : ""}`}>{i + 1}</span>}
              </span>
              <span className={`text-sm ${state === "todo" ? "text-sage-dim" : "text-ivory"}`}>{LABELS[s]?.label}</span>
              {state === "active" && <span className="hidden text-xs text-sage sm:inline">— {LABELS[s]?.what}</span>}
              <span className="sr-only">{state === "done" ? "(complete)" : state === "active" ? "(in progress)" : "(pending)"}</span>
            </li>
          );
        })}
      </ol>

      <p className="sr-only" aria-live="polite">{feed[0]?.message ?? ""}</p>

      <dl className="mt-6 grid grid-cols-2 gap-px overflow-hidden rounded-xl border hairline bg-line sm:grid-cols-4">
        {counts.map(([k, n]) => (
          <div key={k} className="bg-ink/60 px-3 py-2.5">
            <dt className="text-[0.7rem] text-sage">{k}</dt>
            <dd className="metric mt-0.5 text-lg text-ivory">{n}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-6"><LedgerSummary run={run} /></div>
      {l.halted && <p className="mt-2 text-xs text-amber">{l.halted}</p>}

      {run.warnings.length > 0 && (
        <ul className="mt-5 space-y-1 text-xs text-amber" aria-label="Warnings so far">
          {run.warnings.slice(-4).map((w, i) => <li key={i} className="flex gap-2"><Icon name="warning" size={14} className="mt-px" />{w}</li>)}
        </ul>
      )}

      <div className="mt-6 border-t hairline pt-4">
        <button type="button" className="flex w-full items-center justify-between text-left text-sm text-sage hover:text-ivory" aria-expanded={open} aria-controls="activity-feed" onClick={() => setOpen((o) => !o)}>
          <span>Activity <span className="metric text-sage-dim">({run.progress.length} events · {run.usage.length} provider calls)</span></span>
          <Icon name="expand_more" className={`transition-transform ${open ? "rotate-180" : ""}`} />
        </button>
        <p className="mt-2 text-sm text-ivory">{feed[0]?.message ?? "Preparing…"}</p>
        {open && (
          <ul id="activity-feed" className="mt-3 max-h-80 space-y-1.5 overflow-y-auto pr-1">
            {feed.map((p, i) => (
              <li key={`${p.at}-${i}`} className="flex gap-3 text-xs">
                <span className="metric w-14 shrink-0 text-sage-dim">+{fmtElapsed(new Date(p.at).getTime() - started)}</span>
                <span className={p.level === "warn" ? "text-amber" : p.level === "error" ? "text-crimson-text" : "text-sage"}>{p.message}</span>
              </li>
            ))}
            {run.usage.slice(-12).reverse().map((u, i) => (
              <li key={`u${i}`} className="flex flex-wrap gap-x-3 text-[0.68rem] text-sage-dim">
                <span className="metric w-14 shrink-0">+{fmtElapsed(new Date(u.at).getTime() - started)}</span>
                <span className="metric">{u.endpoint}</span>
                <Badge tone={u.status === "ok" ? "emerald" : u.status === "skipped_budget" ? "amber" : u.status === "deduplicated" ? "sage" : "crimson"}>{u.status.replace(/_/g, " ")}</Badge>
                <span className="metric">reserved {u.estimatedCredits}{u.actualCredits !== null ? ` · reported ${u.actualCredits}` : ""}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="mt-6 flex items-center justify-between gap-3">
        <p className="text-xs text-sage-dim">No percentage is shown: stage durations depend on the provider.</p>
        <Button variant="danger" disabled={cancelling} onClick={() => { setCancelling(true); onCancel(); }}>{cancelling ? "Cancelling…" : "Cancel research"}</Button>
      </div>
    </section>
  );
}
