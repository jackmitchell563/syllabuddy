/**
 * The lines a student has sent on a course's text line, so the up arrow can bring them back.
 * Kept in the page's own storage and read by nothing else: no model ever sees it.
 */
const MAX = 100;
const key = (ou: string) => `pn-asked:${ou}`;

/** Oldest first. Empty when storage is blocked or holds something else. */
export function readHistory(ou: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key(ou)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/** Adds a sent line, keeping the newest 100. Sending the same line twice in a row keeps one. */
export function remember(ou: string, line: string): void {
  const lines = readHistory(ou);
  if (lines[lines.length - 1] === line) return;
  try {
    localStorage.setItem(key(ou), JSON.stringify([...lines, line].slice(-MAX)));
  } catch {
    // Storage blocked: the line just cannot be recalled.
  }
}

/**
 * One arrow press. `at` is the line shown (lines.length: the student's own unsent text).
 * Returns where the press lands, or null when there is nowhere to go.
 */
export function step(lines: string[], at: number, key: 'ArrowUp' | 'ArrowDown'): number | null {
  const next = at + (key === 'ArrowUp' ? -1 : 1);
  return next < 0 || next > lines.length ? null : next;
}
