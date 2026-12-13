import { useEffect, useState } from "react";
import { ApiError, api, type RunView } from "../api";
import { Badge, Button, CATEGORY_META, EmptyState, Icon, LinkButton, Notice, SectionHeading } from "../components/ui";

type Preview = { key: string; text: string } | { key: string; error: string; code?: string | undefined };

export function Execution({ run, go }: { run: RunView; go: (view: string) => void }) {
  const valid = run.recommendations.filter((r) => run.compat.approvals[r.id]?.state === "valid");
  const blocked = run.recommendations.filter((r) => ["stale", "legacy"].includes(run.compat.approvals[r.id]?.state ?? ""));
  const [selected, setSelected] = useState<string | null>(valid[0]?.id ?? null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const active = valid.find((r) => r.id === selected) ?? valid[0];
  /** A preview is only shown, copied or trusted for the exact recommendation and approval scope it was generated for. */
  const key = active ? `${active.id}:${run.compat.approvals[active.id]?.scopeHash}` : "";
  const current = preview && preview.key === key ? preview : null;
  const copied = copiedKey === key;

  useEffect(() => {
    if (!active) return;
    let live = true;
    api.briefText(run.id, active.id).then(
      (t) => {
        if (!live) return;
        setPreview(t.scopeHash && key.endsWith(t.scopeHash) ? { key, text: t.text } : { key, error: "The selection changed while the brief was loading. Reload the page to see the current state." });
      },
      (e: Error) => { if (live) setPreview({ key, error: e.message, code: e instanceof ApiError ? e.code : undefined }); },
    );
    return () => { live = false; };
  }, [run.id, active, key]);

  const blockedNotice = blocked.length > 0 && (
    <Notice tone="amber" icon="lock" title={`${blocked.length} selection${blocked.length > 1 ? "s" : ""} not exportable`}>
      {blocked.map((r) => r.title).join("; ")}. {blocked.some((r) => run.compat.approvals[r.id]?.state === "legacy")
        ? "Historical approvals did not record the proposal that was approved."
        : "The proposal changed after it was selected."}{" "}
      Select the current proposal again in Decisions to export its brief.
    </Notice>
  );

  if (!valid.length) {
    return (
      <div className="min-w-0 space-y-6">
        <SectionHeading eyebrow="Briefs" title="Product Evolution Briefs" as="h1" />
        {blockedNotice}
        <EmptyState title="Nothing exportable yet">
          Briefs are built from proposals you selected for consideration in Decisions. Each brief gives an engineer or coding agent the product context,
          the evidence and what remains uncertain. It is decision support, not an instruction to implement.
          <div className="mt-5"><Button variant="primary" onClick={() => go("decisions")}>Go to Decisions <Icon name="arrow_forward" size={18} /></Button></div>
        </EmptyState>
      </div>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      <SectionHeading eyebrow="Briefs" title="Product Evolution Briefs" as="h1">
        Each brief separates your own instructions and constraints from provisional, generated proposals and from untrusted research. It authorizes no
        change: whoever receives it must inspect the product and validate the assumptions it lists before proposing or making any change.
      </SectionHeading>
      {blockedNotice}
      <div className="flex flex-wrap gap-2">
        <LinkButton href={api.bundleUrl(run.id, "md")}>All briefs · Markdown</LinkButton>
        <LinkButton href={api.bundleUrl(run.id, "json")}>All briefs · JSON</LinkButton>
        <LinkButton href={api.exportUrl(run.id)}>Research record · JSON</LinkButton>
      </div>
      <div className="grid min-w-0 gap-6 lg:grid-cols-[17rem_minmax(0,1fr)]">
        <nav aria-label="Selected proposals">
          <ul className="space-y-2">
            {valid.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r.id)} aria-current={active?.id === r.id ? "true" : undefined}
                  className={`w-full rounded-2xl border p-4 text-left transition-colors ${active?.id === r.id ? "border-emerald/50 bg-emerald/[0.08]" : "border-line bg-surface/60 hover:border-line-strong"}`}>
                  <span className="flex items-center gap-2"><Badge tone={CATEGORY_META[r.category].tone}>{r.category}</Badge><span className="metric text-[0.66rem] text-gold-bright">{r.priority}</span></span>
                  <span className="ui-heading mt-2 block text-base text-ivory [overflow-wrap:anywhere]">{r.title}</span>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {active && (
          <section className="panel min-w-0 overflow-hidden" aria-label={`Product Evolution Brief for ${active.title}`} aria-busy={!current}>
            <div className="flex flex-wrap items-center gap-2 border-b hairline px-4 py-3 sm:px-5">
              <span className="metric min-w-0 truncate text-xs text-sage">{run.id}-{active.id}-brief.md</span>
              <div className="ml-auto flex flex-wrap gap-2">
                <Button variant="quiet" className="!min-h-9 !px-3 text-xs" disabled={!current || "error" in current}
                  onClick={async () => { if (current && "text" in current) { await navigator.clipboard.writeText(current.text); setCopiedKey(key); window.setTimeout(() => setCopiedKey(null), 1600); } }}>
                  <Icon name={copied ? "check_circle" : "content_copy"} size={16} />{copied ? "Copied" : "Copy"}
                </Button>
                <LinkButton href={api.briefUrl(run.id, active.id, "md")}>.md</LinkButton>
                <LinkButton href={api.briefUrl(run.id, active.id, "json")}>.json</LinkButton>
              </div>
            </div>
            <p className="sr-only" aria-live="polite">{copied ? "Brief copied to clipboard" : current ? "Brief preview loaded" : "Loading brief preview"}</p>
            {!current ? (
              <p className="animate-breathe p-5 font-mono text-sm text-sage">Loading the brief for this selection…</p>
            ) : "error" in current ? (
              <div className="p-5"><Notice tone="crimson" icon="warning">{current.error}</Notice></div>
            ) : (
              <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words bg-ink/50 p-5 font-mono text-[0.78rem] leading-relaxed text-sage" tabIndex={0} aria-label="Product Evolution Brief preview">{current.text}</pre>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
