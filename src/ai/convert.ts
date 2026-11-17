/**
 * Turns what a model returned (already schema-checked) into the app's own types.
 * Pure code: ids are made here, never by the model; anything unusable or invented is dropped.
 */
import { copy } from '../shared/copy';
import { groupsOf } from '../shared/mapping';
import { newId, parseDate } from '../shared/util';
import {
  USC_DEFAULT_SCALE,
  type AskResult,
  type Cutoff,
  type Flag,
  type GradeItem,
  type GroupBody,
  type Mapping,
  type Policy,
  type Proposal,
  type Rule,
  type RuleBody,
  type SourceRef,
} from '../shared/types';
import { AiError } from './error';
import type { AnnounceOutput, AskOutput, CompileOutput, MapOutput } from './schemas';

/** Whole number of items or dropped scores; anything else (negative, NaN) is 0. */
const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.round(n) : 0);

/** A date the app can use: YYYY-MM-DD, optionally with a time. Anything else is "no date". */
function dateOrNull(s: string): string | null {
  const t = s.trim();
  return /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/.test(t) && parseDate(t) ? t : null;
}

function sourceOf(quote: string, page: number): SourceRef | null {
  const q = quote.trim();
  return q ? { quote: q, page: Number.isFinite(page) && page >= 1 ? Math.round(page) : null } : null;
}

function cutoffsOf(raw: { letter: string; min: number }[]): Cutoff[] {
  const seen = new Set<string>();
  return raw
    .map((c) => ({ letter: c.letter.trim(), min: c.min }))
    .filter((c) => c.letter && c.letter.toUpperCase() !== 'F' && Number.isFinite(c.min))
    .sort((a, b) => b.min - a.min)
    .filter((c) => !seen.has(c.letter) && !!seen.add(c.letter));
}

/**
 * A model's doubt as a Flag. The first answer is the rule as written (or as that answer changes it).
 * A later answer that changes nothing we can express opens the editor: body null, remove false.
 */
function flagOf<O extends { label: string; remove: boolean }>(unsure: { question: string; options: O[] }, body: RuleBody, apply: (o: O) => RuleBody): Flag | null {
  const question = unsure.question.trim();
  if (!question) return null;
  const options = unsure.options
    .filter((o) => o.label.trim())
    .map((o, i) => {
      if (o.remove) return { label: o.label.trim(), body: null, remove: true };
      const changed = apply(o);
      const same = JSON.stringify(changed) === JSON.stringify(body);
      return { label: o.label.trim(), body: same && i > 0 ? null : changed, remove: false };
    });
  return { question, options };
}

/** See compileSyllabus in index.ts for the contract. */
export function toPolicy(out: CompileOutput, readAt = Date.now()): Policy {
  const meta = (quote: string, page: number) => ({ id: newId('r'), confirmed: false, origin: 'syllabus' as const, source: sourceOf(quote, page) });
  const rules: Rule[] = [];

  for (const g of out.groups) {
    const name = g.name.trim();
    if (!name || !Number.isFinite(g.weight) || g.weight < 0) continue;
    const body: GroupBody = {
      kind: 'group',
      name,
      weight: g.weight,
      extraCredit: g.extraCredit,
      count: whole(g.count) || null, // 0 from the model means "not known"
      dropLowest: whole(g.dropLowest),
      mode: g.mode,
      keepBest: whole(g.keepBest),
      cap: g.capAt100,
      minToPass: Number.isFinite(g.minToPass) && g.minToPass > 0 ? Math.min(g.minToPass, 100) : 0,
      items: g.items
        .filter((it) => it.name.trim())
        .map((it) => ({
          id: newId('i'),
          name: it.name.trim(),
          weight: Number.isFinite(it.weight) && it.weight > 0 ? it.weight : null, // 0 means "not stated"
          due: dateOrNull(it.due),
          counts: it.counts,
        })),
    };
    const flag = flagOf(g.unsure, body, (o) => ({
      ...body,
      weight: o.weight != null && Number.isFinite(o.weight) && o.weight >= 0 ? o.weight : body.weight,
      count: o.count != null ? whole(o.count) || null : body.count,
      dropLowest: o.dropLowest != null ? whole(o.dropLowest) : body.dropLowest,
      extraCredit: o.extraCredit ?? body.extraCredit,
    }));
    rules.push({ ...body, ...meta(g.quote, g.page), flag });
  }
  if (!rules.length) throw new AiError('bad-output', 'The answer has no graded group.');

  const cutoffs = cutoffsOf(out.scale.cutoffs);
  if (cutoffs.length) {
    const body = { kind: 'scale' as const, cutoffs, isDefault: false, ...(out.scale.round === 'none' ? {} : { round: out.scale.round }) };
    rules.push({ ...body, ...meta(out.scale.quote, out.scale.page), flag: flagOf(out.scale.unsure, body, () => body) });
  }
  for (const a of out.alternatives) {
    const weights = a.weights.filter((w) => w.group.trim() && Number.isFinite(w.weight) && w.weight >= 0).map((w) => ({ group: w.group.trim(), weight: w.weight }));
    if (!weights.length) continue;
    const body = { kind: 'weights' as const, weights };
    rules.push({ ...body, ...meta(a.quote, a.page), flag: flagOf(a.unsure, body, () => body) });
  }
  for (const r of out.replacements) {
    if (!r.target.trim() || !r.with.trim()) continue;
    const body = { kind: 'replace' as const, target: r.target.trim(), with: r.with.trim(), when: r.when };
    rules.push({ ...body, ...meta(r.quote, r.page), flag: flagOf(r.unsure, body, () => body) });
  }
  for (const n of out.notes) {
    if (!n.text.trim()) continue;
    const body = { kind: 'note' as const, category: n.category, text: n.text.trim() };
    rules.push({ ...body, ...meta(n.quote, n.page), flag: flagOf(n.unsure, body, () => body) });
  }
  if (!cutoffs.length) {
    rules.push({ kind: 'scale', cutoffs: USC_DEFAULT_SCALE.map((c) => ({ ...c })), isDefault: true, id: newId('r'), confirmed: false, origin: 'default', source: null, flag: null });
  }

  return { rules, courseTitle: out.courseTitle.trim() || null, term: out.term.trim() || null, readAt };
}

/** Keeps only gradebook keys, group ids and item ids that exist. See mapItems in index.ts. */
export function toAssignments(
  out: MapOutput,
  policy: Policy,
  items: GradeItem[],
): { assign: Mapping['assign']; suggested: Record<string, { name: string; itemId: string | null }[]> } {
  const groups = new Map(groupsOf(policy).map((g) => [g.id, new Set(g.items.map((it) => it.id))]));
  const keys = new Set(items.map((i) => i.key));
  const itemIn = (groupId: string, itemId: string | null) => (itemId && groups.get(groupId)!.has(itemId) ? itemId : null);

  const assign: Mapping['assign'] = {};
  for (const a of out.assign) {
    if (!keys.has(a.key)) continue;
    const groupId = a.groupId && groups.has(a.groupId) ? a.groupId : null;
    assign[a.key] = { groupId, itemId: groupId ? itemIn(groupId, a.itemId) : null };
  }
  const suggested: Record<string, { name: string; itemId: string | null }[]> = {};
  for (const m of out.missing) {
    if (!groups.has(m.groupId)) continue;
    const named = m.items.filter((it) => it.name.trim()).map((it) => ({ name: it.name.trim(), itemId: itemIn(m.groupId, it.itemId) }));
    if (named.length) suggested[m.groupId] = [...(suggested[m.groupId] ?? []), ...named];
  }
  return { assign, suggested };
}

const UNCLEAR: AskResult = { kind: 'unclear', sets: [], target: null, answer: copy.askUnclear, quote: null, page: null };

/**
 * The model never sees a score, so a sentence that states the student's own standing is made up.
 * shortcut: a wording check, not understanding; replace it if answers ever need to mention standing.
 */
const CLAIMS_GRADE =
  /\b[Yy]our (?:current |overall |final |course )*(?:grade|score|average|standing) (?:is|will be|would be|comes to|works out)\b|\b[Yy]ou(?: currently| now)? (?:have|are at|'re at|are getting|would have|will have|will get|would get|will finish|would finish|will end up|would end up)(?: with)? (?:an? )?(?:[A-DF][+-]?(?![A-Za-z'])|\d{1,3}(?:\.\d+)?\s?%)/;

/** See askLine in index.ts. A scenario carries no prose at all; an answer carries no slider moves. */
export function toAskResult(out: AskOutput, remainingIds: string[]): AskResult {
  if (out.kind === 'scenario') {
    const known = new Set(remainingIds);
    const sets = out.sets
      .filter((s) => known.has(s.itemId) && Number.isFinite(s.score))
      .map((s) => ({ itemId: s.itemId, score: Math.min(100, Math.max(0, s.score)) }));
    const target = out.target != null && Number.isFinite(out.target) ? out.target : null;
    return sets.length || target != null ? { kind: 'scenario', sets, target, answer: null, quote: null, page: null } : UNCLEAR;
  }
  const answer = out.answer?.trim();
  if (out.kind !== 'answer' || !answer || CLAIMS_GRADE.test(answer)) return UNCLEAR;
  const source = sourceOf(out.quote ?? '', out.page ?? 0);
  return { kind: 'answer', sets: [], target: null, answer, quote: source?.quote ?? null, page: source?.page ?? null };
}

/** See proposeChanges in index.ts. Entries that could not be applied are dropped. */
export function toProposals(out: AnnounceOutput, policy: Policy): Proposal[] {
  const groupIds = new Set(groupsOf(policy).map((g) => g.id));
  const proposals: Proposal[] = [];
  for (const c of out.changes) {
    const text = c.text.trim();
    if (!text) continue;
    const base = { id: newId('p'), text, quote: c.quote.trim(), announcedAt: c.announcedAt?.trim() || null, status: 'open' as const };
    if (c.kind === 'due') {
      const itemName = c.itemName?.trim();
      const due = dateOrNull(c.due ?? '');
      if (itemName && due) proposals.push({ ...base, kind: 'due', itemName, due, groupId: null, count: null });
    } else if (c.kind === 'count') {
      const ok = c.groupId != null && groupIds.has(c.groupId) && c.count != null && Number.isFinite(c.count) && c.count >= 0;
      if (ok) proposals.push({ ...base, kind: 'count', groupId: c.groupId, count: Math.round(c.count!), itemName: null, due: null });
    } else {
      proposals.push({ ...base, kind: 'note', itemName: null, groupId: null, due: null, count: null });
    }
  }
  return proposals;
}
