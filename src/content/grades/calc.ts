/**
 * View state of the calculator: the target grade and which sliders are locked (CONTEXT.md D3b, D5).
 * Nothing here is stored. The numbers all come from shared/engine.ts.
 *
 * Behaviour (reference/tandem-mock.html):
 *  - moving the target moves only the unlocked items, so it stays within what they can still reach;
 *    with every item locked it first frees the one set last (the bottom one when none was);
 *  - unlocked items all sit at the one score the target needs;
 *  - an item the student moves or types is locked at that value until its handle is clicked again;
 *  - with every item locked, the caption reports the result and the target handle shows it, locked.
 * Extra-credit items never follow the target: they start at 0 and are always the student's own value.
 */
import { copy } from '../../shared/copy';
import { ceilPct, evaluate, letterFor, needed, nominalWeight, range, remainingItems, standing, tandemItems } from '../../shared/engine';
import type { CourseModel, Evaluation, ModelItem, Standing } from '../../shared/types';
import { fmtPct } from '../../shared/util';
import { createStore } from '../store';

export interface CalcState {
  model: CourseModel | null;
  /** Final grade the student is aiming for, in percent. */
  target: number;
  /** Item id → the student's own value, in percent. */
  locks: Record<string, number>;
  /** Item ids in the order the student set them, latest last. */
  recent: string[];
}

export const calc = createStore<CalcState>({ model: null, target: 0, locks: {}, recent: [] });

const AXIS_FLOOR = 50;

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** Where the target starts: the cutoff of the letter the student has now (the top letter with nothing graded). */
function initialTarget(model: CourseModel): number {
  const cuts = model.cutoffs;
  if (!cuts.length) return 90;
  const s = standing(model);
  if (s.pct == null) return cuts[0].min;
  const current = cuts.find((c) => s.pct! >= c.min);
  return (current ?? cuts[cuts.length - 1]).min;
}

/** Loads a new model. Locks survive for items that still exist; the target is kept once the student has one. */
export function setModel(model: CourseModel | null): void {
  calc.set((prev) => {
    if (!model) return { model: null, target: 0, locks: {}, recent: [] };
    const remaining = remainingItems(model);
    const ids = new Set(remaining.map((i) => i.id));
    const locks: Record<string, number> = {};
    for (const [id, v] of Object.entries(prev.locks)) if (ids.has(id)) locks[id] = v;
    // A 0 on Brightspace starts locked at 0. Only when the item is new here: one the student unlocked stays unlocked.
    const before = new Set(prev.model ? remainingItems(prev.model).map((i) => i.id) : []);
    for (const item of remaining) if (item.zero && !before.has(item.id)) locks[item.id] = 0;
    return { model, target: prev.model ? prev.target : initialTarget(model), locks, recent: prev.recent.filter((id) => ids.has(id)) };
  });
}

/** The target handle lands on a letter's cutoff when it is dragged close to one, otherwise on whole percents. */
function snap(model: CourseModel, v: number): number {
  const near = model.cutoffs.find((c) => Math.abs(c.min - v) <= 0.6);
  return near ? near.min : Math.round(v);
}

/** The locks the engine works with (untouched extra credit sits at 0), and the items that follow the target. */
function split(model: CourseModel, own: Record<string, number>): { locks: Record<string, number>; unlocked: ModelItem[] } {
  const tandem = tandemItems(model);
  const tandemIds = new Set(tandem.map((i) => i.id));
  // Extra credit is always the student's own value: 0 until they move it.
  const locks: Record<string, number> = {};
  for (const item of remainingItems(model)) {
    if (own[item.id] != null) locks[item.id] = own[item.id];
    else if (!tandemIds.has(item.id)) locks[item.id] = 0;
  }
  return { locks, unlocked: tandem.filter((i) => locks[i.id] == null) };
}

/** Course grades still possible: locked items as set, every unlocked one at 0 and at 100. */
function reachOf(model: CourseModel, locks: Record<string, number>, unlocked: ModelItem[]): { min: number; max: number } {
  const dropFirst = new Set(unlocked.map((i) => i.id));
  const finish = (score: number) => evaluate(model, { ...locks, ...Object.fromEntries(unlocked.map((i) => [i.id, score])) }, { dropFirst }).pct;
  return { min: finish(0), max: finish(100) };
}

/**
 * A new target moves only the unlocked sliders, so it is held inside what they can still reach.
 * With every slider locked nothing could follow it: the one set last is freed first, or the bottom one when none was.
 */
function retarget(prev: CalcState, own: Record<string, number>, value: number): CalcState {
  const model = prev.model!;
  const tandem = tandemItems(model);
  if (tandem.length && tandem.every((i) => own[i.id] != null)) {
    const free = [...prev.recent].reverse().find((id) => tandem.some((i) => i.id === id)) ?? tandem[tandem.length - 1].id;
    const { [free]: _gone, ...rest } = own;
    own = rest;
  }
  const { locks, unlocked } = split(model, own);
  const reach = reachOf(model, locks, unlocked);
  return { ...prev, locks: own, target: clamp(snap(model, value), reach.min, reach.max) };
}

export function setTarget(value: number): void {
  calc.set((prev) => (prev.model ? retarget(prev, prev.locks, value) : prev));
}

export function lockItem(id: string, value: number): void {
  calc.set((prev) => ({ ...prev, locks: { ...prev.locks, [id]: clamp(Math.round(value), 0, 100) }, recent: [...prev.recent.filter((x) => x !== id), id] }));
}

export function unlockItem(id: string): void {
  calc.set((prev) => {
    const { [id]: _gone, ...locks } = prev.locks;
    return { ...prev, locks };
  });
}

/** A scenario from the text line: lock the named items, and move the target if one was named. */
export function applyScenario(sets: { itemId: string; score: number }[], target: number | null): void {
  calc.set((prev) => {
    if (!prev.model) return prev;
    const locks = { ...prev.locks };
    let recent = prev.recent;
    for (const s of sets) {
      locks[s.itemId] = clamp(Math.round(s.score), 0, 100);
      recent = [...recent.filter((x) => x !== s.itemId), s.itemId];
    }
    const next = { ...prev, locks, recent };
    return target != null ? retarget(next, locks, target) : next;
  });
}

export interface RowView {
  item: ModelItem;
  locked: boolean;
  /** Where the handle sits, 0–100. */
  position: number;
  /** What the number field shows: the locked value, or the need rounded up; null when nothing is needed. */
  shown: number | null;
  /** The need is above 100: show it in the danger colour. */
  over: boolean;
}

export interface Derived {
  standing: Standing;
  axis: { min: number; max: number };
  /** Course grades still possible: locked items as set, every unlocked one at 0 and at 100. */
  reach: { min: number; max: number };
  ticks: { at: number; label: string }[];
  /** Where the target handle sits, and whether it shows the lock (every item locked). */
  target: number;
  targetLocked: boolean;
  caption: string;
  rows: Record<string, RowView>;
  /** The whole course evaluated with the sliders' current values. */
  evaluation: Evaluation;
  /** Nominal weight of every item, for the Weight column. */
  weights: Record<string, number>;
  /** Graded or locked items that the current values drop. Unlocked sliders are never shown as dropped. */
  dropped: Set<string>;
  hasRemaining: boolean;
}

let cache: { state: CalcState; derived: Derived } | null = null;

/** Everything the card and the table rows need, computed once per state. */
export function derive(state: CalcState): Derived | null {
  const model = state.model;
  if (!model) return null;
  if (cache?.state === state) return cache.derived;

  const remaining = remainingItems(model);
  const tandem = tandemItems(model);
  const { locks, unlocked } = split(model, state.locks);
  const need = unlocked.length ? needed(model, state.target, locks) : null;
  const needShown = need == null ? null : ceilPct(need);

  const values: Record<string, number> = { ...locks };
  for (const item of unlocked) values[item.id] = clamp(need ?? 0, 0, 100);
  const evaluation = evaluate(model, values, { dropFirst: new Set(unlocked.map((i) => i.id)) });

  const reach = reachOf(model, locks, unlocked);
  const r = range(model);
  const axis = { min: Math.min(AXIS_FLOOR, Math.floor((model.cutoffs[model.cutoffs.length - 1]?.min ?? 60) - 10)), max: Math.max(100, Math.ceil(r.max)) };
  const letter = (pct: number) => letterFor(model.cutoffs, pct);
  // With these scores a group ends below its pass minimum: the course is failed whatever the total.
  const finishLetter = evaluation.failing.length ? 'F' : letter(evaluation.pct);
  const grade = `${letter(state.target)} (${fmtPct(state.target)}%)`;

  let caption: string;
  let target = state.target;
  let targetLocked = false;
  if (!remaining.length) {
    caption = copy.capNothingLeft(fmtPct(evaluation.pct), finishLetter);
    target = evaluation.pct;
    targetLocked = true;
  } else if (!unlocked.length) {
    caption = copy.capFinish(fmtPct(evaluation.pct), finishLetter);
    target = evaluation.pct;
    targetLocked = true;
  } else if (needShown! > 100) {
    caption = copy.capOutOfReach(grade);
  } else if (needShown! <= 0) {
    caption = copy.capSafe(grade);
  } else {
    const someLocked = tandem.length > unlocked.length;
    caption = someLocked ? copy.capNeedsUnlocked(grade, needShown!) : copy.capNeedsAll(grade, needShown!);
  }

  const rows: Record<string, RowView> = {};
  for (const item of remaining) {
    const locked = locks[item.id] != null;
    rows[item.id] = locked
      ? { item, locked: true, position: locks[item.id], shown: locks[item.id], over: false }
      : { item, locked: false, position: clamp(needShown ?? 0, 0, 100), shown: needShown != null && needShown > 0 ? needShown : null, over: (needShown ?? 0) > 100 };
  }

  const weights: Record<string, number> = {};
  const dropped = new Set<string>();
  for (const g of model.groups) {
    for (const item of g.items) {
      weights[item.id] = nominalWeight(model, item.id);
      const isSlider = item.score == null;
      if (evaluation.items[item.id]?.dropped && (!isSlider || rows[item.id]?.locked)) dropped.add(item.id);
    }
  }

  const derived: Derived = {
    standing: standing(model),
    axis,
    reach,
    ticks: model.cutoffs.filter((c) => c.min >= axis.min && c.min <= axis.max).map((c) => ({ at: c.min, label: c.letter })),
    target: clamp(target, axis.min, axis.max),
    targetLocked,
    caption,
    rows,
    evaluation,
    weights,
    dropped,
    hasRemaining: remaining.length > 0,
  };
  cache = { state, derived };
  return derived;
}
