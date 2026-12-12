import { useEffect, useState } from "react";
import type { Run } from "../../shared/schemas";
import { api } from "../api";
import { Badge, Button, CATEGORY_META, EmptyState, LinkButton, SectionHeading } from "../components/ui";

export function Execution({ run, go }: { run: Run; go: (tab: string) => void }) {
  const approved = run.recommendations.filter((r) => r.review.status === "approved");
  const [selected, setSelected] = useState<string | null>(approved[0]?.id ?? null);
  const [text, setText] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const active = approved.find((r) => r.id === selected) ?? approved[0];
  const approvedKey = approved.map((r) => `${r.id}:${r.review.reviewedAt}`).join(",");

  useEffect(() => {
    if (!active) return;
    let live = true;
    api.packText(run.id, active.id).then((t) => { if (live) { setText(t.text); setError(null); } }, (e: Error) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [run.id, active, approvedKey]);

  if (!approved.length) {
    return (
      <div>
        <SectionHeading eyebrow="Execution" title="Execution packs" />
        <EmptyState title="Nothing approved yet">
          Execution packs are generated only from recommendations you have approved. Each pack is a self-contained brief that Claude Code, Codex or another
          engineering agent can work from.
          <div className="mt-5"><Button variant="primary" onClick={() => go("decisions")}>Go to Decisions →</Button></div>
        </EmptyState>
      </div>
    );
  }

  return (
    <div>
      <SectionHeading eyebrow="Execution" title="Ready for supervised execution">
        Each pack contains the objective, context, cited evidence, scope, non-goals, constraints, acceptance criteria, a verification plan and
        re-evaluation criteria. Parallax does not run coding agents or change any repository. You hand the pack over yourself.
      </SectionHeading>
      <div className="mb-6 flex flex-wrap gap-2">
        <LinkButton href={api.bundleUrl(run.id, "md")}>↓ All packs · Markdown</LinkButton>
        <LinkButton href={api.bundleUrl(run.id, "json")}>↓ All packs · JSON</LinkButton>
        <LinkButton href={api.exportUrl(run.id)}>↓ Full research record · JSON</LinkButton>
      </div>
      <div className="grid gap-6 lg:grid-cols-[18rem_1fr]">
        <nav aria-label="Approved recommendations">
          <ul className="space-y-2">
            {approved.map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => setSelected(r.id)} aria-current={active?.id === r.id}
                  className={`w-full rounded-xl border p-4 text-left transition-colors ${active?.id === r.id ? "border-emerald/50 bg-emerald/[0.07]" : "border-line bg-surface hover:border-line-strong"}`}>
                  <div className="flex items-center gap-2"><Badge tone={CATEGORY_META[r.category].tone}>{r.category}</Badge><span className="font-mono text-[0.66rem] text-gold">{r.priority}</span></div>
                  <p className="display mt-2 text-lg leading-snug text-ivory">{r.title}</p>
                </button>
              </li>
            ))}
          </ul>
        </nav>
        {active && (
          <section className="panel min-w-0 overflow-hidden" aria-label={`Execution pack for ${active.title}`}>
            <div className="flex flex-wrap items-center gap-2 border-b hairline px-5 py-3">
              <span className="font-mono text-xs text-sage">{run.id}-{active.id}.md</span>
              <div className="ml-auto flex flex-wrap gap-2">
                <Button variant="quiet" className="!px-2 !py-1 text-xs" onClick={async () => { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1600); }}>
                  {copied ? "Copied ✓" : "Copy"}
                </Button>
                <LinkButton href={api.packUrl(run.id, active.id, "md")}>↓ .md</LinkButton>
                <LinkButton href={api.packUrl(run.id, active.id, "json")}>↓ .json</LinkButton>
              </div>
            </div>
            {error ? (
              <p role="alert" className="p-5 text-sm text-crimson-text">{error}</p>
            ) : (
              <pre className="max-h-[70vh] overflow-auto whitespace-pre-wrap break-words bg-ink/50 p-5 font-mono text-[0.78rem] leading-relaxed text-sage" tabIndex={0}>{text || "Loading…"}</pre>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
