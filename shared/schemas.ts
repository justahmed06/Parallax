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

/* ------------------------------------------------------------------ */
/*  Evidence                                                           */
/* ------------------------------------------------------------------ */

export const ClaimClass = z.enum([
  "observed", // directly retrieved and inspected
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
  status: z.enum(["implemented", "proposed", "unverified"]),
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
});
export type ProfilePatch = z.infer<typeof ProfilePatchSchema>;

/* ------------------------------------------------------------------ */
/*  Landscape                                                          */
/* ------------------------------------------------------------------ */

export const CompetitorSchema = z.object({
  id: z.string(),
  name: z.string(),
  url: z.string().nullable(),
  kind: z.enum(["direct", "indirect", "open_source", "alternative_approach"]),
  relevance: z.string(),
  corroboration: z.enum(["search_and_answer", "answer_only", "search_only", "user_supplied"]),
  evidenceIds: z.array(z.string()),
  investigation: z.enum(["investigated", "failed", "not_selected"]),
  note: z.string().nullable(),
});
export type Competitor = z.infer<typeof CompetitorSchema>;

export const DimensionSchema = z.object({ id: z.string(), name: z.string(), description: z.string() });
export type Dimension = z.infer<typeof DimensionSchema>;

export const CellStatus = z.enum(["confirmed", "partial", "claimed", "absent", "unknown"]);
export type CellStatus = z.infer<typeof CellStatus>;

export const MatrixCellSchema = z.object({
  entityId: z.string(), // "product" or competitor id
  dimensionId: z.string(),
  status: CellStatus,
  evidenceIds: z.array(z.string()),
  note: z.string(),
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

export const FindingSchema = z.object({
  id: z.string(),
  kind: FindingKind,
  statement: z.string(),
  classification: ClaimClass,
  evidenceIds: z.array(z.string()),
  verification: VerificationSchema,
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
});
export type Recommendation = z.infer<typeof RecommendationSchema>;

export const ReviewPatchSchema = z.object({
  status: ReviewStatus,
  note: trimmed(LIMITS.mediumText).default(""),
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
});
export type UsageEntry = z.infer<typeof UsageEntrySchema>;

export const BudgetSchema = z.object({
  maxCredits: z.number(),
  maxRequests: z.number(),
  maxCompetitors: z.number(),
  reservedCredits: z.number(),
  requestsIssued: z.number(),
  actualCreditsReported: z.number(),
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

export const RunStatus = z.enum(["queued", "running", "completed", "partial", "failed", "cancelled"]);
export type RunStatus = z.infer<typeof RunStatus>;

export const RunSchema = z.object({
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
});
export type Run = z.infer<typeof RunSchema>;

export type RunSummary = Pick<Run, "id" | "createdAt" | "updatedAt" | "status" | "stage"> & {
  productName: string;
  recommendationCount: number;
  approvedCount: number;
  creditsReserved: number;
};

/* ------------------------------------------------------------------ */
/*  Execution pack                                                     */
/* ------------------------------------------------------------------ */

export const ExecutionPackSchema = z.object({
  schema: z.literal("parallax.execution-pack/v1"),
  id: z.string(),
  generatedAt: z.string(),
  runId: z.string(),
  recommendationId: z.string(),
  objective: z.string(),
  productContext: z.object({
    name: z.string(),
    stage: z.string(),
    purpose: z.string(),
    audience: z.string(),
    philosophy: z.string(),
    scopeNote: z.string(),
  }),
  problemStatement: z.string(),
  decision: z.object({ category: DecisionCategory, priority: z.string(), confidence: z.string(), rationale: z.string(), score: ScoreSchema }),
  evidence: z.array(
    z.object({
      id: z.string(),
      url: z.string().nullable(),
      title: z.string(),
      classification: ClaimClass,
      grounding: Grounding,
      retrievedAt: z.string().nullable(),
      untrustedExcerpt: z.string(),
    }),
  ),
  implementationDirection: z.string(),
  inScope: z.array(z.string()),
  nonGoals: z.array(z.string()),
  constraints: z.array(z.string()),
  risks: z.array(z.string()),
  dependencies: z.array(z.string()),
  acceptanceCriteria: z.array(z.string()),
  verificationPlan: z.object({ automated: z.array(z.string()), manual: z.array(z.string()) }),
  reevaluationCriteria: z.array(z.string()),
  unresolvedAssumptions: z.array(z.string()),
  humanApproval: z.object({ status: ReviewStatus, note: z.string(), reviewedAt: z.string().nullable() }),
  safetyNotice: z.string(),
});
export type ExecutionPack = z.infer<typeof ExecutionPackSchema>;
