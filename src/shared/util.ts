/** Small shared helpers. No DOM, no chrome.* here. */

/** "20263_12345 ABC-101: Course Title" → "ABC 101". Falls back to the title itself. */
export function courseCode(title: string): string {
  const m = title.match(/\b([A-Z]{2,5})[-\s]?(\d{2,3}[A-Z]{0,2})\b/);
  return m ? `${m[1]} ${m[2]}` : title.trim();
}

/** Lowercase, collapse whitespace and punctuation. For comparing names, not for display. */
export function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

/** URL-safe id from a name. */
export function slug(s: string): string {
  return normName(s).replace(/ /g, '-') || 'x';
}

/** Short stable hash of a string (FNV-1a, hex). Used to tell whether an input changed, not for security. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

/** Random id for rules and proposals created in the browser. */
export function newId(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Percent for display: at most one decimal, no trailing ".0". */
export function fmtPct(n: number): string {
  const r = Math.round(n * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** Weight for display: whole numbers stay whole, otherwise up to two decimals. */
export function fmtWeight(n: number): string {
  const r = Math.round(n * 100) / 100;
  return String(r);
}

/** Parses "YYYY-MM-DD" or a full ISO date-time into a Date in local time; null when invalid. */
export function parseDate(s: string | null | undefined): Date | null {
  if (!s) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T23:59:00`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * Keys for a list of gradebook names, in table order: the normalised name, with "#2", "#3" … when a
 * name repeats. Everything that needs to refer to a Brightspace row uses these, so they must be
 * computed from the full list of item names (category rows excluded), in order.
 */
export function makeKeys(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const base = normName(name) || 'item';
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return n === 1 ? base : `${base}#${n}`;
  });
}

/**
 * The term from a USC Brightspace course title: "20263_12345 ABC-101: …" → "Fall 2026".
 * USC term codes are the year followed by 1 (Spring), 2 (Summer) or 3 (Fall). null when absent.
 */
export function termFromTitle(title: string): string | null {
  const m = title.match(/\b(20\d{2})([123])_\d+/);
  return m ? `${['Spring', 'Summer', 'Fall'][Number(m[2]) - 1]} ${m[1]}` : null;
}
