import { useContext } from "react";
import type { Run } from "../../shared/schemas";
import { Badge, CELL_META, EmptyState, EvidenceContext, EvidenceRefs, SafeLink, SectionHeading } from "../components/ui";


const KIND_LABEL = { direct: "Direct", indirect: "Indirect", open_source: "Open source", alternative_approach: "Alternative approach", general_purpose: "General-purpose tool" } as const;
const CORROB = {
  search_and_answer: { label: "Corroborated by search", tone: "emerald" },
  answer_only: { label: "Synthesis only", tone: "amber" },
  search_only: { label: "Search only", tone: "sage" },
  user_supplied: { label: "Named by you", tone: "ivory" },
} as const;

export function Landscape({ run }: { run: Run }) {
  const open = useContext(EvidenceContext);
  const columns = [{ id: "product", name: run.input.name, self: true }, ...run.competitors.filter((c) => c.investigation !== "not_selected").map((c) => ({ id: c.id, name: c.name, self: false }))];

  return (
    <div className="min-w-0 space-y-14">
      <section>
        <SectionHeading eyebrow="Competitive landscape" title="The ecosystem" as="h1">
          Parallax found these entities itself, using Olostep Answers for landscape synthesis and Olostep Search for independent corroboration. A
          bounded number were selected for structured investigation, one page each. General-purpose tools are listed for context but not investigated.
        </SectionHeading>
        {run.competitors.length === 0 ? (
          <EmptyState title="No competitors identified">Discovery returned no competitors with supporting sources. See the research gaps on the Overview.</EmptyState>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {run.competitors.map((c) => (
              <li key={c.id} className="panel flex min-w-0 flex-col p-5">
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
                  <div className="min-w-0">
                    <p className="font-mono text-[0.66rem] text-gold-bright">{c.id} · {KIND_LABEL[c.kind]}</p>
                    <h3 className="ui-heading mt-1 text-xl text-ivory [overflow-wrap:anywhere]">{c.name}</h3>
                  </div>
                  <Badge tone={c.investigation === "investigated" ? "emerald" : c.investigation === "failed" ? "crimson" : "sage"}>
                    {c.investigation === "investigated" ? "Investigated" : c.investigation === "failed" ? "Retrieval failed" : "Not selected"}
                  </Badge>
                </div>
                <SafeLink url={c.url} className="mt-1 font-mono text-xs text-sage">{c.url ?? "No URL"}</SafeLink>
                <p className="mt-3 text-sm leading-relaxed text-sage">{c.relevance}</p>
                {c.note && <p className="mt-2 text-xs italic leading-relaxed text-sage-dim">{c.note}</p>}
                <div className="mt-auto flex flex-wrap items-center gap-2 pt-4">
                  <Badge tone={CORROB[c.corroboration].tone}>{CORROB[c.corroboration].label}</Badge>
                  {c.provisional && <Badge tone="amber" title="Found only by AI synthesis; not corroborated by an independent source">Provisional</Badge>}
                  {c.pagesInvestigated !== undefined && <Badge tone="sage">{c.pagesInvestigated} page{c.pagesInvestigated === 1 ? "" : "s"} read</Badge>}
                  <EvidenceRefs ids={c.evidenceIds.slice(0, 6)} />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <SectionHeading eyebrow="Comparative intelligence" title="Capability matrix">
          A cell is marked only when a passage was located in the retrieved page and judged relevant to that capability, with its polarity and any
          limits or conditions checked. "Unknown" means no qualifying evidence was found; it does not mean the capability is absent. Select a cell to
          read its evidence.
        </SectionHeading>
        <div className="mb-4 flex flex-wrap gap-x-5 gap-y-2" aria-label="Legend">
          {Object.entries(CELL_META).map(([k, m]) => (
            <span key={k} className="flex items-center gap-1.5 text-xs text-sage" title={m.hint}>
              <Badge tone={m.tone}>{m.glyph} {m.label}</Badge>
              <span className="hidden text-sage-dim lg:inline">{m.hint}</span>
            </span>
          ))}
        </div>
        {run.dimensions.length === 0 ? (
          <EmptyState title="No comparison dimensions">Capability dimensions could not be established for this run.</EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-xl border hairline bg-surface">
            <table className="w-full min-w-[640px] border-collapse text-sm">
              <caption className="sr-only">Capability matrix comparing {columns.map((c) => c.name).join(", ")}</caption>
              <thead>
                <tr className="border-b hairline">
                  <th scope="col" className="sticky left-0 z-10 bg-surface px-4 py-3 text-left font-normal text-sage">Capability</th>
                  {columns.map((c) => (
                    <th key={c.id} scope="col" className={`px-3 py-3 text-left font-normal ${c.self ? "bg-emerald/[0.05] text-ivory" : "text-sage"}`}>
                      <span className="ui-heading text-sm text-ivory">{c.name}</span>
                      {c.self && <span className="block font-mono text-[0.6rem] uppercase tracking-wider text-emerald">Your product</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {run.dimensions.map((d) => (
                  <tr key={d.id} className="border-b hairline last:border-0">
                    <th scope="row" className="sticky left-0 z-10 min-w-[9rem] max-w-64 bg-surface px-3 py-3 text-left align-top font-normal sm:px-4">
                      <span className="text-ivory">{d.name}</span>
                      <span className="mt-0.5 hidden text-xs leading-snug text-sage-dim sm:block">{d.description}</span>
                    </th>
                    {columns.map((c) => {
                      const cell = run.matrix.find((m) => m.entityId === c.id && m.dimensionId === d.id);
                      const meta = CELL_META[cell?.status ?? "unknown"];
                      const first = cell?.evidenceIds[0];
                      return (
                        <td key={c.id} className={`px-3 py-3 align-top ${c.self ? "bg-emerald/[0.03]" : ""}`}>
                          {cell?.status === "disputed" && <span className="sr-only">Disputed: supporting {cell.supportingEvidenceIds?.join(", ")}, limiting {cell.limitingEvidenceIds?.join(", ")}</span>}
                          {first ? (
                            <button type="button" onClick={() => open(first)} className="text-left" title={cell?.note} aria-label={`${c.name}, ${d.name}: ${meta.label}. Open evidence ${first}`}>
                              <Badge tone={meta.tone}>{meta.glyph} {meta.label}</Badge>
                              <span className="mt-1 block font-mono text-[0.62rem] text-gold">{cell?.evidenceIds.join(" ")}</span>
                            </button>
                          ) : (
                            <span title={cell?.note ?? meta.hint}>
                              <Badge tone={meta.tone}>{meta.glyph} {meta.label}</Badge>
                              {cell?.note && cell.status === "unknown" && /downgraded|User states/.test(cell.note) && (
                                <span className="mt-1 block max-w-44 text-[0.66rem] leading-snug text-sage-dim">{cell.note}</span>
                              )}
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
