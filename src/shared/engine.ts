/**
 * The grade engine. Pure functions, no I/O, no model calls.
 * Every number the student sees comes from here (CONTEXT.md, T6).
 *
 * ── How a course grade is computed ──────────────────────────────────────────
 *
 * A course is a list of groups. Each group has a weight (percent of the course
 * grade) and items. The course grade is
 *
 *     100 × Σ (item weight × item score / 100) / base
 *
 * where base is the summed weight of all groups that are NOT extra credit
 * (normally 100; if the syllabus weights do not add to 100 the grade is
 * normalised by whatever they do add to). Extra-credit groups add to the
 * numerator only.
 *
 * Item weights inside a group:
 *  - An item with `fixedWeight` carries exactly that. (buildModel scales a group's fixed weights
 *    down in proportion when they add to more than the group weight by over 0.01, so no group
 *    outweighs itself.)
 *  - The rest share what is left of the group weight:
 *      mode 'equal'  → equally among the counted items;
 *      mode 'points' → in proportion to `pointsMax` (items without one use the
 *                      mean pointsMax of the group's items that have one, or 1;
 *                      when the sharing items' points are all 0, equally).
 *  - `dropLowest: k` removes the k lowest-scoring items of the group from the
 *    calculation (lowest by percent; on a tie the later item is dropped). In
 *    mode 'points' "lowest" means the k items whose removal leaves the group's
 *    result highest, so that a higher score never lowers the grade; an item
 *    worth 0 points carries nothing and is never the one dropped. The
 *    group never drops its last item. Dropped items carry weight 0 and the
 *    group's weight is shared among the items that remain.
 *    Fixed-weight items are never dropped.
 *  - An `aggregate` item stands for the whole group and carries the whole
 *    group weight.
 *
 * ── "So far" (D3) ───────────────────────────────────────────────────────────
 *
 * `standing()` looks only at graded items and answers two questions.
 *
 * "How much of my grade is in?"  For each non-extra-credit group, its progress
 * share p is the summed NO-DROP nominal weight of its graded items: an item's
 * fixedWeight, or an equal (or points-proportional) share of the rest of the
 * group weight across ALL the group's non-fixed items, graded or not. So a
 * 45% group with 2 of 4 labs graded has p = 22.5. `weightIn` = 100 × Σp / base.
 *
 * "How am I doing on it?"  Each group's so-far average a is the weighted mean
 * of its graded scores after dropping the min(k, graded − 1) lowest graded
 * non-fixed scores (what a gradebook shows mid-term: "my lowest is already
 * dropped"). `pct` = Σ(p × a) / Σp, plus extra credit already earned: for each
 * graded item of an extra-credit group, its nominal weight × score / 100,
 * scaled by 100 / base. `pct` is null when Σp is 0.
 *
 * `items` reports, for graded items only, the weight used and whether the item
 * was one of the dropped ones.
 *
 * Worked example: problem sets 40% with five items, four
 * graded at 90, 80, 100, 100 → p = 32; exams with fixed weights 15 and
 * 15, the midterm graded at 100 → p = 15. weightIn = 47, pct = 94.89.
 *
 * ── Which item is "dropped" ─────────────────────────────────────────────────
 *
 * `evaluate()` reports per item whether it was dropped. On a tie for lowest,
 * items listed in `opts.dropFirst` are dropped before others, and otherwise the
 * later item in the group is dropped. The UI passes the unlocked sliders as
 * `dropFirst` so that, when everything left sits at the same needed score, a
 * graded or locked item is not shown as dropped merely by tie-break.
 *
 * ── "What you need" (D3b) ───────────────────────────────────────────────────
 *
 * `needed()` returns the single score that, given to every unlocked remaining
 * item, makes the course grade reach the target. Locked items keep the
 * student's own value. Remaining extra-credit items are never "unlocked":
 * they count as their locked value, or 0.
 * The result is exact, not rounded, and is not clamped: it can be below 0
 * (already safe) or above 100 (out of reach). Callers round UP for display
 * (`ceilPct`).
 */
import { USC_DEFAULT_SCALE } from './types';
import { normName } from './util';
import type {
  Cutoff,
  CourseModel,
  Evaluation,
  GradeItem,
  GroupRule,
  ItemResult,
  Mapping,
  ModelGroup,
  ModelItem,
  Policy,
  PolicyItem,
  ScaleRule,
  Standing,
} from './types';

/** A "replace if higher" rule, resolved to the ids of the two items it names. */
interface Replacement {
  target: string;
  with: string;
}

/** CourseModel has no field for replace rules, so buildModel carries them beside the shared fields. */
type BuiltModel = CourseModel & { replacements?: Replacement[] };

/** A model row and the syllabus item it stands for, when the syllabus names one. */
interface Row {
  item: ModelItem;
  from: PolicyItem | undefined;
}

/** The score an item counts with, in percent. */
type Score = (item: ModelItem) => number;

const sum = (numbers: number[]): number => numbers.reduce((total, n) => total + n, 0);

/** a / b, or 0 when there is nothing to divide by (an empty group, a course with no weights). */
const ratio = (a: number, b: number): number => (b > 0 ? a / b : 0);

/**
 * Builds the engine's model from the rules, the gradebook and the mapping.
 *
 * - Groups come from the policy's group rules, in policy order.
 * - A Brightspace item is placed by `mapping.assign[key]`. With no mapping, or
 *   no entry, the item goes to `uncounted`.
 * - `mapping.missing[groupId]` adds the items a group still expects that
 *   Brightspace does not list (`onBrightspace: false`, `score: null`).
 * - A group that ends up with no items at all gets one aggregate item named
 *   after the group (`aggregate: true`).
 * - `fixedWeight` for an item, first match wins:
 *     1. the matching PolicyItem's `weight`;
 *     2. the Brightspace `weightMax`, only when every Brightspace item mapped
 *        to that group has one and together they do not exceed the group weight
 *        (tolerance 0.01), and the group drops nothing: Brightspace's weights know
 *        nothing of a drop, and a fixed weight would switch the syllabus's drop off;
 *     3. null.
 * - A Brightspace item is graded when `GradeItem.graded` is true; its score is `pct`.
 *   A graded 0 is the exception: it stays a remaining item, flagged `zero` (the UI starts it locked at 0).
 * - Policy items with `counts: false` are left out entirely; a Brightspace item
 *   mapped to one goes to `uncounted`.
 * - `cutoffs` come from the scale rule, sorted high to low; with no scale rule,
 *   USC_DEFAULT_SCALE and `scaleIsDefault: true`.
 * - `confirmed` is true only when every rule is confirmed and none has a flag.
 * - Replace rules with `when: 'higher'` are kept for `evaluate()`; match their
 *   `target` and `with` names against item names case-insensitively.
 */
export function buildModel(policy: Policy, grades: GradeItem[], mapping: Mapping | null): CourseModel {
  const rules = policy.rules.filter((rule): rule is GroupRule => rule.kind === 'group');
  const rows = rules.map((rule) => groupRows(rule, grades, mapping));
  const groups = rules.map((rule, n): ModelGroup => ({
    id: rule.id,
    name: rule.name,
    weight: rule.weight,
    extraCredit: rule.extraCredit,
    dropLowest: rule.dropLowest,
    mode: rule.mode,
    items: rows[n].map((row) => row.item),
    keepBest: rule.keepBest ?? 0,
    cap: rule.cap ?? false,
    minToPass: rule.minToPass ?? 0,
  }));
  // An alternative weighting names groups as the syllabus does; a name that fits no group is ignored.
  const schemes = policy.rules.flatMap((rule) => {
    if (rule.kind !== 'weights') return [];
    const weights: Record<string, number> = {};
    for (const entry of rule.weights) {
      const group = groups.find((g) => normName(g.name) === normName(entry.group));
      if (group && Number.isFinite(entry.weight) && entry.weight >= 0) weights[group.id] = entry.weight;
    }
    return Object.keys(weights).length ? [weights] : [];
  });
  const counted = new Set(rows.flat().map((row) => row.item.id));
  // A scale rule with no cutoffs would make every grade an F; the default scale is the defensible reading.
  const scale = policy.rules.find((rule): rule is ScaleRule => rule.kind === 'scale' && rule.cutoffs.length > 0);
  const model: BuiltModel = {
    groups,
    uncounted: grades.filter((grade) => !counted.has(grade.key)).map((grade) => listedItem(grade)),
    // Rounding is folded into the cutoffs: with rounding to the nearest percent, 89.5 already earns what 90 does.
    cutoffs: [...(scale?.cutoffs ?? USC_DEFAULT_SCALE)]
      .map((c) => ({ ...c, min: c.min - (scale?.round === 'nearest' ? 0.5 : scale?.round === 'up' ? 0.99 : 0) }))
      .sort((a, b) => b.min - a.min),
    schemes,
    scaleIsDefault: scale ? scale.isDefault : true,
    confirmed: policy.rules.every((rule) => rule.confirmed && !rule.flag),
    replacements: replacementsOf(policy, groups, rows.flat()),
  };
  return model;
}

/** A group's rows: what Brightspace lists, then what the mapping says is still to come; with neither, one row for the whole group. */
function groupRows(rule: GroupRule, grades: GradeItem[], mapping: Mapping | null): Row[] {
  const named = (itemId: string | null): PolicyItem | undefined => rule.items.find((item) => item.id === itemId);
  const row = (item: ModelItem, from?: PolicyItem): Row => ({
    from,
    item: {
      ...item,
      groupId: rule.id,
      extraCredit: rule.extraCredit,
      fixedWeight: from?.weight ?? item.fixedWeight,
      due: item.due ?? from?.due ?? null,
    },
  });

  const listed = grades
    .flatMap((grade) => {
      const place = mapping?.assign[grade.key];
      return place?.groupId === rule.id ? [{ grade, from: named(place.itemId) }] : [];
    })
    .filter(({ from }) => from?.counts !== false);
  // Weights that are all 0 say nothing about what the rows are worth, so they do not count as Brightspace having weights.
  const listedWeight = sum(listed.map(({ grade }) => grade.weightMax ?? 0));
  const useBrightspaceWeights =
    rule.dropLowest < 1 && listed.every(({ grade }) => grade.weightMax != null) && listedWeight > 0 && listedWeight <= rule.weight + 0.01;

  const missing = mapping?.missing[rule.id] ?? [];
  const rows = [
    ...listed.map(({ grade, from }) =>
      row({ ...listedItem(grade), fixedWeight: useBrightspaceWeights ? grade.weightMax : null }, from),
    ),
    ...missing.flatMap((entry, n) => {
      const from = named(entry.itemId);
      return from?.counts === false ? [] : [row({ ...blankItem(`m:${rule.id}:${n}`, entry.name), due: entry.due }, from)];
    }),
  ];
  if (rows.length === 0) return [row({ ...blankItem(`m:${rule.id}:0`, rule.name), aggregate: true })];
  // Fixed weights that add to more than the group (past the 0.01 tolerance) would take the course past 100: scale them down to fill it exactly.
  const fixed = sum(rows.map(({ item }) => item.fixedWeight ?? 0));
  if (fixed > rule.weight + 0.01) for (const { item } of rows) if (item.fixedWeight != null) item.fixedWeight *= rule.weight / fixed;
  // The spec is silent on group weight that no row carries: it could never be earned, capping the course below 100.
  // So when every row is fixed and they leave part of the group over, one more row stands for the rest (under 0.5 is rounding).
  const left = rule.weight - sum(rows.map(({ item }) => item.fixedWeight ?? 0));
  const shared = rows.some(({ item }) => item.fixedWeight == null);
  return shared || left < 0.5 ? rows : [...rows, row(blankItem(`m:${rule.id}:${missing.length}`, rule.name))];
}

/** A row with nothing known about it yet. */
function blankItem(id: string, name: string): ModelItem {
  return {
    id,
    name,
    groupId: '',
    onBrightspace: false,
    gradeKey: null,
    score: null,
    pointsMax: null,
    fixedWeight: null,
    due: null,
    aggregate: false,
    extraCredit: false,
    zero: false,
  };
}

/**
 * A Brightspace row. One marked graded without a usable percent (a text-only grade) stays remaining: no score is invented.
 * So does a 0: many instructors enter 0 for work they have not graded, so it is not taken as final (see ModelItem.zero).
 */
function listedItem(grade: GradeItem): ModelItem {
  const pct = grade.graded && grade.pct != null && Number.isFinite(grade.pct) ? grade.pct : null;
  const zero = pct === 0;
  return { ...blankItem(grade.key, grade.name), onBrightspace: true, gradeKey: grade.key, score: zero ? null : pct, pointsMax: grade.pointsMax, zero };
}

/**
 * "Replace if higher" rules, resolved to item ids. The syllabus names items its own way, so a rule
 * can name a row by its own name, by the syllabus item it stands for, or by its group when it is
 * the group's only row. Names are compared with normName: case, spacing and punctuation do not matter.
 */
function replacementsOf(policy: Policy, groups: ModelGroup[], rows: Row[]): Replacement[] {
  const idOf = new Map<string, string>();
  // The first row to take a name keeps it, so the passes below run from the strongest kind of name to the weakest.
  const name = (label: string, id: string): void => {
    const key = normName(label);
    if (key && !idOf.has(key)) idOf.set(key, id);
  };
  for (const { item } of rows) name(item.name, item.id);
  for (const { item, from } of rows) if (from) name(from.name, item.id);
  for (const group of groups) if (group.items.length === 1) name(group.name, group.items[0].id);
  return policy.rules.flatMap((rule) => {
    if (rule.kind !== 'replace' || rule.when !== 'higher') return [];
    const target = idOf.get(normName(rule.target));
    const source = idOf.get(normName(rule.with));
    return target && source ? [{ target, with: source }] : [];
  });
}

/**
 * Evaluates the whole course. `values` supplies a percent for remaining items
 * by item id; a remaining item with no value counts as 0. Graded items always
 * use their real score.
 */
export function evaluate(
  model: CourseModel,
  values: Record<string, number>,
  opts?: { dropFirst?: ReadonlySet<string> },
): Evaluation {
  return variants(model).map((v) => evaluateOne(v, values, opts)).reduce((best, next) => (next.pct > best.pct ? next : best));
}

/**
 * The model under each weighting the syllabus allows: its own first, then every alternative.
 * A group's fixed item weights are scaled with it, so they fill the same share of the group.
 */
function variants(model: CourseModel): CourseModel[] {
  return [
    model,
    ...(model.schemes ?? []).map((weights) => ({
      ...model,
      groups: model.groups.map((group) => {
        const weight = weights[group.id] ?? group.weight;
        if (weight === group.weight) return group;
        const by = ratio(weight, group.weight);
        return { ...group, weight, items: group.items.map((item) => (item.fixedWeight == null ? item : { ...item, fixedWeight: item.fixedWeight * by })) };
      }),
    })),
  ];
}

function evaluateOne(model: CourseModel, values: Record<string, number>, opts?: { dropFirst?: ReadonlySet<string> }): Evaluation {
  const score = scoresFor(model, values);
  const items: Record<string, ItemResult> = {};
  for (const group of model.groups) Object.assign(items, weigh(group, group.items, score, opts?.dropFirst));
  // A group with a pass minimum fails the course when its own weighted average ends below it.
  const failing = model.groups
    .filter((group) => (group.minToPass ?? 0) > 0 && !group.extraCredit)
    .filter((group) => {
      const results = group.items.map((item) => items[item.id]);
      const weight = sum(results.map((result) => result.weight));
      return weight > 0 && sum(results.map((result) => result.weight * (result.value ?? 0))) / weight < group.minToPass! - 1e-9;
    })
    .map((group) => group.name);
  // Item weights are reported as the syllabus states them, as nominalWeight() does; only the total is divided by the base.
  return { pct: ratio(100 * earned(items), baseWeight(model)), items, failing };
}

/** Where the student stands on graded work only, under whichever allowed weighting puts them highest. See "So far" above. */
export function standing(model: CourseModel): Standing {
  return variants(model).map(standingOne).reduce((best, next) => ((next.pct ?? -Infinity) > (best.pct ?? -Infinity) ? next : best));
}

function standingOne(model: CourseModel): Standing {
  // A "replace if higher" rule already counts here once both of its items are graded.
  const score = scoresFor(model, {});
  const items: Record<string, ItemResult> = {};
  let weightIn = 0;
  let pointsIn = 0;
  let extraPoints = 0;
  for (const group of model.groups) {
    const graded = weigh(group, group.items.filter((item) => item.score != null), score);
    Object.assign(items, graded);
    if (group.extraCredit) {
      extraPoints += earned(graded);
    } else {
      weightIn += sum(Object.values(graded).map((result) => result.weight));
      pointsIn += earned(graded);
    }
  }
  const base = baseWeight(model);
  const pct = weightIn > 0 ? (100 * pointsIn) / weightIn + ratio(100 * extraPoints, base) : null;
  return { pct, letter: pct == null ? null : letterFor(model.cutoffs, pct), weightIn: ratio(100 * weightIn, base), items };
}

/** What the course grade is out of: the summed weight of the groups that are not extra credit. */
function baseWeight(model: CourseModel): number {
  return sum(model.groups.filter((group) => !group.extraCredit).map((group) => group.weight));
}

/** Course points earned by a set of results: Σ weight × score / 100. */
function earned(items: Record<string, ItemResult>): number {
  return sum(Object.values(items).map((result) => (result.weight * (result.value ?? 0)) / 100));
}

/** The score each item counts with: its grade, or the value given for it (0 without a usable one), after "replace if higher". */
function scoresFor(model: CourseModel, values: Record<string, number>): Score {
  const own: Score = (item) => item.score ?? (Number.isFinite(values[item.id]) ? values[item.id] : 0);
  const byId = new Map(model.groups.flatMap((group) => group.items).map((item) => [item.id, item]));
  const raised = new Map<string, number>();
  for (const rule of (model as BuiltModel).replacements ?? []) {
    const target = byId.get(rule.target);
    const source = byId.get(rule.with);
    // The replacing item's own score is used, not one it was itself raised to: the syllabus names that item's grade.
    if (target && source) raised.set(target.id, Math.max(raised.get(target.id) ?? own(target), own(source)));
  }
  return (item) => raised.get(item.id) ?? own(item);
}

/** What the group's non-fixed items share: the group weight less its fixed weights. */
function sharedWeight(group: ModelGroup): number {
  return Math.max(0, group.weight - sum(group.items.map((item) => item.fixedWeight ?? 0)));
}

/** A non-fixed item's size when the group weight is shared out: 1 each, or its points in mode 'points'. */
function shareSize(group: ModelGroup): (item: ModelItem) => number {
  if (group.mode !== 'points') return () => 1;
  const known = group.items.flatMap((item) => (item.pointsMax == null ? [] : [item.pointsMax]));
  const mean = known.length > 0 ? sum(known) / known.length : 1;
  const size = (item: ModelItem): number => item.pointsMax ?? mean;
  // Points that are all 0 say nothing about what the items are worth, and would leave the group's weight with no one.
  return sum(group.items.filter((item) => item.fixedWeight == null).map(size)) > 0 ? size : () => 1;
}

/** How many of `count` non-fixed items the group drops. Never the last one: its share of the group weight would vanish. */
function dropCount(group: ModelGroup, count: number): number {
  // "Only the best N count" drops whatever there is past N, so it drops nothing until more than N are in.
  const best = Math.floor(group.keepBest ?? 0);
  const drop = Math.max(Math.floor(group.dropLowest), best > 0 ? count - best : 0);
  return Math.max(0, Math.min(drop, count - 1));
}

/**
 * Ids of the `count` items to drop: those whose removal leaves the size-weighted mean of the rest highest.
 * With equal sizes these are the lowest scores; by points, dropping the lowest percent instead could make the
 * grade fall when a score rises. On a tie, `dropFirst` items go before others, then the later item goes first.
 */
function lowest(items: ModelItem[], count: number, score: Score, size: (item: ModelItem) => number, dropFirst?: ReadonlySet<string>): Set<string> {
  const rank = (item: ModelItem): number => (dropFirst?.has(item.id) ? 0 : 1);
  const mean = (list: ModelItem[]): number => ratio(sum(list.map((item) => size(item) * score(item))), sum(list.map(size)));
  // Dinkelbach's iteration: drop the items that add least above the mean so far, until the mean of the rest stops rising.
  let bar = mean(items);
  for (;;) {
    const gain = (item: ModelItem): number => size(item) * (score(item) - bar);
    const order = items
      .map((item, index) => ({ item, index }))
      .sort((a, b) => gain(a.item) - gain(b.item) || rank(a.item) - rank(b.item) || b.index - a.index);
    const dropped = new Set(order.slice(0, count).map(({ item }) => item.id));
    const next = mean(items.filter((item) => !dropped.has(item.id)));
    if (!(next > bar)) return dropped;
    bar = next;
  }
}

/**
 * Weighs `items`: all of a group's (evaluate) or only its graded ones (standing). Fixed items keep
 * their weight. The rest hold their no-drop share of the group between them, and after the lowest
 * are dropped that share is split among the ones that remain, so the result sums to the same weight.
 */
function weigh(group: ModelGroup, items: ModelItem[], given: Score, dropFirst?: ReadonlySet<string>): Record<string, ItemResult> {
  const score: Score = group.cap ? (item) => Math.min(given(item), 100) : given;
  const size = shareSize(group);
  const sharing = (list: ModelItem[]): ModelItem[] => list.filter((item) => item.fixedWeight == null);
  const totalSize = (list: ModelItem[]): number => sum(sharing(list).map(size));
  const pool = sharedWeight(group) * ratio(totalSize(items), totalSize(group.items));
  // An item worth 0 points carries nothing, so dropping it would spend the drop on nothing.
  const droppable = sharing(items).filter((item) => size(item) > 0);
  const dropped = lowest(droppable, dropCount(group, droppable.length), score, size, dropFirst);
  const keptSize = totalSize(items.filter((item) => !dropped.has(item.id)));
  const results: Record<string, ItemResult> = {};
  for (const item of items) {
    const isDropped = dropped.has(item.id);
    const weight = item.fixedWeight ?? (isDropped ? 0 : pool * ratio(size(item), keptSize));
    results[item.id] = { value: score(item), weight, dropped: isDropped };
  }
  return results;
}

/**
 * The score every unlocked remaining item needs for the course grade to reach
 * `targetPct`. Returns null when there are no unlocked remaining items.
 * Monotone search over evaluate(); exact to 1e-6.
 */
export function needed(model: CourseModel, targetPct: number, locked: Record<string, number>): number | null {
  // hasOwn, not `in`: an item whose key happens to be "constructor" is not locked.
  const open = tandemItems(model).filter((item) => !Object.hasOwn(locked, item.id));
  if (open.length === 0) return null;
  // The same tie-break the table uses, so the score shown is the score that reaches the target.
  const dropFirst = new Set(open.map((item) => item.id));
  const gradeAt = (score: number): number => {
    const values = { ...locked };
    for (const item of open) values[item.id] = score;
    return evaluate(model, values, { dropFirst }).pct;
  };

  // Widen the bracket until it holds the answer. Past a billion percent no score makes a difference:
  // the open items carry no weight (out of reach: Infinity) or are dropped whatever they score (safe: -Infinity).
  let lo = 0;
  let hi = 100;
  for (let step = 100; gradeAt(hi) < targetPct; step *= 2) {
    if (step > 1e9) return Infinity;
    lo = hi;
    hi += step;
  }
  for (let step = 100; gradeAt(lo) >= targetPct; step *= 2) {
    if (step > 1e9) return -Infinity;
    hi = lo;
    lo -= step;
  }
  // Bisect well inside ceilPct's 1e-6 guard; the pass limit stops a bracket too large for that precision.
  for (let pass = 0; pass < 100 && hi - lo > 1e-9; pass++) {
    const mid = (lo + hi) / 2;
    if (gradeAt(mid) >= targetPct) hi = mid;
    else lo = mid;
  }
  return hi;
}

/** Remaining items that follow the target slider: not graded, not extra credit. In table order. */
export function tandemItems(model: CourseModel): ModelItem[] {
  return remainingItems(model).filter((item) => !item.extraCredit);
}

/** Every remaining item (including extra credit), in table order. */
export function remainingItems(model: CourseModel): ModelItem[] {
  return model.groups.flatMap((group) => group.items.filter((item) => item.score == null));
}

/**
 * The weight an item carries when it counts, in percent of the course grade,
 * for display in the table and the home banner. For a drop-lowest group this is
 * W / (N − k): six problem sets sharing 5% with one dropped each show 1.
 */
export function nominalWeight(model: CourseModel, itemId: string): number {
  for (const group of model.groups) {
    const item = group.items.find((candidate) => candidate.id === itemId);
    if (!item) continue;
    if (item.fixedWeight != null) return item.fixedWeight;
    const size = shareSize(group);
    const sharing = group.items.filter((candidate) => candidate.fixedWeight == null && size(candidate) > 0);
    const counted = sharing.length - dropCount(group, sharing.length);
    // The item's no-drop share scaled up for the dropped ones: exactly W / (N − k) when shares are equal, the average case by points.
    return sharedWeight(group) * ratio(size(item) * sharing.length, sum(sharing.map(size)) * counted);
  }
  // An uncounted or unknown item carries nothing.
  return 0;
}

/** Letter for a percent under the given cutoffs; "F" below the lowest cutoff. */
export function letterFor(cutoffs: Cutoff[], pct: number): string {
  let best: Cutoff = { letter: 'F', min: -Infinity };
  // The 1e-9 keeps a grade that sits exactly on a cutoff from losing its letter to float noise.
  for (const cutoff of cutoffs) if (pct >= cutoff.min - 1e-9 && cutoff.min > best.min) best = cutoff;
  return best.letter;
}

/** Lowest and highest course grade still possible (remaining items at 0 and at 100). */
export function range(model: CourseModel): { min: number; max: number } {
  const full = Object.fromEntries(remainingItems(model).map((item) => [item.id, 100]));
  return { min: evaluate(model, {}).pct, max: evaluate(model, full).pct };
}

/**
 * Rounds a required score UP to a whole percent (D3 rounding rule): 89.4 → 90.
 * Guards against float noise so that 90.0000001 stays 90.
 */
export function ceilPct(value: number): number {
  return Math.ceil(value - 1e-6);
}
