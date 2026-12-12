import { useCallback, useEffect, useRef, useState } from "react";
import type { RunSummary, UnreadableRun } from "../shared/schemas";
import { api, type Health, type RunView } from "./api";
import { Badge, EvidenceContext, Icon, IconButton, Mark, type IconName } from "./components/ui";
import { Decisions } from "./views/Decisions";
import { EvidenceCard, EvidenceView } from "./views/Evidence";
import { Execution } from "./views/Execution";
import { Landscape } from "./views/Landscape";
import { Onboarding } from "./views/Onboarding";
import { Overview } from "./views/Overview";
import { LedgerSummary, ProgressPanel } from "./views/Progress";

const VIEWS: readonly { id: string; label: string; icon: IconName }[] = [
  { id: "overview", label: "Overview", icon: "dashboard" },
  { id: "landscape", label: "Landscape", icon: "travel_explore" },
  { id: "evidence", label: "Evidence", icon: "fact_check" },
  { id: "decisions", label: "Decisions", icon: "gavel" },
  { id: "execution", label: "Execution", icon: "rocket_launch" },
];
type View = "overview" | "landscape" | "evidence" | "decisions" | "execution";

function parseHash(): { runId: string | null; view: View } {
  const m = window.location.hash.match(/^#\/run\/(run_[a-f0-9]{16})(?:\/(\w+))?/);
  const view = (VIEWS.find((t) => t.id === m?.[2])?.id ?? "overview") as View;
  return { runId: m?.[1] ?? null, view };
}

const STATUS_TONE = { completed: "emerald", partial: "amber", failed: "crimson", cancelled: "amber", interrupted: "amber", running: "gold", queued: "gold" } as const;

export function App() {
  const [route, setRoute] = useState(parseHash);
  const [health, setHealth] = useState<Health | null>(null);
  const [history, setHistory] = useState<{ runs: RunSummary[]; unreadable: UnreadableRun[] }>({ runs: [], unreadable: [] });
  const [loadedRun, setRun] = useState<RunView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const menuButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const onHash = () => {
      setRoute(parseHash());
      setMenuOpen(false);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    api.health().then(setHealth, () => setHealth(null));
    if (!route.runId) api.listRuns().then((l) => setHistory({ runs: l.runs, unreadable: l.unreadable }), () => undefined);
  }, [route.runId]);

  // Load and poll the open run.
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

  // Escape closes the mobile menu and returns focus to its button.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuOpen(false);
        menuButtonRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const go = useCallback((view: string) => {
    if (route.runId) window.location.hash = `#/run/${route.runId}/${view}`;
    window.scrollTo({ top: 0 });
  }, [route.runId]);

  const openEvidence = useCallback((id: string) => {
    setEvidenceId(id);
    dialogRef.current?.showModal();
  }, []);

  /** Skip link: move focus to the main region without touching the hash route (OMEGA-12). */
  const skipToMain = (e: React.MouseEvent<HTMLAnchorElement>) => {
    e.preventDefault();
    mainRef.current?.focus();
    mainRef.current?.scrollIntoView({ block: "start" });
  };

  const run = route.runId && loadedRun?.id === route.runId ? loadedRun : null;
  const evidence = run?.evidence.find((e) => e.id === evidenceId);
  const running = run?.status === "running" || run?.status === "queued";
  const workspace = !!route.runId;

  const nav = (idPrefix: string) => (
    <ul className="space-y-1">
      {VIEWS.map((t) => (
        <li key={t.id}>
          <a id={`${idPrefix}-${t.id}`} href={run ? `#/run/${run.id}/${t.id}` : undefined} aria-current={route.view === t.id ? "page" : undefined} className="nav-item">
            <Icon name={t.icon} />
            {t.label}
          </a>
        </li>
      ))}
    </ul>
  );

  return (
    <EvidenceContext.Provider value={openEvidence}>
      <a href="#main" onClick={skipToMain}
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[60] focus:rounded-xl focus:bg-ink focus:px-4 focus:py-2 focus:text-ivory focus:ring-2 focus:ring-gold-bright">
        Skip to content
      </a>

      {workspace && (
        <>
          {/* Desktop: floating smoked-glass sidebar */}
          <aside className="glass-1 fixed bottom-4 left-4 top-4 z-30 hidden w-60 flex-col rounded-[22px] p-4 lg:flex" aria-label="Workspace">
            <a href="#/" className="flex items-center gap-2.5 px-2 py-1" aria-label="Parallax — new research">
              <Mark />
              <span className="display text-2xl tracking-tight text-ivory">Parallax</span>
            </a>
            {run && (
              <div className="mt-6 px-2">
                <p className="eyebrow">Research</p>
                <p className="ui-heading mt-1 truncate text-base text-ivory" title={run.input.name}>{run.input.name}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  <Badge tone={STATUS_TONE[run.status]}>{run.status}</Badge>
                  <Badge tone={{ insufficient: "crimson", limited: "amber", adequate: "emerald" }[run.compat.coverage.level] as "crimson"}>{run.compat.coverage.level}</Badge>
                  {run.compat.legacy && <Badge tone="sage" title="Recorded by an earlier Parallax version">legacy</Badge>}
                </div>
              </div>
            )}
            <nav className="mt-6" aria-label="Views">{nav("side")}</nav>
            <div className="mt-auto space-y-4 px-2">
              {run && !running && <LedgerSummary run={run} compact />}
              <a href="#/" className="nav-item -mx-2"><Icon name="add" />New research</a>
            </div>
          </aside>

          {/* Mobile and tablet: top bar with an accessible menu */}
          <header className="glass-0 sticky top-0 z-30 border-b hairline lg:hidden">
            <div className="flex items-center gap-3 px-4 py-2.5">
              <a href="#/" className="flex items-center gap-2" aria-label="Parallax — new research"><Mark size={24} /><span className="display text-xl text-ivory">Parallax</span></a>
              {run && <span className="min-w-0 flex-1 truncate text-right text-xs text-sage">{VIEWS.find((v) => v.id === route.view)?.label}</span>}
              <IconButton ref={menuButtonRef} icon={menuOpen ? "close" : "menu"} label={menuOpen ? "Close navigation" : "Open navigation"}
                aria-expanded={menuOpen} aria-controls="mobile-nav" onClick={() => setMenuOpen((o) => !o)} className="ml-auto" />
            </div>
            {menuOpen && (
              <nav id="mobile-nav" aria-label="Views" className="animate-fade border-t hairline px-3 pb-4 pt-3">
                {run && (
                  <div className="mb-3 flex flex-wrap items-center gap-2 px-2">
                    <span className="ui-heading text-base text-ivory">{run.input.name}</span>
                    <Badge tone={STATUS_TONE[run.status]}>{run.status}</Badge>
                  </div>
                )}
                {nav("mnav")}
                <a href="#/" className="nav-item mt-2"><Icon name="add" />New research</a>
              </nav>
            )}
          </header>
        </>
      )}

      <main id="main" ref={mainRef} tabIndex={-1} className={workspace ? "lg:pl-[17rem]" : ""}>
        {!route.runId ? (
          <Onboarding health={health} history={history.runs} unreadable={history.unreadable}
            onStarted={(id) => (window.location.hash = `#/run/${id}/overview`)} onOpen={(id) => (window.location.hash = `#/run/${id}/overview`)} />
        ) : loadError && !run ? (
          <div className="mx-auto max-w-xl px-6 py-24 text-center">
            <p className="ui-heading text-2xl text-ivory">This research could not be loaded.</p>
            <p className="mt-2 text-sm text-sage">{loadError}</p>
            <a href="#/" className="mt-6 inline-block text-sm text-gold-bright underline underline-offset-4">Return home</a>
          </div>
        ) : !run ? (
          <p className="animate-breathe py-24 text-center font-mono text-sm text-sage" role="status">Loading research…</p>
        ) : (
          <div className="mx-auto max-w-6xl px-4 pb-24 pt-6 sm:px-8 sm:pt-10">
            {running ? (
              <ProgressPanel run={run} onCancel={() => void api.cancelRun(run.id).catch(() => undefined)} />
            ) : (
              <div key={route.view} className="animate-fade min-w-0">
                {route.view === "overview" && <Overview run={run} onRun={setRun} go={go} />}
                {route.view === "landscape" && <Landscape run={run} />}
                {route.view === "evidence" && <EvidenceView run={run} />}
                {route.view === "decisions" && <Decisions run={run} onRun={setRun} />}
                {route.view === "execution" && <Execution run={run} go={go} />}
              </div>
            )}
            {!running && (
              <footer className="mt-20 border-t hairline pt-6 lg:hidden">
                <LedgerSummary run={run} />
              </footer>
            )}
            <p className="mt-8 font-mono text-[0.68rem] leading-relaxed text-sage-dim">
              Run {run.id} · started {new Date(run.createdAt).toLocaleString()} · research via Olostep (Scrapes, Searches, Answers). Conclusions are only as
              reliable as the public sources behind them. Review the evidence before you act.
            </p>
          </div>
        )}
      </main>

      <dialog
        ref={dialogRef}
        className="m-auto w-[min(46rem,calc(100vw-1.5rem))] max-h-[calc(100dvh-2rem)] rounded-[22px] bg-transparent p-0 text-ivory"
        onClose={() => setEvidenceId(null)}
        onClick={(e) => { if (e.target === dialogRef.current) dialogRef.current?.close(); }}
        aria-label={evidenceId ? `Evidence ${evidenceId}` : "Evidence"}
      >
        <div className="glass-3 rounded-[22px] p-2">
          <div className="flex items-center justify-between px-3 py-1">
            <p className="eyebrow">Evidence record</p>
            <IconButton icon="close" label="Close evidence" onClick={() => dialogRef.current?.close()} />
          </div>
          {evidence ? <EvidenceCard e={evidence} run={run} flat /> : <p className="p-5 text-sm text-crimson-text">Evidence {evidenceId} was not found in this run's registry.</p>}
        </div>
      </dialog>
    </EvidenceContext.Provider>
  );
}
