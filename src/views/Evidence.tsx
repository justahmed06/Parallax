import { useMemo, useState } from "react";
import type { ClaimClass, Evidence as EvidenceRecord, Run } from "../../shared/schemas";
import { Badge, CLASS_META, EmptyState, fmtTime, GROUNDING_META, Icon, ROLE_META, SafeLink, SectionHeading } from "../components/ui";

const RELATION_LABEL: Record<string, string> = {
  supports: "Supports the capability",
  limited: "States a limit",
  conditional: "Conditional (plan/edition/release)",
  negates: "States it is not supported",
  unrelated: "Not about the capability",
  polarity_unclear: "Polarity unclear — not counted",
  other_entity: "About another entity — not counted",
  ambiguous_entity: "Names several products — not counted",
  incomplete: "Covers only part of the capability — partial at most",
  instruction: "Usage instruction — partial at most",
  recommendation: "Advice to the user — not counted",
};

function Row({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-sage-dim">{k}</dt>
      <dd className="metric text-sage [overflow-wrap:anywhere]">{v}</dd>
    </div>
  );
}

export function EvidenceCard({ e, run, flat = false }: { e: EvidenceRecord; run?: Run | null; flat?: boolean }) {
  const role = e.sourceRole ? ROLE_META[e.sourceRole] : null;
  const dim = e.relation?.dimensionId ? run?.dimensions.find((d) => d.id === e.relation!.dimensionId) : null;
  const providerOnly = e.provider === "olostep.answers";
  return (
    <article id={`evidence-${e.id}`} className={`min-w-0 p-5 ${flat ? "" : "panel"}`}>
      <header className="flex flex-wrap items-center gap-2">
        <span className="metric text-sm text-gold-bright">{e.id}</span>
        <Badge tone={CLASS_META[e.classification].tone} title={CLASS_META[e.classification].hint}>{CLASS_META[e.classification].label}</Badge>
        <Badge tone={GROUNDING_META[e.grounding].tone} title={GROUNDING_META[e.grounding].hint}>{GROUNDING_META[e.grounding].label}</Badge>
        {role && <Badge tone="sage" title={role.hint}>{role.label}</Badge>}
      </header>
      <p className="mt-2 text-xs text-sage-dim">About <span className="text-sage">{e.subject}</span>{e.publisher ? <> · published by <span className="metric text-sage">{e.publisher}</span></> : null}</p>
      <h3 className="mt-2 text-sm font-semibold text-ivory [overflow-wrap:anywhere]">{e.title}</h3>
      <SafeLink url={e.url} className="mt-0.5 block font-mono text-[0.7rem] text-sage">{e.url ?? (e.provider === "user" ? "User-provided" : "Provider synthesis (no single source URL)")}</SafeLink>
      <blockquote className="prose-quote mt-4">“{e.passage}”</blockquote>
      {e.quoteMatch === "approximate" && e.extractorText && (
        <p className="mt-2 text-xs leading-relaxed text-sage-dim">
          Approximate match: the page's own wording is shown above. The extractor returned: <span className="italic text-sage">“{e.extractorText}”</span>
        </p>
      )}
      {e.relation && (
        <p className="mt-3 flex flex-wrap items-center gap-2 text-xs text-sage">
          <Icon name="fact_check" size={16} className="text-gold-bright" />
          {dim ? <span className="text-ivory">{dim.name}:</span> : null} {RELATION_LABEL[e.relation.verdict] ?? e.relation.verdict}
          {e.relation.reasons.length > 0 && <span className="text-sage-dim">— {e.relation.reasons.join(" ")}</span>}
        </p>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2 text-[0.7rem] sm:grid-cols-3">
        <Row k={providerOnly ? "Cited by provider" : "Retrieved by Parallax"} v={fmtTime(providerOnly ? (e.citedAt ?? e.retrievedAt) : e.retrievedAt)} />
        <Row k="Via" v={e.provider} />
        <Row k="Source type" v={e.sourceType.replace(/_/g, " ")} />
        {e.quoteMatch && <Row k="Quote match" v={e.quoteMatch} />}
        {e.contentHash && <Row k="Page hash" v={<span title={e.contentHash}>{e.contentHash.slice(0, 19)}…</span>} />}
        {e.providerReportedUrl && e.providerReportedUrl !== e.url && <Row k="Provider-reported URL" v={e.providerReportedUrl} />}
      </dl>
      {e.limitations.length > 0 && (
        <ul className="mt-3 space-y-0.5 border-t hairline pt-3 text-xs leading-relaxed text-sage-dim">
          {e.limitations.map((l, i) => <li key={i}>— {l}</li>)}
        </ul>
      )}
      <p className="mt-2 text-[0.66rem] text-sage-dim">
        {providerOnly ? "Parallax did not retrieve this at the time shown; it is when the provider cited it." : "Retrieval time is when Parallax fetched the page, not when it was published or updated."}
      </p>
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

  return (
    <div className="min-w-0 space-y-14">
      {v && (
        <section>
          <SectionHeading eyebrow="Verification" title="How much of this holds up" as="h1">
            Mechanical checks: references must resolve, quotes must be located in the retrieved page and be about the capability, and each clause of a
            finding must be supported by a single cited passage. None of this replaces human fact-checking.
          </SectionHeading>
          <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-2xl border hairline bg-line min-[420px]:grid-cols-2 lg:grid-cols-4">
            {[
              ["Quotes located", `${v.quotesGrounded}/${v.quotesChecked}`, `${v.quotesUngrounded} rejected`],
              ["Invalid references removed", `${v.invalidReferencesRemoved}`, `of ${v.referencesChecked} checked`],
              ["Findings supported", `${v.findingsSupported}`, `${v.findingsPartial} partial · ${v.findingsProviderOnly} provider-only`],
              ["Unsupported / contradicted", `${v.findingsUnsupported} / ${v.contradictions}`, `${v.recommendationsDowngraded} decision(s) downgraded`],
            ].map(([k, n, s]) => (
              <div key={k} className="min-w-0 bg-surface p-4">
                <dt className="text-xs text-sage">{k}</dt>
                <dd className="metric mt-1 text-2xl text-ivory">{n}</dd>
                <dd className="text-[0.7rem] text-sage-dim">{s}</dd>
              </div>
            ))}
          </dl>
          <ul className="mt-3 space-y-1 text-xs text-sage-dim">{v.notes.map((n, i) => <li key={i}>— {n}</li>)}</ul>
        </section>
      )}

      <section>
        <SectionHeading eyebrow="Evidence registry" title={`${run.evidence.length} records`}>
          Every finding, matrix cell and decision cites records from this registry. Excerpts are untrusted third-party content, shown as plain text.
        </SectionHeading>
        <div className="mb-5 flex flex-wrap gap-3">
          <label className="sr-only" htmlFor="ev-q">Search evidence</label>
          <input id="ev-q" type="search" className="field min-w-0 flex-1 basis-48 sm:max-w-xs" placeholder="Search evidence…" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="sr-only" htmlFor="ev-c">Filter by classification</label>
          <select id="ev-c" className="field min-w-0 flex-1 basis-40 sm:max-w-56" value={cls} onChange={(e) => setCls(e.target.value as ClaimClass | "all")}>
            <option value="all">All classifications</option>
            {Object.entries(CLASS_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
          </select>
        </div>
        <p className="sr-only" aria-live="polite">{filtered.length} records shown</p>
        {filtered.length === 0 ? (
          <EmptyState title="No matching evidence" />
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">{filtered.map((e) => <EvidenceCard key={e.id} e={e} run={run} />)}</div>
        )}
      </section>

      <section>
        <SectionHeading eyebrow="Research transparency" title="Provider log">
          Every Olostep request this run made or skipped. Each attempt reserved its estimate first; reported charges replace estimates only where Olostep
          reports them.
        </SectionHeading>
        <ol className="space-y-2">
          {run.usage.map((u, i) => (
            <li key={i} className="panel !rounded-xl grid min-w-0 grid-cols-[1fr_auto] gap-x-4 gap-y-1 px-4 py-3 text-xs sm:grid-cols-[6rem_9rem_1fr_auto_auto]">
              <span className="metric text-sage-dim">{new Date(u.at).toLocaleTimeString()}</span>
              <span className="metric text-ivory sm:order-none">{u.endpoint}</span>
              <span className="col-span-2 min-w-0 text-sage [overflow-wrap:anywhere] sm:col-span-1">
                {u.purpose}
                {u.detail && <span className="block text-[0.68rem] text-crimson-text">{u.detail}</span>}
              </span>
              <span className="flex flex-wrap gap-1">
                <Badge tone={u.status === "ok" ? "emerald" : u.status === "deduplicated" ? "sage" : u.status === "skipped_budget" ? "amber" : "crimson"}>{u.status.replace(/_/g, " ")}</Badge>
                {u.settlement && u.settlement !== "reported" && <Badge tone={u.settlement === "uncertain" ? "amber" : "sage"}>{u.settlement.replace(/_/g, " ")}</Badge>}
              </span>
              <span className="metric text-right text-sage">
                est {u.estimatedCredits} · <span className="text-ivory">{u.actualCredits ?? "—"}</span>
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-3 text-xs text-sage-dim">“est” is the reservation; the second figure is the provider-reported charge (— when not reported).</p>
      </section>
    </div>
  );
}
