import { useCallback, useEffect, useRef, useState } from "react";
import type { Run, RunSummary } from "../shared/schemas";
import { api, type Health } from "./api";
import { Badge, Button, EvidenceContext, Mark } from "./components/ui";
import { Decisions } from "./views/Decisions";
import { EvidenceCard, EvidenceView } from "./views/Evidence";
import { Execution } from "./views/Execution";
import { Landscape } from "./views/Landscape";
import { Onboarding } from "./views/Onboarding";
import { Overview } from "./views/Overview";
import { BudgetMeter, ProgressPanel } from "./views/Progress";

const TABS = [
  { id: "overview", label: "Overview", n: "I" },
  { id: "landscape", label: "Landscape", n: "II" },
  { id: "evidence", label: "Evidence", n: "III" },
  { id: "decisions", label: "Decisions", n: "IV" },
  { id: "execution", label: "Execution", n: "V" },
] as const;
type Tab = (typeof TABS)[number]["id"];

function parseHash(): { runId: string | null; tab: Tab } {
  const m = window.location.hash.match(/^#\/run\/(run_[a-f0-9]{16})(?:\/(\w+))?/);
  const tab = (TABS.find((t) => t.id === m?.[2])?.id ?? "overview") as Tab;
  return { runId: m?.[1] ?? null, tab };
}

export function App() {
  const [route, setRoute] = useState(parseHash);
  const [health, setHealth] = useState<Health | null>(null);
  const [history, setHistory] = useState<RunSummary[]>([]);
  const [loadedRun, setRun] = useState<Run | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    api.health().then(setHealth, () => setHealth(null));
    if (!route.runId) api.listRuns().then((l) => setHistory(l.runs), () => undefined);
  }, [route.runId]);

  // Load + poll the active run
  useEffect(() => {
    if (!route.runId) return;
    let live = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const r = await api.getRun(route.runId!);
        if (!live) return;
        setRun(r);
        setLoadError(null);
        if (r.status === "running" || r.status === "queued") timer = window.setTimeout(load, 1200);
      } catch (e) {
        if (live) setLoadError((e as Error).message);
      }
    };
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [route.runId]);

  const go = useCallback((tab: string) => {
    if (route.runId) window.location.hash = `#/run/${route.runId}/${tab}`;
    window.scrollTo({ top: 0 });
  }, [route.runId]);

  const openEvidence = useCallback((id: string) => {
    setEvidenceId(id);
    dialogRef.current?.showModal();
  }, []);

  const run = route.runId && loadedRun?.id === route.runId ? loadedRun : null;
  const evidence = run?.evidence.find((e) => e.id === evidenceId);
  const running = run?.status === "running" || run?.status === "queued";

  return (
    <EvidenceContext.Provider value={openEvidence}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded focus:bg-ink focus:px-3 focus:py-2">Skip to content</a>
      <header className="glass-chrome sticky top-0 z-30">
        <div className="mx-auto flex max-w-7xl items-center gap-4 px-5 py-3 sm:px-8">
          <a href="#/" className="flex items-center gap-2.5" aria-label="Parallax home">
            <Mark />
            <span className="display text-2xl tracking-tight text-ivory">Parallax</span>
          </a>
          {run && (
            <nav className="ml-2 hidden flex-1 md:block" aria-label="Workspace">
              <ul className="flex gap-1">
                {TABS.map((t) => (
                  <li key={t.id}>
                    <a href={`#/run/${run.id}/${t.id}`} aria-current={route.tab === t.id ? "page" : undefined}
                      className={`flex items-baseline gap-1.5 rounded-lg px-3 py-1.5 text-sm transition-colors ${route.tab === t.id ? "bg-emerald/[0.12] text-ivory shadow-[inset_0_0_0_1px_rgb(54_184_122/0.3)]" : "text-sage hover:text-ivory"}`}>
                      <span className="font-mono text-[0.6rem] text-gold">{t.n}</span>{t.label}
                    </a>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <div className="ml-auto flex items-center gap-3">
            {run && <Badge tone={run.status === "completed" ? "emerald" : run.status === "failed" ? "crimson" : running ? "gold" : "amber"}>{run.status}</Badge>}
            {run && <a href="#/" className="text-sm text-sage hover:text-ivory">New research</a>}
          </div>
        </div>
        {run && (
          <nav className="border-t hairline md:hidden" aria-label="Workspace (mobile)">
            <ul className="flex overflow-x-auto px-3">
              {TABS.map((t) => (
                <li key={t.id} className="shrink-0">
                  <a href={`#/run/${run.id}/${t.id}`} aria-current={route.tab === t.id ? "page" : undefined}
                    className={`block border-b-2 px-3 py-2.5 text-sm ${route.tab === t.id ? "border-emerald text-ivory" : "border-transparent text-sage"}`}>{t.label}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </header>

      <main id="main">
        {!route.runId ? (
          <Onboarding health={health} history={history} onStarted={(id) => (window.location.hash = `#/run/${id}/overview`)} onOpen={(id) => (window.location.hash = `#/run/${id}/overview`)} />
        ) : loadError && !run ? (
          <div className="mx-auto max-w-xl px-6 py-24 text-center">
            <p className="display text-3xl text-ivory">This research could not be loaded.</p>
            <p className="mt-2 text-sm text-sage">{loadError}</p>
            <a href="#/" className="mt-6 inline-block text-sm text-gold-bright underline underline-offset-4">Return home</a>
          </div>
        ) : !run ? (
          <p className="animate-breathe py-24 text-center font-mono text-sm text-sage">Loading research…</p>
        ) : (
          <div className="mx-auto max-w-7xl px-5 pb-24 pt-8 sm:px-8 sm:pt-12">
            {running && <ProgressPanel run={run} onCancel={() => void api.cancelRun(run.id).catch(() => undefined)} />}
            {!running && (
              <>
                <div key={route.tab} className="animate-rise">
                  {route.tab === "overview" && <Overview run={run} onRun={setRun} go={go} />}
                  {route.tab === "landscape" && <Landscape run={run} />}
                  {route.tab === "evidence" && <EvidenceView run={run} />}
                  {route.tab === "decisions" && <Decisions run={run} onRun={setRun} />}
                  {route.tab === "execution" && <Execution run={run} go={go} />}
                </div>
                <aside className="mt-20 grid gap-6 border-t hairline pt-6 sm:grid-cols-[1fr_18rem]" aria-label="Run details">
                  <p className="font-mono text-[0.68rem] leading-relaxed text-sage-dim">
                    Run {run.id} · started {new Date(run.createdAt).toLocaleString()} · {run.evidence.length} evidence records · research via Olostep
                    (Scrapes, Searches, Answers). Conclusions are only as reliable as the public sources behind them. Review the evidence before you act.
                  </p>
                  <BudgetMeter run={run} />
                </aside>
              </>
            )}
          </div>
        )}
      </main>

      <dialog
        ref={dialogRef}
        className="m-auto w-[min(44rem,calc(100vw-2rem))] rounded-2xl bg-transparent p-0 text-ivory backdrop:bg-ink/70 backdrop:backdrop-blur-sm"
        onClose={() => setEvidenceId(null)}
        onClick={(e) => { if (e.target === dialogRef.current) dialogRef.current?.close(); }}
        aria-label={evidenceId ? `Evidence ${evidenceId}` : "Evidence"}
      >
        <div className="glass rounded-2xl p-2">
          <div className="flex items-center justify-between px-3 py-2">
            <p className="eyebrow">Evidence record</p>
            <Button variant="quiet" className="!px-2 !py-1" onClick={() => dialogRef.current?.close()} aria-label="Close evidence">Close ✕</Button>
          </div>
          {evidence ? <EvidenceCard e={evidence} /> : <p className="p-5 text-sm text-crimson-text">Evidence {evidenceId} was not found in this run's registry.</p>}
        </div>
      </dialog>
    </EvidenceContext.Provider>
  );
}
