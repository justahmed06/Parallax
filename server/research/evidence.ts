import type { Evidence } from "../../shared/schemas.js";
import { normalizeForMatch, safeExcerpt } from "./text.js";

export type NewEvidence = Omit<Evidence, "id">;

/** Central evidence registry: stable sequential IDs, deduplication, and reference validation. */
export class EvidenceRegistry {
  private readonly items: Evidence[];
  private readonly index = new Map<string, string>();

  constructor(existing: Evidence[] = []) {
    this.items = existing;
    for (const e of existing) this.index.set(this.key(e), e.id);
  }

  private key(e: Pick<Evidence, "url" | "passage" | "subject">): string {
    return `${e.url ?? "user"}::${e.subject.toLowerCase()}::${normalizeForMatch(e.passage).slice(0, 240)}`;
  }

  add(e: NewEvidence): string {
    const record = { ...e, title: safeExcerpt(e.title, 200), passage: safeExcerpt(e.passage, 700) };
    const k = this.key(record);
    const existing = this.index.get(k);
    if (existing) return existing;
    const id = `E${String(this.items.length + 1).padStart(2, "0")}`;
    this.items.push({ id, ...record });
    this.index.set(k, id);
    return id;
  }

  get(id: string): Evidence | undefined {
    return this.items.find((e) => e.id === id);
  }

  has(id: string): boolean {
    return this.items.some((e) => e.id === id);
  }

  /** Keep only IDs that exist; report how many were dropped. */
  validate(ids: readonly string[]): { valid: string[]; removed: number } {
    const valid = [...new Set(ids.map((i) => i.trim().toUpperCase()))].filter((id) => this.has(id));
    return { valid, removed: new Set(ids).size - valid.length };
  }

  byUrl(url: string): Evidence[] {
    return this.items.filter((e) => e.url === url);
  }

  all(): Evidence[] {
    return this.items;
  }
}
