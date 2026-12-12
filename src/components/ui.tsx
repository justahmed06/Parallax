import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode, type Ref } from "react";
import type { CellStatus, ClaimClass, DecisionCategory, Grounding, SourceRole, Verification } from "../../shared/schemas";
import { Icon, type IconName } from "./icons";

export { Icon, type IconName };

/* ------------------------------------------------------------------ */
/*  Mark — the original intersecting-circle logo                       */
/* ------------------------------------------------------------------ */

export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="12.5" cy="16" r="8" fill="none" stroke="var(--color-gold)" strokeWidth="1.4" />
      <circle cx="19.5" cy="16" r="8" fill="none" stroke="var(--color-emerald)" strokeWidth="1.4" />
      <path d="M16 9.4 A8 8 0 0 1 16 22.6 A8 8 0 0 1 16 9.4 Z" fill="rgb(54 184 122 / 0.14)" />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/*  Buttons                                                            */
/* ------------------------------------------------------------------ */

type Variant = "primary" | "ghost" | "quiet" | "danger";
const variants: Record<Variant, string> = {
  primary: "bg-emerald text-ink hover:bg-emerald-strong font-medium shadow-[0_0_0_1px_rgb(54_184_122/0.4),0_10px_28px_-14px_rgb(54_184_122/0.7)]",
  ghost: "border border-line-strong text-ivory hover:border-gold hover:text-gold-bright bg-transparent",
  quiet: "text-sage hover:text-ivory bg-transparent",
  danger: "border border-crimson/60 text-crimson-text hover:bg-crimson/10 bg-transparent",
};

export function Button({ variant = "ghost", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...props}
      className={`inline-flex min-h-10 items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm transition-colors duration-200 disabled:cursor-not-allowed disabled:opacity-45 ${variants[variant]} ${className}`}
    />
  );
}

/** Icon-only button. `label` is required and becomes the accessible name and tooltip. */
export function IconButton({ icon, label, className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button type="button" aria-label={label} title={label} {...props}
      className={`inline-flex h-10 w-10 items-center justify-center rounded-xl text-sage transition-colors hover:bg-ivory/[0.05] hover:text-ivory disabled:opacity-45 ${className}`}>
      <Icon name={icon} />
    </button>
  );
}

export function LinkButton({ href, children, className = "", icon = "download" }: { href: string; children: ReactNode; className?: string; icon?: IconName }) {
  return (
    <a href={href} download className={`inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-line-strong px-3 py-1.5 text-xs text-ivory transition-colors hover:border-gold hover:text-gold-bright ${className}`}>
      <Icon name={icon} size={16} />
      {children}
    </a>
  );
}

/* ------------------------------------------------------------------ */
/*  Badges                                                             */
/* ------------------------------------------------------------------ */

export type Tone = "emerald" | "gold" | "crimson" | "sage" | "amber" | "ivory";
const tones: Record<Tone, string> = {
  emerald: "text-emerald border-emerald/35 bg-emerald/[0.08]",
  gold: "text-gold-bright border-gold/40 bg-gold/[0.08]",
  crimson: "text-crimson-text border-crimson/45 bg-crimson/[0.09]",
  sage: "text-sage border-line-strong bg-transparent",
  amber: "text-amber border-amber/40 bg-amber/[0.08]",
  ivory: "text-ivory border-ivory/25 bg-ivory/[0.05]",
};

export function Badge({ tone = "sage", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[0.66rem] uppercase tracking-[0.06em] ${tones[tone]}`}>
      <span className="truncate">{children}</span>
    </span>
  );
}

export const CLASS_META: Record<ClaimClass, { label: string; tone: Tone; hint: string }> = {
  observed: { label: "Observed", tone: "emerald", hint: "Directly observed by Parallax (for example a search listing); not a verified capability" },
  documented: { label: "Documented", tone: "emerald", hint: "Stated in the product's own documentation; Parallax did not run or verify it" },
  third_party_claim: { label: "Third-party claim", tone: "gold", hint: "Stated by an apparently independent publisher; not verified" },
  user_provided: { label: "User-provided", tone: "ivory", hint: "Stated by you; not independently verified" },
  vendor_claim: { label: "Vendor claim", tone: "gold", hint: "Statement on the vendor's own site" },
  public_opinion: { label: "Public opinion", tone: "gold", hint: "User or reviewer opinion from a public source" },
  inference: { label: "Inference", tone: "sage", hint: "Reasoned conclusion drawn from evidence" },
  assumption: { label: "Unverified", tone: "amber", hint: "Unverified assumption — no adequate evidence" },
  unknown: { label: "Unknown", tone: "sage", hint: "Not established" },
  contradictory: { label: "Contradicted", tone: "crimson", hint: "Conflicts with grounded evidence" },
};

export const GROUNDING_META: Record<Grounding, { label: string; tone: Tone; hint: string }> = {
  verbatim: { label: "Quote located", tone: "emerald", hint: "Passage located in retrieved page text" },
  near_verbatim: { label: "Quote ≈ located", tone: "emerald", hint: "A closely matching passage was located; the page's own wording is shown" },
  listing: { label: "Search listing", tone: "sage", hint: "Title/snippet returned by search; full page not inspected" },
  provider_attributed: { label: "Provider-attributed", tone: "amber", hint: "Only the provider claims this source supports it; not inspected" },
  ungrounded: { label: "Ungrounded", tone: "crimson", hint: "Could not be located in any retrieved text" },
  user_supplied: { label: "User-supplied", tone: "ivory", hint: "Supplied by you" },
};

export const ROLE_META: Record<SourceRole, { label: string; hint: string }> = {
  self_documentation: { label: "Own documentation", hint: "Published by the subject itself (repository or docs)" },
  vendor_marketing: { label: "Vendor marketing", hint: "The subject's own marketing page" },
  vendor_about_other: { label: "Vendor on a rival", hint: "A company's page describing a competitor: not evidence about the competitor" },
  marketplace_listing: { label: "Marketplace listing", hint: "Listing on a third-party marketplace, usually written by the vendor" },
  independent_coverage: { label: "Independent coverage", hint: "Third-party article or documentation" },
  user_review: { label: "User review", hint: "Review site or forum" },
  search_listing: { label: "Search listing", hint: "Search result title and snippet only" },
  provider_synthesis: { label: "Provider synthesis", hint: "Olostep Answers (AI) output — not a retrieved source" },
  provider_citation: { label: "Provider citation", hint: "A URL the provider cited; Parallax did not retrieve it" },
  user_input: { label: "Your input", hint: "Text you supplied" },
};

export const CELL_META: Record<CellStatus, { label: string; glyph: string; tone: Tone; hint: string }> = {
  confirmed: { label: "Documented", glyph: "●", tone: "emerald", hint: "Stated in the subject's own repository documentation (quote located). Documentation, not observed execution." },
  claimed: { label: "Claimed", glyph: "◐", tone: "gold", hint: "Stated on the vendor's own page (quote located)" },
  partial: { label: "Partial", glyph: "◑", tone: "amber", hint: "The page states a limit (quantity, scope) on support" },
  conditional: { label: "Conditional", glyph: "◒", tone: "amber", hint: "Available only on a plan, edition or release" },
  disputed: { label: "Disputed", glyph: "◇", tone: "crimson", hint: "Retrieved passages both support and deny it" },
  absent: { label: "Absent", glyph: "○", tone: "crimson", hint: "A relevant passage explicitly states it is not supported" },
  unknown: { label: "Unknown", glyph: "·", tone: "sage", hint: "No qualifying evidence found — not proof of absence" },
};

export const CATEGORY_META: Record<DecisionCategory, { tone: Tone; hint: string }> = {
  PRESERVE: { tone: "emerald", hint: "Protect an existing strength" },
  ADD: { tone: "gold", hint: "Introduce a new capability" },
  IMPROVE: { tone: "gold", hint: "Strengthen an existing capability" },
  MODIFY: { tone: "amber", hint: "Change an existing approach" },
  REMOVE: { tone: "crimson", hint: "Retire something" },
  INVESTIGATE: { tone: "sage", hint: "Resolve an unknown before deciding" },
  AVOID: { tone: "crimson", hint: "Deliberately do not adopt" },
};

export const VERIFY_META: Record<Verification["status"], { label: string; tone: Tone }> = {
  supported: { label: "Supported", tone: "emerald" },
  partially_supported: { label: "Partially supported", tone: "gold" },
  provider_attributed: { label: "Provider-attributed", tone: "amber" },
  unsupported: { label: "Unsupported", tone: "crimson" },
  contradicted: { label: "Contradicted", tone: "crimson" },
  not_checked: { label: "Not checked", tone: "sage" },
};

export const COVERAGE_META = {
  insufficient: { label: "Insufficient coverage", tone: "crimson" as Tone, hint: "Too little was established for comparative conclusions." },
  limited: { label: "Limited coverage", tone: "amber" as Tone, hint: "Conclusions rest on a narrow evidence base." },
  adequate: { label: "Adequate coverage", tone: "emerald" as Tone, hint: "Most cells established with corroborated competitors — still one page per entity." },
};

export const ORIGIN_LABEL: Record<string, string> = {
  owner: "You",
  owner_adopted: "Adopted by you",
  parallax_template: "Parallax fixed template",
  parallax_derived: "Parallax rule (research-derived text)",
  provider_generated: "Olostep Answers (AI)",
  parallax_rule: "Parallax rule",
  parallax_investigation: "Parallax investigation template",
  parallax_fixed: "Parallax safeguard",
};

/* ------------------------------------------------------------------ */
/*  Evidence references                                                */
/* ------------------------------------------------------------------ */

export const EvidenceContext = createContext<(id: string) => void>(() => undefined);

export function EvidenceRefs({ ids, empty = "No evidence cited" }: { ids: string[]; empty?: string }) {
  const open = useContext(EvidenceContext);
  if (!ids.length) return <span className="font-mono text-[0.7rem] text-sage-dim">{empty}</span>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {ids.map((id) => (
        <button
          key={id}
          type="button"
          onClick={() => open(id)}
          className="rounded-md border border-line-strong px-1.5 py-px font-mono text-[0.68rem] text-gold-bright transition-colors hover:border-gold hover:bg-gold/10"
          aria-label={`Open evidence ${id}`}
        >
          {id}
        </button>
      ))}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/*  Layout helpers                                                     */
/* ------------------------------------------------------------------ */

export function SectionHeading({ eyebrow, title, children, as: H = "h2" }: { eyebrow: string; title: string; children?: ReactNode; as?: "h1" | "h2" }) {
  return (
    <header className="mb-6">
      <p className="eyebrow">{eyebrow}</p>
      <H className="ui-heading mt-1 text-2xl text-ivory sm:text-3xl">{title}</H>
      {children && <div className="mt-2 max-w-3xl text-sm leading-relaxed text-sage">{children}</div>}
    </header>
  );
}

export function Notice({ tone = "amber", icon = "info", title, children }: { tone?: "amber" | "crimson" | "sage" | "emerald"; icon?: IconName; title?: string; children: ReactNode }) {
  const c = {
    amber: "border-amber/30 bg-amber/[0.05] text-amber",
    crimson: "border-crimson/40 bg-crimson/[0.07] text-crimson-text",
    sage: "border-line-strong bg-ivory/[0.02] text-sage",
    emerald: "border-emerald/30 bg-emerald/[0.05] text-emerald",
  }[tone];
  return (
    <div className={`flex gap-3 rounded-xl border p-4 ${c}`}>
      <Icon name={icon} size={18} className="mt-0.5" />
      <div className="min-w-0 text-sm leading-relaxed text-sage">
        {title && <p className="mb-1 font-semibold text-ivory">{title}</p>}
        {children}
      </div>
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel flex flex-col items-center px-6 py-14 text-center">
      <Mark size={36} />
      <h3 className="ui-heading mt-4 text-xl text-ivory">{title}</h3>
      {children && <div className="mt-2 max-w-md text-sm leading-relaxed text-sage">{children}</div>}
    </div>
  );
}

export function SafeLink({ url, children, className = "" }: { url: string | null; children?: ReactNode; className?: string }) {
  if (!url || !/^https?:\/\//i.test(url)) return <span className={className}>{children ?? "—"}</span>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={`underline decoration-line-strong underline-offset-4 transition-colors [overflow-wrap:anywhere] hover:text-gold-bright hover:decoration-gold ${className}`}>
      {children ?? url}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function fmtTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtElapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
