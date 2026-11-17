/**
 * Matching Brightspace grade items to syllabus groups, without a model.
 *
 * The model's job (src/ai) is only to say which gradebook item belongs to which group and how
 * missing items should be named. Everything countable is decided here, deterministically:
 * which named syllabus items are still missing, and how many more items a group expects.
 * `reconcile()` runs after every model mapping and after every rule edit, so the table always
 * agrees with the current rules.
 */
import { hash, normName } from './util';
import type { GradeItem, GroupRule, Mapping, MissingItem, Policy } from './types';

type Assign = Mapping['assign'];

export function groupsOf(policy: Policy): GroupRule[] {
  return policy.rules.filter((r): r is GroupRule => r.kind === 'group');
}

/** Changes exactly when the model should be asked again: gradebook names, or the groups and their named items (D5). */
export function mappingInputHash(policy: Policy, items: GradeItem[]): string {
  return hash(
    JSON.stringify([
      items.map((i) => [i.key, i.name, i.category]),
      groupsOf(policy).map((g) => [g.id, g.name, g.items.map((it) => [it.id, it.name, it.counts])]),
    ]),
  );
}

// ───────────────────────── name matching ─────────────────────────

/** Words that mean the same kind of work. Used only by the no-model fallback. */
const KINDS: string[][] = [
  ['assignment', 'homework', 'hw', 'problem', 'pset', 'ps', 'exercise', 'worksheet'],
  ['lab', 'laboratory', 'programming'],
  ['exam', 'midterm', 'mt', 'final', 'test'],
  ['quiz', 'quizzes'],
  ['project', 'capstone'],
  ['participation', 'attendance', 'engagement'],
  ['discussion', 'comment', 'post', 'reflection', 'response'],
  ['paper', 'essay', 'report', 'writing'],
  ['presentation', 'talk'],
];

function stem(w: string): string {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

function words(name: string): string[] {
  return normName(name).split(' ').filter((w) => w && !/^\d+$/.test(w) && !['the', 'a', 'an', 'of', 'and', 'in', 'on', 'for', 'due', 'take', 'home', 'class'].includes(w)).map(stem);
}

function numberIn(name: string): number | null {
  const m = normName(name).match(/(\d+)(?!.*\d)/);
  return m ? Number(m[1]) : null;
}

function kindsOf(ws: string[]): Set<number> {
  const out = new Set<number>();
  ws.forEach((w) => KINDS.forEach((k, i) => { if (k.some((x) => stem(x) === w)) out.add(i); }));
  return out;
}

/** 0–1: how well a gradebook name fits a syllabus name. */
function similarity(a: string, b: string): number {
  if (normName(a) === normName(b)) return 1;
  const wa = words(a), wb = words(b);
  if (!wa.length || !wb.length) return 0;
  const shared = wa.filter((w) => wb.includes(w)).length;
  const overlap = shared / Math.max(wa.length, wb.length);
  const ka = kindsOf(wa), kb = kindsOf(wb);
  const sameKind = [...ka].some((k) => kb.has(k));
  return Math.max(overlap * 0.9, sameKind ? 0.6 : 0);
}

/**
 * True when a gradebook name carries a term other than the course's: "cs101_MT_Fall2025" in a Fall 2026
 * course is a row left over from a copied gradebook, not this term's midterm.
 */
export function fromAnotherTerm(name: string, term: string | null): boolean {
  const year = term?.match(/\b(20\d\d)\b/)?.[1];
  const season = term?.match(/fall|spring|summer|winter/i)?.[0].toLowerCase();
  if (!year) return false;
  const tag = name.match(/(?<![a-z])(fall|spring|summer|winter|fa|sp|su)[\s_-]*(20\d\d|\d\d)(?!\d)/i);
  if (!tag) return false;
  const tagYear = tag[2].length === 2 ? `20${tag[2]}` : tag[2];
  return tagYear !== year || (!!season && !season.startsWith(tag[1].toLowerCase().slice(0, 2)));
}

/**
 * Assigns each gradebook item to a group (and a named item when one fits) by name alone.
 * Used when there is no key or the model call fails. Items that fit nothing stay unassigned.
 */
export function fallbackAssign(policy: Policy, items: GradeItem[]): Assign {
  const groups = groupsOf(policy);
  const assign: Assign = {};
  const taken = new Set<string>();
  for (const item of items) {
    let best: { groupId: string; itemId: string | null; score: number } | null = null;
    for (const g of fromAnotherTerm(item.name, policy.term) ? [] : groups) {
      // A named item with the same number (or no numbers at all) is the strongest match.
      for (const it of g.items) {
        if (taken.has(it.id)) continue;
        const n1 = numberIn(item.name), n2 = numberIn(it.name);
        if (n1 !== n2) continue;
        const s = similarity(item.name, it.name);
        if (s >= 0.6 && (!best || s + 0.2 > best.score)) best = { groupId: g.id, itemId: it.id, score: s + 0.2 };
      }
      const viaCategory = item.category ? similarity(item.category, g.name) : 0;
      const s = Math.max(similarity(item.name, g.name), viaCategory * 0.95);
      if (s >= 0.5 && (!best || s > best.score)) best = { groupId: g.id, itemId: null, score: s };
    }
    if (best) {
      assign[item.key] = { groupId: best.groupId, itemId: best.itemId };
      if (best.itemId) taken.add(best.itemId);
    } else {
      assign[item.key] = { groupId: null, itemId: null };
    }
  }
  return assign;
}

// ───────────────────────── reconcile ─────────────────────────

/** "Assignment 1", "Assignment 2" … → the next names in the same series. */
function nextInSeries(siblings: string[], howMany: number, fallbackBase: string): string[] {
  const numbered = siblings
    .map((n) => n.match(/^(.*?)(\d+)\s*$/))
    .filter((m): m is RegExpMatchArray => !!m);
  let prefix = `${fallbackBase} `;
  let used = new Set<number>();
  if (numbered.length) {
    // The most common prefix among the numbered siblings.
    const counts = new Map<string, number>();
    numbered.forEach((m) => counts.set(m[1], (counts.get(m[1]) ?? 0) + 1));
    prefix = [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
    used = new Set(numbered.filter((m) => m[1] === prefix).map((m) => Number(m[2])));
  } else if (siblings.length) {
    // Unnumbered siblings ("Midterm"): number the newcomers after them.
    used = new Set(siblings.map((_, i) => i + 1));
  }
  const out: string[] = [];
  let n = used.size ? Math.max(...used) + 1 : 1;
  while (out.length < howMany) {
    if (!used.has(n)) out.push(`${prefix}${n}`);
    n++;
  }
  return out;
}

function singular(name: string): string {
  const parts = name.trim().split(/\s+/);
  parts[parts.length - 1] = parts[parts.length - 1].replace(/ies$/i, 'y').replace(/([^s])s$/i, '$1');
  return parts.join(' ');
}

/**
 * Builds the final mapping from a set of assignments.
 * @param assign    gradebook key → group/item, from the model or from fallbackAssign
 * @param suggested the model's names for missing items, per group (optional)
 */
export function reconcile(
  policy: Policy,
  items: GradeItem[],
  assign: Assign,
  by: Mapping['by'],
  suggested: Record<string, { name: string; itemId: string | null }[]> = {},
): Mapping {
  const groups = groupsOf(policy);
  const byId = new Map(groups.map((g) => [g.id, g]));
  const clean: Assign = {};
  const claimed = new Set<string>();

  for (const item of items) {
    const a = assign[item.key];
    const g = a?.groupId ? byId.get(a.groupId) : undefined;
    if (!g) { clean[item.key] = { groupId: null, itemId: null }; continue; }
    // An item id must belong to that group and can be claimed by one gradebook row only.
    const it = a!.itemId && !claimed.has(a!.itemId) ? g.items.find((x) => x.id === a!.itemId) : undefined;
    if (it) claimed.add(it.id);
    clean[item.key] = { groupId: g.id, itemId: it ? it.id : null };
  }

  const missing: Mapping['missing'] = {};
  for (const g of groups) {
    const rows = items.filter((i) => clean[i.key].groupId === g.id);
    const named = g.items.filter((it) => it.counts);
    const hints = suggested[g.id] ?? [];
    const out: MissingItem[] = [];

    // Named syllabus items with no gradebook row yet.
    for (const it of named) {
      if (claimed.has(it.id)) continue;
      const hint = hints.find((h) => h.itemId === it.id);
      out.push({ itemId: it.id, name: hint?.name?.trim() || it.name, due: it.due });
    }

    // Unnamed items the count still expects. Only when the group already has rows or named items;
    // a group with neither is shown as one row for the whole group.
    const countedRows = rows.filter((r) => {
      const id = clean[r.key].itemId;
      return !id || g.items.find((x) => x.id === id)?.counts !== false;
    }).length;
    if (g.count != null && (rows.length > 0 || named.length > 0)) {
      const need = g.count - countedRows - out.length;
      if (need > 0) {
        const unnamedHints = hints.filter((h) => !h.itemId).map((h) => h.name.trim()).filter(Boolean);
        const siblings = [...rows.map((r) => r.name), ...out.map((o) => o.name)];
        const series = nextInSeries(siblings, need, singular(g.name));
        for (let i = 0; i < need; i++) out.push({ itemId: null, name: unnamedHints[i] ?? series[i], due: null });
      }
    }
    if (out.length) missing[g.id] = out;
  }

  return { inputHash: mappingInputHash(policy, items), assign: clean, missing, by };
}

/** The whole job without a model. */
export function fallbackMapping(policy: Policy, items: GradeItem[]): Mapping {
  return reconcile(policy, items, fallbackAssign(policy, items), 'fallback');
}
