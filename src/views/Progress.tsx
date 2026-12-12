import { STAGES, type Run } from "../../shared/schemas";
import { Button } from "../components/ui";

const LABELS: Record<string, string> = {
  understand: "Understand", discover: "Discover", investigate: "Investigate", evaluate: "Evaluate", verify: "Verify", decide: "Decide", complete: "Complete",
};

export function BudgetMeter({ run }: { run: Run }) {
  const b = run.budget;
  const pct = Math.min(100, Math.round((b.reservedCredits / b.maxCredits) * 100));
  return (
    <div>
      <div className="flex items-baseline justify-between font-mono text-[0.7rem] text-sage">
        <span>Credits reserved (estimated)</span>
        <span className="text-ivory">{b.reservedCredits} / {b.maxCredits}</span>
      </div>
      <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-line" role="progressbar" aria-valuenow={b.reservedCredits} aria-valuemin={0} aria-valuemax={b.maxCredits} aria-label="Research budget used">
        <div className={`h-full rounded-full transition-[width] duration-500 ${pct > 90 ? "bg-crimson" : "bg-gradient-to-r from-gold to-emerald"}`} style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1.5 font-mono text-[0.66rem] text-sage-dim">
        {b.requestsIssued}/{b.maxRequests} requests{b.actualCreditsReported ? ` · ${b.actualCreditsReported} credits reported by provider` : ""}
      </p>
    </div>
  );
}

export function ProgressPanel({ run, onCancel }: { run: Run; onCancel: () => void }) {
  const current = STAGES.indexOf(run.stage);
  const recent = [...run.progress].reverse().slice(0, 8);
  return (
    <section className="glass animate-rise mx-auto mt-8 max-w-3xl rounded-2xl p-6 sm:p-8" aria-live="polite" aria-busy="true">
      <p className="eyebrow">Research in progress</p>
      <h2 className="display mt-1 text-3xl text-ivory">Studying {run.input.name}</h2>
      <ol className="mt-6 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {STAGES.slice(0, 6).map((s, i) => {
          const state = i < current ? "done" : i === current ? "active" : "todo";
          return (
            <li key={s} className={`rounded-lg border px-2.5 py-2 text-center text-xs transition-colors ${state === "active" ? "border-emerald/60 bg-emerald/[0.08] text-ivory" : state === "done" ? "border-line text-emerald" : "border-line text-sage-dim"}`}>
              <span className={`mb-1 block font-mono text-[0.6rem] ${state === "active" ? "animate-breathe text-emerald" : ""}`}>{state === "done" ? "✓" : String(i + 1).padStart(2, "0")}</span>
              {LABELS[s]}
            </li>
          );
        })}
      </ol>
      <div className="mt-6"><BudgetMeter run={run} /></div>
      <ul className="mt-6 space-y-2 border-t hairline pt-4">
        {recent.map((p, i) => (
          <li key={`${p.at}-${i}`} className={`flex gap-3 text-sm ${i === 0 ? "text-ivory" : "text-sage"}`}>
            <span className="w-16 shrink-0 font-mono text-[0.68rem] leading-5 text-sage-dim">{new Date(p.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            <span className={p.level === "warn" ? "text-amber" : p.level === "error" ? "text-crimson-text" : ""}>{p.message}</span>
          </li>
        ))}
        {!recent.length && <li className="text-sm text-sage">Preparing…</li>}
      </ul>
      <div className="mt-6 flex justify-end">
        <Button variant="danger" onClick={onCancel}>Cancel research</Button>
      </div>
    </section>
  );
}
