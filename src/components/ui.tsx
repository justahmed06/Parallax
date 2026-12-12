import { createContext, useContext, type ButtonHTMLAttributes, type ReactNode } from "react";
import type { CellStatus, ClaimClass, DecisionCategory, Grounding, Verification } from "../../shared/schemas";

/* ------------------------------------------------------------------ */
/*  Mark                                                               */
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
  primary: "bg-emerald text-ink hover:bg-[#45c88a] font-medium shadow-[0_0_0_1px_rgb(54_184_122/0.4),0_8px_24px_-12px_rgb(54_184_122/0.6)]",
  ghost: "border border-line-strong text-ivory hover:border-gold hover:text-gold-bright bg-transparent",
  quiet: "text-sage hover:text-ivory bg-transparent",
  danger: "border border-crimson/60 text-crimson-text hover:bg-crimson/10 bg-transparent",
};

export function Button({ variant = "ghost", className = "", ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${variants[variant]} ${className}`}
    />
  );
}

export function LinkButton({ href, children, className = "" }: { href: string; children: ReactNode; className?: string }) {
  return (
    <a href={href} download className={`inline-flex items-center gap-2 rounded-lg border border-line-strong px-3 py-1.5 text-xs font-mono tracking-wide text-ivory transition-colors hover:border-gold hover:text-gold-bright ${className}`}>
      {children}
    </a>
  );
}

/* ------------------------------------------------------------------ */
/*  Badges                                                             */
/* ------------------------------------------------------------------ */

type Tone = "emerald" | "gold" | "crimson" | "sage" | "amber" | "ivory";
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
    <span title={title} className={`inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 font-mono text-[0.66rem] uppercase tracking-[0.08em] ${tones[tone]}`}>
      {children}
    </span>
  );
}

export const CLASS_META: Record<ClaimClass, { label: string; tone: Tone; hint: string }> = {
  observed: { label: "Observed", tone: "emerald", hint: "Directly retrieved and inspected by Parallax" },
  user_provided: { label: "User-provided", tone: "ivory", hint: "Stated by you; not independently verified" },
  vendor_claim: { label: "Vendor claim", tone: "gold", hint: "Marketing statement on the vendor's own site" },
  public_opinion: { label: "Public opinion", tone: "gold", hint: "User or reviewer opinion from a public source" },
  inference: { label: "Inference", tone: "sage", hint: "Reasoned conclusion drawn from evidence" },
  assumption: { label: "Unverified", tone: "amber", hint: "Unverified assumption — no adequate evidence" },
  unknown: { label: "Unknown", tone: "sage", hint: "Not established" },
  contradictory: { label: "Contradicted", tone: "crimson", hint: "Conflicts with grounded evidence" },
};

export const GROUNDING_META: Record<Grounding, { label: string; tone: Tone; hint: string }> = {
  verbatim: { label: "Quote located", tone: "emerald", hint: "Passage located verbatim in retrieved page text" },
  near_verbatim: { label: "Quote ≈ located", tone: "emerald", hint: "≥85% of the passage's terms located in retrieved page text" },
  listing: { label: "Search listing", tone: "sage", hint: "Title/snippet returned by search; full page not inspected" },
  provider_attributed: { label: "Provider-attributed", tone: "amber", hint: "Only the provider claims this source supports it; not inspected" },
  ungrounded: { label: "Ungrounded", tone: "crimson", hint: "Could not be located in any retrieved text" },
  user_supplied: { label: "User-supplied", tone: "ivory", hint: "Supplied by you" },
};

export const CELL_META: Record<CellStatus, { label: string; glyph: string; tone: Tone; hint: string }> = {
  confirmed: { label: "Confirmed", glyph: "●", tone: "emerald", hint: "Documented in public repository docs (quote located)" },
  claimed: { label: "Claimed", glyph: "◐", tone: "gold", hint: "Stated on the vendor's own marketing page (quote located)" },
  partial: { label: "Partial", glyph: "◑", tone: "amber", hint: "Page describes limited support (quote located)" },
  conditional: { label: "Conditional", glyph: "◒", tone: "amber", hint: "Available only on a plan, edition or release (quote located)" },
  disputed: { label: "Disputed", glyph: "◇", tone: "crimson", hint: "Retrieved passages both support and deny it" },
  absent: { label: "Absent", glyph: "○", tone: "crimson", hint: "Page explicitly states it is not supported" },
  unknown: { label: "Unknown", glyph: "·", tone: "sage", hint: "No evidence found — not proof of absence" },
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
          className="rounded border border-line-strong px-1.5 py-px font-mono text-[0.68rem] text-gold-bright transition-colors hover:border-gold hover:bg-gold/10"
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

export function SectionHeading({ eyebrow, title, children }: { eyebrow: string; title: string; children?: ReactNode }) {
  return (
    <header className="mb-6">
      <p className="eyebrow">{eyebrow}</p>
      <h2 className="display mt-1 text-3xl text-ivory sm:text-4xl">{title}</h2>
      {children && <div className="mt-2 max-w-3xl text-sm leading-relaxed text-sage">{children}</div>}
    </header>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="panel flex flex-col items-center px-6 py-14 text-center">
      <Mark size={36} />
      <h3 className="display mt-4 text-2xl text-ivory">{title}</h3>
      {children && <div className="mt-2 max-w-md text-sm leading-relaxed text-sage">{children}</div>}
    </div>
  );
}

export function SafeLink({ url, children, className = "" }: { url: string | null; children?: ReactNode; className?: string }) {
  if (!url || !/^https?:\/\//i.test(url)) return <span className={className}>{children ?? "—"}</span>;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer nofollow" className={`underline decoration-line-strong underline-offset-4 transition-colors hover:text-gold-bright hover:decoration-gold ${className}`}>
      {children ?? url}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function fmtTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return d.toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}
