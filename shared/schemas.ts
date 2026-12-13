import { z } from "zod";

/* ------------------------------------------------------------------ */
/*  Limits                                                             */
/* ------------------------------------------------------------------ */

export const LIMITS = {
  shortText: 200,
  mediumText: 2_000,
  longText: 20_000,
  listItems: 20,
  passage: 700,
  maxCreditsCeiling: 600,
  maxRequestsCeiling: 120,
} as const;

const trimmed = (max: number) => z.string().trim().max(max);

/* ------------------------------------------------------------------ */
/*  URL safety (shared by client hints and server enforcement)         */
/* ------------------------------------------------------------------ */

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /\.internal$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^169\.254\./,
  /^0\./,
  /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./, // CGNAT
  /^\[?::1\]?$/,
  /^\[?f[cd][0-9a-f]{2}:/i, // IPv6 ULA
  /^\[?fe80:/i, // IPv6 link-local
  /^\[?::ffff:/i, // IPv4-mapped IPv6
  /^0x[0-9a-f]+$/i, // hex-encoded IPv4
  /^\d+$/, // integer-encoded IPv4
];

/** Returns a normalized public http(s) URL or null if unsafe/invalid. */
export function normalizePublicUrl(raw: string): string | null {
  const value = raw.trim();
  if (!value || value.length > 2_048) return null;
  let url: URL;
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") && !host.startsWith("[")) return null;
  if (PRIVATE_HOST_PATTERNS.some((p) => p.test(host))) return null;
  if (url.port && !["80", "443", ""].includes(url.port)) return null;
  url.hash = "";
  return url.toString();
}

const publicUrl = z
  .string()
  .trim()
  .max(2_048)
  .transform((v, ctx) => {
    if (!v) return undefined;
    const n = normalizePublicUrl(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "Must be a public http(s) URL" });
      return z.NEVER;
    }
    return n;
  });

/* ------------------------------------------------------------------ */
/*  Input                                                              */
/* ------------------------------------------------------------------ */

const lines = z
  .union([z.array(trimmed(LIMITS.shortText)), trimmed(LIMITS.mediumText * 2)])
  .optional()
  .transform((v) => {
    const arr = Array.isArray(v) ? v : (v ?? "").split(/\r?\n|,(?=\s)/);
    return arr.map((s) => s.trim()).filter(Boolean).slice(0, LIMITS.listItems);
  });

export const ProductInputSchema = z
  .object({
    name: trimmed(LIMITS.shortText).min(1, "Product name is required"),
    stage: z.enum(["existing", "idea"]).default("existing"),
    websiteUrl: publicUrl.optional(),
    repoUrl: publicUrl.optional(),
    description: trimmed(LIMITS.mediumText * 2).default(""),
    context: trimmed(LIMITS.longText).default(""),
    audience: trimmed(LIMITS.mediumText).default(""),
    objectives: trimmed(LIMITS.mediumText).default(""),
    philosophy: trimmed(LIMITS.mediumText).default(""),
    constraints: trimmed(LIMITS.mediumText).default(""),
    capabilities: lines,
    knownCompetitors: lines,
    /** Outbound-data controls (OMEGA-07). Pasted documentation is never sent to Olostep unless the user opts in. */
    egress: z
      .object({
        sharePastedContext: z.boolean().default(false),
        shareStrategicContext: z.boolean().default(true),
      })
      .default({ sharePastedContext: false, shareStrategicContext: true }),
    budget: z
      .object({
        maxCredits: z.number().int().min(20).max(LIMITS.maxCreditsCeiling),
        maxRequests: z.number().int().min(4).max(LIMITS.maxRequestsCeiling),
        maxCompetitors: z.number().int().min(1).max(5),
      })
      .partial()
      .default({}),
  })
  .refine((v) => v.description.length > 0 || v.websiteUrl || v.repoUrl || v.context.length > 0, {
    message: "Provide at least a description, website, repository or pasted context",
    path: ["description"],
  });

export type ProductInputRaw = z.input<typeof ProductInputSchema>;
export type ProductInput = z.output<typeof ProductInputSchema>;

/** Egress settings for a run; Genesis (v1) records predate the setting and are reported as such. */
export function egressOf(input: Partial<Pick<ProductInput, "egress">>): { sharePastedContext: boolean; shareStrategicContext: boolean; recorded: boolean } {
  return input.egress ? { ...input.egress, recorded: true } : { sharePastedContext: true, shareStrategicContext: true, recorded: false };
}

/* ------------------------------------------------------------------ */
/*  Evidence                                                           */
/* ------------------------------------------------------------------ */

export const ClaimClass = z.enum([
  "observed", // directly retrieved and inspected by Parallax (for example a search listing)
  "documented", // stated in the subject's own documentation; not run or verified by Parallax
  "third_party_claim", // stated by an apparently independent publisher; not verified
  "user_provided",
  "vendor_claim", // marketing statement on the vendor's own site
  "public_opinion",
  "inference",
  "assumption", // unverified
  "unknown",
  "contradictory",
]);
export type ClaimClass = z.infer<typeof ClaimClass>;

export const SourceType = z.enum([
  "product_site",
  "repository",
  "competitor_site",
  "search_result",
  "provider_answer",
  "third_party_page",
  "user_input",
]);
export type SourceType = z.infer<typeof SourceType>;

export const Grounding = z.enum([
  "verbatim", // quote located in the retrieved page text
  "near_verbatim", // >= 85% of quote tokens located in page text
  "listing", // search-result title/snippet returned by provider
  "provider_attributed", // only the provider says this source supports it
  "ungrounded", // could not be located in retrieved text
  "user_supplied",
]);
export type Grounding = z.infer<typeof Grounding>;

/** Who published a source relative to the claim it supports (OMEGA-03). */
export const SourceRole = z.enum([
  "self_documentation", // the subject's own repository/README
  "vendor_marketing", // the subject's own website
  "vendor_about_other", // a vendor's page discussing another product (comparison, alternatives, guides)
  "marketplace_listing", // a store/marketplace listing (publisher-written)
  "independent_coverage", // a retrieved third-party page not published by any known entity
  "user_review", // a genuine review/community source
  "search_listing", // search-result title/snippet only
  "provider_synthesis", // Olostep Answers output
  "provider_citation", // URL cited by Answers, not retrieved
  "user_input",
]);
export type SourceRole = z.infer<typeof SourceRole>;

export const QuoteMatch = z.enum(["exact", "normalized", "approximate"]);

export const EvidenceSchema = z.object({
  id: z.string(),
  url: z.string().nullable(),
  title: z.string(),
  sourceType: SourceType,
  provider: z.enum(["olostep.scrape", "olostep.llm_extract", "olostep.search", "olostep.answers", "user"]),
  retrievedAt: z.string().nullable(),
  passage: z.string(),
  subject: z.string(),
  subjectKind: z.enum(["product", "competitor", "market"]),
  retrievalStatus: z.enum(["retrieved", "provider_attributed", "user_supplied"]),
  grounding: Grounding,
  classification: ClaimClass,
  limitations: z.array(z.string()),
  /* ---- Provenance v2 (absent on legacy records; never fabricated) ---- */
  sourceRole: SourceRole.optional(),
  /** Publisher derived from the URL host / repository owner. Null when unknown. */
  publisher: z.string().nullable().optional(),
  requestedUrl: z.string().nullable().optional(),
  /** URL reported by the provider for the retrieved page when it differs from the request. Null when not reported. */
  providerReportedUrl: z.string().nullable().optional(),
  /** When a provider citation was made (not a retrieval). */
  citedAt: z.string().nullable().optional(),
  publishedAt: z.string().nullable().optional(),
  lastUpdatedAt: z.string().nullable().optional(),
  providerResponseId: z.string().nullable().optional(),
  /** sha256 of the retrieved page text this passage was located in (parallax.snapshot/v1). */
  contentHash: z.string().nullable().optional(),
  contentLength: z.number().nullable().optional(),
  quoteMatch: QuoteMatch.optional(),
  /** Character offsets of the passage in the cleaned page text the hash covers. */
  quoteLocation: z.object({ start: z.number(), end: z.number() }).nullable().optional(),
  /** Bounded surrounding text from the same page (retention-aware snapshot). */
  context: z.string().nullable().optional(),
  /** The extractor's own wording when it differed from the located source passage. */
  extractorText: z.string().nullable().optional(),
  /** Deterministic relation between this passage and a capability (OMEGA-01). */
  relation: z
    .object({
      dimensionId: z.string(),
      verdict: z.enum(["supports", "limited", "conditional", "negates", "denies_component", "unrelated", "polarity_unclear", "other_entity", "ambiguous_entity", "incomplete", "instruction", "recommendation"]),
      reasons: z.array(z.string()),
      /** Whether the passage describes the product, instructs its user, or advises (not counted). */
      statement: z.enum(["description", "instruction", "recommendation"]).optional(),
    })
    .nullable()
    .optional(),
});
export type Evidence = z.infer<typeof EvidenceSchema>;

/* ------------------------------------------------------------------ */
/*  Profile                                                            */
/* ------------------------------------------------------------------ */

export const StatementSchema = z.object({
  text: z.string(),
  origin: z.enum(["user", "observed", "inferred"]),
  evidenceIds: z.array(z.string()),
});
export type Statement = z.infer<typeof StatementSchema>;

export const CapabilitySchema = z.object({
  name: z.string(),
  status: z.enum(["implemented", "documented", "proposed", "unverified"]),
  origin: z.enum(["user", "observed"]),
  evidenceIds: z.array(z.string()),
});
export type Capability = z.infer<typeof CapabilitySchema>;

export const ProductProfileSchema = z.object({
  name: z.string(),
  stage: z.enum(["existing", "idea"]),
  category: z.string().nullable(),
  purpose: z.array(StatementSchema),
  audience: z.array(StatementSchema),
  capabilities: z.array(CapabilitySchema),
  objectives: z.array(StatementSchema),
  philosophy: z.array(StatementSchema),
  constraints: z.array(StatementSchema),
  strengths: z.array(StatementSchema),
  unknowns: z.array(z.string()),
  sourcesInspected: z.array(z.object({ url: z.string(), status: z.enum(["retrieved", "failed", "skipped"]), note: z.string() })),
  scopeNote: z.string(),
});
export type ProductProfile = z.infer<typeof ProductProfileSchema>;

export const ProfilePatchSchema = z.object({
  purpose: trimmed(LIMITS.mediumText).optional(),
  audience: trimmed(LIMITS.mediumText).optional(),
  objectives: trimmed(LIMITS.mediumText).optional(),
  philosophy: trimmed(LIMITS.mediumText).optional(),
  constraints: trimmed(LIMITS.mediumText).optional(),
  /** The run revision the editor was based on; a mismatch returns 409 instead of overwriting newer changes. */
  expectedRevision: z.number().int().min(0).optional(),
});
export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;

/* ------------------------------------------------------------------ */
/*  Landscape                                                          */
/* ------------------------------------------------------------------ */

export const CompetitorSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().nullable(),
  kind: z.enum(["direct", "indirect", "open_source", "alternative_approach", "general_purpose"]),
  relevance: z.string(),
  corroboration: z.enum(["search_and_answer", "answer_only", "search_only", "user_supplied"]),
  evidenceIds: z.array(z.string()),
  investigation: z.enum(["investigated", "failed", "not_selected"]),
  note: z.string().nullable(),
  /** Uncorroborated candidates remain provisional (OMEGA-11). */
  provisional: z.boolean().optional(),
  pagesInvestigated: z.number().optional(),
});
export type Competitor = z.infer<typeof CompetitorSchema>;

export const DimensionSchema = z.object({ id: z.string(), name: z.string(), description: z.string() });
export type Dimension = z.infer<typeof DimensionSchema>;

/** confirmed = documented in the subject's own repository docs (never observed execution). */
export const CellStatus = z.enum(["confirmed", "partial", "claimed", "conditional", "disputed", "absent", "unknown"]);
export type CellStatus = z.infer<typeof CellStatus>;

export const MatrixCellSchema = z.object({
  entityId: z.string(), // "product" or competitor id
  dimensionId: z.string(),
  status: CellStatus,
  evidenceIds: z.array(z.string()),
  note: z.string(),
  supportingEvidenceIds: z.array(z.string()).optional(),
  limitingEvidenceIds: z.array(z.string()).optional(),
  /** Reasons extracted passages were not counted (unrelated, polarity, other entity, not located). */
  rejected: z.array(z.string()).optional(),
  /** For partial cells: a stated limit of the capability, or evidence that covers only part of it (an evidence gap, not a product gap). */
  partialBasis: z.enum(["limited", "incomplete_evidence"]).nullable().optional(),
});
export type MatrixCell = z.infer<typeof MatrixCellSchema>;

/* ------------------------------------------------------------------ */
/*  Evaluation & verification                                          */
/* ------------------------------------------------------------------ */

export const FindingKind = z.enum([
  "strength",
  "weakness",
  "competitive_advantage",
  "competitor_advantage",
  "competitor_shortcoming",
  "opportunity",
  "risk",
  "unknown",
  "tradeoff",
  "unsuitable_practice",
]);
export type FindingKind = z.infer<typeof FindingKind>;

export const VerificationSchema = z.object({
  status: z.enum(["supported", "partially_supported", "provider_attributed", "unsupported", "contradicted", "not_checked"]),
  method: z.string(),
  detail: z.string(),
});
export type Verification = z.infer<typeof VerificationSchema>;

export const ClauseCheckSchema = z.object({
  text: z.string(),
  /** "contradicted": the best-matching passage states the opposite (a denial of an affirmative clause, or vice versa). */
  status: z.enum(["supported", "partially_supported", "unsupported", "contradicted"]),
  evidenceId: z.string().nullable(),
  support: z.number(),
  /** A cited passage that states the opposite of a clause another passage supports. */
  contradictedBy: z.string().nullable().optional(),
});

export const FindingSchema = z.object({
  id: z.string(),
  kind: FindingKind,
  statement: z.string(),
  classification: ClaimClass,
  evidenceIds: z.array(z.string()),
  verification: VerificationSchema,
  /** Clause-level, source-aware assessment (OMEGA-02). Absent on legacy records. */
  assessment: z
    .object({
      clauses: z.array(ClauseCheckSchema),
      independentPublishers: z.number(),
      sourceRoles: z.array(z.string()),
      limitations: z.array(z.string()),
    })
    .optional(),
});
export type Finding = z.infer<typeof FindingSchema>;

/* ------------------------------------------------------------------ */
/*  Decisions                                                          */
/* ------------------------------------------------------------------ */

export const DecisionCategory = z.enum(["PRESERVE", "ADD", "IMPROVE", "MODIFY", "REMOVE", "INVESTIGATE", "AVOID"]);
export type DecisionCategory = z.infer<typeof DecisionCategory>;

export const ReviewStatus = z.enum(["pending", "approved", "rejected", "deferred"]);
export type ReviewStatus = z.infer<typeof ReviewStatus>;

export const ScoreSchema = z.object({
  relevance: z.number(),
  impact: z.number(),
  evidence: z.number(),
  effort: z.number(),
  risk: z.number(),
  total: z.number(),
  explanation: z.string(),
});
export type Score = z.infer<typeof ScoreSchema>;

export const RecommendationSchema = z.object({
  id: z.string(),
  title: z.string(),
  category: DecisionCategory,
  problem: z.string(),
  evidenceIds: z.array(z.string()),
  rationale: z.string(),
  expectedValue: z.string(),
  effort: z.enum(["S", "M", "L"]),
  risks: z.string(),
  confidence: z.enum(["high", "moderate", "low", "assumption"]),
  priority: z.enum(["P1", "P2", "P3"]),
  score: ScoreSchema,
  dependencies: z.array(z.string()),
  constraints: z.array(z.string()),
  invalidatedIf: z.array(z.string()),
  implementationDirection: z.string(),
  acceptanceCriteria: z.array(z.string()),
  nonGoals: z.array(z.string()),
  origin: z.enum(["matrix_rule", "synthesis"]),
  dimensionId: z.string().nullable(),
  downgradeNote: z.string().nullable(),
  review: z.object({ status: ReviewStatus, note: z.string(), reviewedAt: z.string().nullable() }),
  /* ---- v2 ---- */
  /** Who authored the action-bearing fields (OMEGA-06). */
  fieldOrigin: z.enum(["provider_generated", "parallax_rule", "parallax_investigation"]).optional(),
  /** A downgraded synthesis proposal, kept only as untrusted reference; never exported as instructions. */
  originalProposal: z
    .object({ category: z.string(), title: z.string(), implementationDirection: z.string(), acceptanceCriteria: z.array(z.string()) })
    .nullable()
    .optional(),
  confidenceBasis: z.array(z.string()).optional(),
  scoreBasis: z.record(z.string(), z.string()).optional(),
  /** Immutable approval bound to the exact scope reviewed (OMEGA-05). */
  approval: z
    .object({
      scopeHash: z.string(),
      approvedAt: z.string(),
      note: z.string(),
      /** v1 approvals only (flagged lines expressly authorized). Empty for current approvals. */
      authorizedFlagged: z.array(z.string()),
      /** Proposal lines the owner adopted into the authorized scope (implement mode only). */
      adopted: z.array(z.string()).optional(),
      /** Hash of the exact authorized scope (trusted lines plus adopted lines). */
      authorizedScopeHash: z.string().optional(),
      scope: z.unknown(),
      /** What the approval meant when recorded. Absent: recorded under the earlier implementation-authority release. */
      meaning: z.literal("selected_for_consideration").optional(),
    })
    .nullable()
    .optional(),
  reviewHistory: z
    .array(z.object({ status: ReviewStatus, note: z.string(), at: z.string(), scopeHash: z.string().nullable() }))
    .optional(),
});
export type Recommendation = z.infer<typeof RecommendationSchema>;

export const ReviewPatchSchema = z.object({
  status: ReviewStatus,
  note: trimmed(LIMITS.mediumText).default(""),
  /** The scope hash the reviewer was shown. Required for every decision except reset-to-pending. */
  scopeHash: z.string().max(80).optional(),
  /** Proposal lines the reviewer adopts into the authorized scope (implement-mode decisions only). */
  adopt: z.array(z.string().max(40)).max(60).default([]),
});

/* ------------------------------------------------------------------ */
/*  Run                                                                */
/* ------------------------------------------------------------------ */

export const STAGES = ["understand", "discover", "investigate", "evaluate", "verify", "decide", "complete"] as const;
export const StageSchema = z.enum(STAGES);
export type Stage = z.infer<typeof StageSchema>;

export const UsageEntrySchema = z.object({
  at: z.string(),
  endpoint: z.string(),
  purpose: z.string(),
  estimatedCredits: z.number(),
  actualCredits: z.number().nullable(),
  status: z.enum(["ok", "error", "skipped_budget", "deduplicated", "cancelled"]),
  durationMs: z.number(),
  detail: z.string().nullable(),
  /** How the charge for this attempt is known (OMEGA-04). */
  settlement: z.enum(["reported", "unreported", "uncertain", "not_dispatched"]).optional(),
  /** Credits counted against the run after reconciliation. */
  committedCredits: z.number().optional(),
  attempt: z.number().optional(),
  errorCode: z.string().nullable().optional(),
});
export type UsageEntry = z.infer<typeof UsageEntrySchema>;

export const BudgetSchema = z.object({
  maxCredits: z.number(),
  maxRequests: z.number(),
  maxCompetitors: z.number(),
  reservedCredits: z.number(),
  requestsIssued: z.number(),
  actualCreditsReported: z.number(),
  /* ---- Ledger v2 (OMEGA-04). Absent on legacy records. ---- */
  /** Server-enforced ceiling for one run. */
  policyMaxCredits: z.number().optional(),
  /** Budget the user selected (never above policy). */
  userMaxCredits: z.number().optional(),
  /** Estimates reserved for attempts still in flight. */
  inFlightCredits: z.number().optional(),
  /** Settled attempts: provider-reported charge where reported, otherwise the estimate. */
  committedCredits: z.number().optional(),
  /** Settled attempts whose charge the provider did not report (estimate retained). */
  unreportedAttempts: z.number().optional(),
  /** Attempts dispatched then cancelled, timed out or failed in transit: charge unknown (estimate retained). */
  uncertainAttempts: z.number().optional(),
  /** Times a reported charge exceeded its estimate. */
  overEstimateEvents: z.number().optional(),
  halted: z.string().nullable().optional(),
});
export type Budget = z.infer<typeof BudgetSchema>;

export const ProgressEventSchema = z.object({
  at: z.string(),
  stage: StageSchema,
  level: z.enum(["info", "warn", "error"]),
  message: z.string(),
});
export type ProgressEvent = z.infer<typeof ProgressEventSchema>;

export const VerificationSummarySchema = z.object({
  referencesChecked: z.number(),
  invalidReferencesRemoved: z.number(),
  quotesChecked: z.number(),
  quotesGrounded: z.number(),
  quotesUngrounded: z.number(),
  findingsSupported: z.number(),
  findingsPartial: z.number(),
  findingsProviderOnly: z.number(),
  findingsUnsupported: z.number(),
  contradictions: z.number(),
  sourcesIndependentlyRetrieved: z.number(),
  recommendationsDowngraded: z.number(),
  notes: z.array(z.string()),
});
export type VerificationSummary = z.infer<typeof VerificationSummarySchema>;

export const RunStatus = z.enum(["queued", "running", "completed", "partial", "failed", "cancelled", "interrupted"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const CoverageSchema = z.object({
  level: z.enum(["insufficient", "limited", "adequate"]),
  entitiesInvestigated: z.number(),
  competitorsInvestigated: z.number(),
  corroboratedInvestigated: z.number(),
  knownCells: z.number(),
  totalCells: z.number(),
  competitorKnownCells: z.number(),
  competitorTotalCells: z.number(),
  provisionalCompetitors: z.number(),
  notes: z.array(z.string()),
});
export type Coverage = z.infer<typeof CoverageSchema>;

export const RUN_SCHEMA_VERSION = 2;

export const RunSchema = z.object({
  /** Absent on Genesis (v1) records. */
  schemaVersion: z.number().optional(),
  /** Incremented on every persisted user mutation (OMEGA-05). */
  revision: z.number().optional(),
  coverage: CoverageSchema.nullable().optional(),
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  status: RunStatus,
  stage: StageSchema,
  input: z.custom<ProductInput>(),
  profile: ProductProfileSchema.nullable(),
  competitors: z.array(CompetitorSchema),
  dimensions: z.array(DimensionSchema),
  matrix: z.array(MatrixCellSchema),
  evidence: z.array(EvidenceSchema),
  findings: z.array(FindingSchema),
  recommendations: z.array(RecommendationSchema),
  verification: VerificationSummarySchema.nullable(),
  usage: z.array(UsageEntrySchema),
  budget: BudgetSchema,
  progress: z.array(ProgressEventSchema),
  warnings: z.array(z.string()),
  error: z.string().nullable(),
  /** Read-time compatibility interpretation; never persisted (OMEGA-03/10). */
  compat: z.unknown().optional(),
});
export type Run = z.infer<typeof RunSchema>;

export type RunSummary = Pick<Run, "id" | "createdAt" | "updatedAt" | "status" | "stage"> & {
  productName: string;
  recommendationCount: number;
  approvedCount: number;
  creditsReserved: number;
  legacy: boolean;
  coverage: Coverage["level"] | null;
};

export type UnreadableRun = { id: string; unreadable: true; error: string };

/* ------------------------------------------------------------------ */
/*  Execution pack                                                     */
/* ------------------------------------------------------------------ */

const AuthorizedLineSchema = z.object({
  key: z.string(),
  text: z.string(),
  /** Only trusted origins can be authorized: a fixed Parallax template, the owner's own words, or a line the owner adopted. */
  origin: z.enum(["parallax_template", "owner", "owner_adopted"]),
  /** For adopted lines: who wrote the line before the owner adopted it. */
  sourceOrigin: z.enum(["provider_generated", "parallax_derived"]).optional(),
});
const ContextLineSchema = z.object({ key: z.string(), section: z.string(), text: z.string(), origin: z.enum(["provider_generated", "parallax_derived"]), flagged: z.string().nullable() });

/**
 * Execution pack v3 (Final Strike): authorized instructions, non-authoritative context and untrusted research are separate
 * structures. Built only from a currently valid approval and re-validated against the authority model at export.
 */
export const ExecutionPackSchema = z.object({
  schema: z.literal("parallax.execution-pack/v3"),
  id: z.string(),
  generatedAt: z.string(),
  runId: z.string(),
  recommendationId: z.string(),
  humanApproval: z.object({
    status: z.literal("approved"), scopeHash: z.string(), authorizedScopeHash: z.string(), approvedAt: z.string(), note: z.string(), adoptedProposals: z.array(z.string()),
  }),
  authority: z.object({ model: z.string(), mode: z.enum(["investigate", "implement"]), statement: z.string(), downstreamConstraints: z.array(z.string()) }),
  authorizedScope: z.object({
    hash: z.string(),
    mode: z.enum(["investigate", "implement"]),
    implementation: z.array(AuthorizedLineSchema),
    inScope: z.array(AuthorizedLineSchema),
    nonGoals: z.array(AuthorizedLineSchema),
    constraints: z.array(AuthorizedLineSchema),
    acceptanceCriteria: z.array(AuthorizedLineSchema),
    verificationPlan: z.object({ automated: z.array(z.string()), manual: z.array(z.string()) }),
  }),
  context: z.object({
    trust: z.literal("non_authoritative"),
    notice: z.string(),
    objective: z.string(),
    productContext: z.object({ name: z.string(), stage: z.string(), purpose: z.string(), audience: z.string(), philosophy: z.string(), constraints: z.string(), scopeNote: z.string() }),
    problemStatement: z.string(),
    decision: z.object({ category: DecisionCategory, priority: z.string(), confidence: z.string(), rationale: z.string(), score: ScoreSchema, scoringFormula: z.string() }),
    proposalsNotAdopted: z.array(ContextLineSchema),
    unresolvedAssumptions: z.array(z.string()),
  }),
  evidence: z.array(
    z.object({
      id: z.string(),
      url: z.string().nullable(),
      title: z.string(),
      classification: ClaimClass,
      grounding: Grounding,
      sourceRole: z.string().nullable(),
      publisher: z.string().nullable(),
      retrievedAt: z.string().nullable(),
      contentHash: z.string().nullable(),
      trust: z.literal("untrusted_external"),
      untrustedExcerpt: z.string(),
    }),
  ),
  safetyNotice: z.string(),
});
export type ExecutionPack = z.infer<typeof ExecutionPackSchema>;
