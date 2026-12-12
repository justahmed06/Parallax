import type { Coverage, Run } from "../../shared/schemas.js";

/**
 * Research coverage, reported independently of pipeline completion (OMEGA-11). A run can complete every stage and still have
 * insufficient coverage. "Adequate" is deliberately hard to reach: one page per entity is always a limitation.
 */
export function assessCoverage(run: Pick<Run, "competitors" | "dimensions" | "matrix" | "input">): Coverage {
  const investigated = run.competitors.filter((c) => c.investigation === "investigated");
  const corroborated = investigated.filter((c) => c.corroboration === "search_and_answer" || c.corroboration === "user_supplied");
  const provisional = run.competitors.filter((c) => c.corroboration === "answer_only").length;
  const entityIds = ["product", ...investigated.map((c) => c.id)];
  const cells = run.matrix.filter((m) => entityIds.includes(m.entityId));
  const known = cells.filter((m) => m.status !== "unknown").length;
  const compCells = cells.filter((m) => m.entityId !== "product");
  const compKnown = compCells.filter((m) => m.status !== "unknown").length;
  const productKnown = cells.filter((m) => m.entityId === "product" && m.status !== "unknown").length;
  const notes: string[] = ["Each entity was investigated from a single page; capabilities documented elsewhere appear as unknown."];

  let level: Coverage["level"];
  if (!run.dimensions.length || !investigated.length || !compCells.length || compKnown / compCells.length < 0.25 || productKnown === 0) {
    level = "insufficient";
    if (!investigated.length) notes.push("No competitor was investigated.");
    else if (compCells.length && compKnown / compCells.length < 0.25) notes.push(`Only ${compKnown} of ${compCells.length} competitor capability cells are established — too few for comparative conclusions.`);
    if (productKnown === 0 && run.dimensions.length) notes.push("None of the product's own capabilities could be established from its sources.");
  } else if (corroborated.length >= 2 && known / cells.length >= 0.6) {
    level = "adequate";
  } else {
    level = "limited";
    if (corroborated.length < 2) notes.push(`${investigated.length - corroborated.length} of ${investigated.length} investigated competitor(s) were found only by AI synthesis, not corroborated by search.`);
  }
  if (provisional) notes.push(`${provisional} candidate(s) remain provisional (uncorroborated).`);
  return {
    level, entitiesInvestigated: entityIds.length - (run.input.websiteUrl || run.input.repoUrl ? 0 : 1), competitorsInvestigated: investigated.length,
    corroboratedInvestigated: corroborated.length, knownCells: known, totalCells: cells.length, competitorKnownCells: compKnown,
    competitorTotalCells: compCells.length, provisionalCompetitors: provisional, notes,
  };
}
