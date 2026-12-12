import { useMemo, useState } from "react";
import type { ClaimClass, Evidence as EvidenceRecord, Run } from "../../shared/schemas";
import { Badge, CLASS_META, EmptyState, fmtTime, GROUNDING_META, SafeLink, SectionHeading } from "../components/ui";

export function EvidenceCard({ e, highlight = false }: { e: EvidenceRecord; highlight?: boolean }) {
  return (
    <article id={`evidence-${e.id}`} className={`panel p-5 ${highlight ? "ring-1 ring-gold/60" : ""}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-sm text-gold-bright">{e.id}</span>
        <Badge tone={CLASS_META[e.classification].tone} title={CLASS_META[e.classification].hint}>{CLASS_META[e.classification].label}</Badge>
        <Badge tone={GROUNDING_META[e.grounding].tone} title={GROUNDING_META[e.grounding].hint}>{GROUNDING_META[e.grounding].label}</Badge>
        <span className="ml-auto font-mono text-[0.66rem] text-sage-dim">{e.subject}</span>
      </header>
      <h3 className="mt-3 text-sm font-medium text-ivory">{e.title}</h3>
      <SafeLink url={e.url} className="mt-0.5 block break-all font-mono text-[0.7rem] text-sage">{e.url ?? (e.provider === "user" ? "User-provided" : "Provider synthesis (no single source URL)")}</SafeLink>
      <blockquote className="prose-quote mt-4">“{e.passage}”</blockquote>
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-1 text-[0.7rem] sm:grid-cols-4">
        <div><dt className="text-sage-dim">Retrieved</dt><dd className="font-mono text-sage">{fmtTime(e.retrievedAt)}</dd></div>
        <div><dt className="text-sage-dim">Via</dt><dd className="font-mono text-sage">{e.provider}</dd></div>
        <div><dt className="text-sage-dim">Source type</dt><dd className="font-mono text-sage">{e.sourceType.replace(/_/g, " ")}</dd></div>
        <div><dt className="text-sage-dim">Status</dt><dd className="font-mono text-sage">{e.retrievalStatus.replace(/_/g, " ")}</dd></div>
      </dl>
      {e.limitations.length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t hairline pt-3 text-xs leading-relaxed text-sage-dim">
          {e.limitations.map((l, i) => <li key={i}>— {l}</li>)}
        </ul>
      )}
      <p className="mt-2 text-[0.66rem] text-sage-dim">The retrieval time shows when Parallax fetched this. It is not a publication date.</p>
    </article>
  );
}

export function EvidenceView({ run }: { run: Run }) {
  const [cls, setCls] = useState<ClaimClass | "all">("all");
  const [q, setQ] = useState("");
  const filtered = useMemo(
    () => run.evidence.filter((e) => (cls === "all" || e.classification === cls) && (!q || `${e.id} ${e.subject} ${e.title} ${e.passage}`.toLowerCase().includes(q.toLowerCase()))),
    [run.evidence, cls, q],
  );
  const v = run.verification;
  const totals = run.usage.reduce((a, u) => ({ est: a.est + (u.status === "ok" || u.status === "error" ? u.estimatedCredits : 0), act: a.act + (u.actualCredits ?? 0) }), { est: 0, act: 0 });

  return (
    <div className="space-y-14">
      {v && (
        <section>
          <SectionHeading eyebrow="Verification" title="How much of this holds up">
            These checks are mechanical: references must resolve, quotes must be found in the retrieved page, and supporting passages must share key terms
            with the claim. Cited sources are retrieved again where the budget allows. None of this replaces human fact-checking.
          </SectionHeading>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-xl border hairline bg-line sm:grid-cols-4">
            {[
              ["Quotes located in page text", `${v.quotesGrounded}/${v.quotesChecked}`, `${v.quotesUngrounded} rejected as ungrounded`],
              ["Invalid references removed", `${v.invalidReferencesRemoved}`, `of ${v.referencesChecked} checked`],
              ["Findings supported", `${v.findingsSupported}`, `${v.findingsPartial} partial · ${v.findingsProviderOnly} provider-only`],
              ["Unsupported / contradicted", `${v.findingsUnsupported} / ${v.contradictions}`, `${v.recommendationsDowngraded} decision(s) downgraded`],
            ].map(([k, n, s]) => (
              <div key={k} className="bg-surface p-4">
                <dt className="text-xs text-sage">{k}</dt>
                <dd className="display mt-1 text-3xl text-ivory">{n}</dd>
                <dd className="font-mono text-[0.66rem] text-sage-dim">{s}</dd>
              </div>
            ))}
          </dl>
          <ul className="mt-3 space-y-1 text-xs text-sage-dim">{v.notes.map((n, i) => <li key={i}>— {n}</li>)}</ul>
          {v.sourcesIndependentlyRetrieved > 0 && <p className="mt-1 text-xs text-sage">{v.sourcesIndependentlyRetrieved} provider-cited source(s) were independently retrieved during verification.</p>}
        </section>
      )}

      <section>
        <SectionHeading eyebrow="Evidence registry" title={`${run.evidence.length} records`}>
          Every finding, matrix cell and decision cites records from this registry. Excerpts are untrusted third-party content and are shown as plain text.
        </SectionHeading>
        <div className="mb-5 flex flex-wrap gap-3">
          <label className="sr-only" htmlFor="ev-q">Search evidence</label>
          <input id="ev-q" className="field max-w-xs" placeholder="Search evidence…" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="sr-only" htmlFor="ev-c">Filter by classification</label>
          <select id="ev-c" className="field max-w-52" value={cls} onChange={(e) => setCls(e.target.value as ClaimClass | "all")}>
            <option value="all">All classifications</option>
            {Object.entries(CLASS_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
          </select>
        </div>
        {filtered.length === 0 ? (
          <EmptyState title="No matching evidence" />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">{filtered.map((e) => <EvidenceCard key={e.id} e={e} />)}</div>
        )}
      </section>

      <section>
        <SectionHeading eyebrow="Research transparency" title="Provider log">
          Every Olostep request this run made or skipped. Estimates are reserved before each request. Actual credits are shown where Olostep reports
          them; Answers responses do not report credits, so those stay estimates.
        </SectionHeading>
        <div className="overflow-x-auto rounded-xl border hairline">
          <table className="w-full min-w-[720px] text-left text-xs">
            <thead className="bg-surface text-sage">
              <tr>
                <th scope="col" className="px-4 py-2.5 font-normal">Time</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Endpoint</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Purpose</th>
                <th scope="col" className="px-4 py-2.5 font-normal">Status</th>
                <th scope="col" className="px-4 py-2.5 text-right font-normal">Est.</th>
                <th scope="col" className="px-4 py-2.5 text-right font-normal">Actual</th>
                <th scope="col" className="px-4 py-2.5 text-right font-normal">ms</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line font-mono">
              {run.usage.map((u, i) => (
                <tr key={i} className="bg-ink/40">
                  <td className="px-4 py-2 text-sage-dim">{new Date(u.at).toLocaleTimeString()}</td>
                  <td className="px-4 py-2 text-ivory">{u.endpoint}</td>
                  <td className="px-4 py-2 text-sage">{u.purpose}{u.detail && <span className="block text-[0.65rem] text-crimson-text">{u.detail}</span>}</td>
                  <td className="px-4 py-2"><Badge tone={u.status === "ok" ? "emerald" : u.status === "deduplicated" ? "sage" : u.status === "skipped_budget" ? "amber" : "crimson"}>{u.status.replace(/_/g, " ")}</Badge></td>
                  <td className="px-4 py-2 text-right text-sage">{u.estimatedCredits}</td>
                  <td className="px-4 py-2 text-right text-ivory">{u.actualCredits ?? "—"}</td>
                  <td className="px-4 py-2 text-right text-sage-dim">{u.durationMs}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="bg-surface font-mono text-sage">
              <tr>
                <td colSpan={4} className="px-4 py-2.5">Totals (estimates include failed attempts; actual is provider-reported only)</td>
                <td className="px-4 py-2.5 text-right text-ivory">{totals.est}</td>
                <td className="px-4 py-2.5 text-right text-ivory">{totals.act || "—"}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
