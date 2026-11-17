/**
 * Builds what each task tells the model, from the app's own data.
 * Every field is picked by name, so nothing else an object carries can ride along: a GradeItem holds
 * scores, and scores never reach a model (CONTEXT.md T7). test/unit/ai.privacy.test.ts holds this.
 */
import { describeRule } from '../shared/describe';
import { groupsOf } from '../shared/mapping';
import { USC_DEFAULT_SCALE, type Announcement, type GradeItem, type Policy } from '../shared/types';
import type { AnnounceInput, AskInput, MapInput } from './prompts';

export function mapInput(policy: Policy, items: GradeItem[]): MapInput {
  return {
    term: policy.term,
    groups: groupsOf(policy).map((g) => ({
      id: g.id,
      name: g.name,
      count: g.count,
      items: g.items.filter((it) => it.counts).map((it) => ({ id: it.id, name: it.name })),
    })),
    gradebook: items.map((i) => ({ key: i.key, name: i.name, category: i.category })),
  };
}

export function askInput(input: { text: string; policy: Policy; remaining: { id: string; name: string; group: string }[]; pages: string[] }): AskInput {
  const scale = input.policy.rules.find((r) => r.kind === 'scale');
  return {
    text: input.text,
    rules: input.policy.rules.map(describeRule),
    cutoffs: (scale?.cutoffs.length ? scale.cutoffs : USC_DEFAULT_SCALE).map((c) => ({ letter: c.letter, min: c.min })),
    remaining: input.remaining.map((r) => ({ id: r.id, name: r.name, group: r.group })),
    pages: input.pages,
  };
}

export function announceInput(input: {
  today: string;
  policy: Policy;
  upcoming: { name: string; group: string; due: string | null }[];
  announcements: Announcement[];
}): AnnounceInput {
  return {
    today: input.today,
    groups: groupsOf(input.policy).map((g) => ({ id: g.id, name: g.name, count: g.count })),
    upcoming: input.upcoming.map((u) => ({ name: u.name, group: u.group, due: u.due })),
    announcements: input.announcements.map((a) => ({ postedAt: a.postedAt, title: a.title, text: a.text })),
  };
}
