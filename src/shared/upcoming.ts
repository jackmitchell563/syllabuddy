/**
 * The home banner's rows (CONTEXT.md D2, D13, D14, D15): upcoming work across every course.
 * Pure: takes the stored course states and "now", returns rows. No DOM, no model.
 */
import { buildModel, nominalWeight, remainingItems } from './engine';
import { isConfirmed } from './rules';
import { normName, parseDate } from './util';
import type { CourseState, DueItem } from './types';

export interface UpcomingRow {
  /** Unique within the list. */
  key: string;
  ou: string;
  /** Short course code, e.g. "ABC 101". */
  code: string;
  name: string;
  /** ISO date or date-time. */
  due: string;
  /** Share of the course grade in percent; null when unknown. */
  weight: number | null;
  /** The course's rules are not all confirmed yet: the weight is tentative. */
  unconfirmed: boolean;
  /** The course has no syllabus: show "?" in place of the weight. */
  needsSyllabus: boolean;
  onBrightspace: boolean;
  /** The item's own Brightspace page (assignment or quiz), when it has one. */
  url?: string;
  /** Submissions the student has made to it, when at least one. */
  submissions?: number;
}

/** What a row takes from the Brightspace tool that lists it. */
const tool = (d: DueItem | undefined) => ({ url: d?.url, submissions: d?.submissions });

/** Components that run all term rather than falling due on a day. */
const ONGOING = /attend|particip|comment|discussion|engage|piazza|reflection/i;

const WINDOW_DAYS = 14;
const MAX_ROWS = 6;

function sameWork(a: string, b: string): boolean {
  const x = normName(a), y = normName(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const nx = x.match(/\d+/g)?.join(',') ?? '', ny = y.match(/\d+/g)?.join(',') ?? '';
  if (nx !== ny) return false;
  const wx = x.split(' '), wy = y.split(' ');
  return wx.every((w) => wy.includes(w)) || wy.every((w) => wx.includes(w));
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function findDue(name: string, due: DueItem[]): string | null {
  return due.find((d) => sameWork(d.name, name))?.due ?? null;
}

/** Every upcoming row for every course, sorted: by date (soonest first), then by weight (largest first). Work with no date is left out. */
export function upcomingRows(courses: CourseState[], now: Date): UpcomingRow[] {
  const today = startOfDay(now).getTime();
  const rows: UpcomingRow[] = [];

  for (const c of courses) {
    const graded = (c.grades?.items ?? []).filter((i) => i.graded);
    const isGraded = (name: string) => graded.some((g) => sameWork(g.name, name));
    const future = c.due.filter((d) => {
      const t = parseDate(d.due)?.getTime();
      return t != null && t >= today;
    });

    if (!c.policy) {
      // No syllabus yet: Brightspace's own dated items, with no weight (D15).
      for (const d of future) {
        if (isGraded(d.name)) continue;
        rows.push({ key: `${c.ou}:b:${normName(d.name)}:${d.due}`, ou: c.ou, code: c.code, name: d.name, due: d.due, weight: null, unconfirmed: false, needsSyllabus: true, onBrightspace: true, ...tool(d) });
      }
      continue;
    }

    const model = buildModel(c.policy, c.grades?.items ?? [], c.mapping);
    const unconfirmed = !isConfirmed(c.policy);
    const used = new Set<DueItem>();

    for (const item of remainingItems(model)) {
      // Extra credit, and whole-term components such as attendance or weekly comments, are not pieces of work with a date.
      if (item.extraCredit) continue;
      if (item.aggregate && !item.due && ONGOING.test(item.name) && !findDue(item.name, c.due)) continue;
      const fromBrightspace = c.due.find((d) => sameWork(d.name, item.name));
      if (fromBrightspace) used.add(fromBrightspace);
      const due = item.due ?? c.dueOverrides?.[normName(item.name)] ?? fromBrightspace?.due ?? null;
      const t = parseDate(due)?.getTime();
      if (t == null || t < today) continue; // undated or past due: never in the banner (D13)
      rows.push({ key: `${c.ou}:${item.id}`, ou: c.ou, code: c.code, name: item.name, due, weight: nominalWeight(model, item.id), unconfirmed, needsSyllabus: false, onBrightspace: item.onBrightspace || !!fromBrightspace, ...tool(fromBrightspace) });
    }

    // Dated Brightspace items that match nothing in the rules: still work the student has to do.
    for (const d of future) {
      if (used.has(d) || isGraded(d.name)) continue;
      if (rows.some((r) => r.ou === c.ou && sameWork(r.name, d.name))) continue;
      rows.push({ key: `${c.ou}:b:${normName(d.name)}:${d.due}`, ou: c.ou, code: c.code, name: d.name, due: d.due, weight: null, unconfirmed, needsSyllabus: false, onBrightspace: true, ...tool(d) });
    }
  }

  const time = (r: UpcomingRow) => parseDate(r.due)!.getTime();
  return rows.sort((a, b) => time(a) - time(b) || (b.weight ?? -1) - (a.weight ?? -1) || a.code.localeCompare(b.code) || a.name.localeCompare(b.name));
}

/** The default view: dated rows due within 14 days, at most six (D14). */
export function nextRows(all: UpcomingRow[], now: Date): UpcomingRow[] {
  const limit = startOfDay(now).getTime() + (WINDOW_DAYS + 1) * 86_400_000;
  return all.filter((r) => {
    const t = parseDate(r.due)?.getTime();
    return t != null && t < limit;
  }).slice(0, MAX_ROWS);
}
