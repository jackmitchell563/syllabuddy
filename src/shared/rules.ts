/**
 * Operations on a policy. Pure: each returns a new policy and leaves its input untouched.
 * The background applies these in response to rule.* messages.
 */
import { newId, normName } from './util';
import type { NoteRule, Policy, Proposal, Rule, RuleBody } from './types';

function replace(policy: Policy, id: string, fn: (rule: Rule) => Rule | null): Policy {
  const rules: Rule[] = [];
  for (const r of policy.rules) {
    if (r.id !== id) { rules.push(r); continue; }
    const next = fn(r);
    if (next) rules.push(next);
  }
  return { ...policy, rules };
}

/** Rules still waiting on the student: unconfirmed, or carrying an unanswered flag. */
export function pending(policy: Policy): Rule[] {
  return policy.rules.filter((r) => !r.confirmed || r.flag);
}

export function flagged(policy: Policy): Rule[] {
  return policy.rules.filter((r) => r.flag);
}

/** True when every rule is confirmed and no flag is open. */
export function isConfirmed(policy: Policy): boolean {
  return pending(policy).length === 0;
}

/** Confirms one rule. A flagged rule cannot be confirmed this way; it needs its answer (D9). */
export function confirmRule(policy: Policy, id: string): Policy {
  return replace(policy, id, (r) => (r.flag ? r : { ...r, confirmed: true }));
}

/** Confirms every rule that has no open flag. Flagged rules are left for the student (D9). */
export function confirmAll(policy: Policy): Policy {
  return { ...policy, rules: policy.rules.map((r) => (r.flag ? r : { ...r, confirmed: true })) };
}

/** Saves an edit. Editing a rule is reviewing it: it becomes confirmed and any flag is cleared. */
export function updateRule(policy: Policy, id: string, body: RuleBody): Policy {
  return replace(policy, id, (r) => ({ id: r.id, origin: r.origin, source: r.source, flag: null, confirmed: true, ...body }) as Rule);
}

export function removeRule(policy: Policy, id: string): Policy {
  return replace(policy, id, () => null);
}

/**
 * Answers a flag with one of its options.
 * - an option with a body applies it and confirms the rule;
 * - an option marked `remove` deletes the rule;
 * - an option with neither leaves the rule as it is (the UI opens the editor).
 */
export function answerFlag(policy: Policy, id: string, option: number): Policy {
  return replace(policy, id, (r) => {
    const choice = r.flag?.options[option];
    if (!choice) return r;
    if (choice.remove) return null;
    if (!choice.body) return r;
    return { id: r.id, origin: r.origin, source: r.source, flag: null, confirmed: true, ...choice.body } as Rule;
  });
}

/**
 * Applies an accepted proposal from an announcement.
 * - 'count' changes the group's item count;
 * - 'due' sets the date on a named policy item when one matches; otherwise the caller keeps the
 *   date in the course's own due-date overrides (returned as `due`);
 * - 'note' adds a confirmed note rule so the change stays visible in the rules list.
 */
export function applyProposal(policy: Policy, p: Proposal): { policy: Policy; due: { name: string; due: string } | null } {
  if (p.kind === 'count' && p.groupId && p.count != null) {
    return {
      policy: replace(policy, p.groupId, (r) => (r.kind === 'group' ? { ...r, count: p.count } : r)),
      due: null,
    };
  }
  if (p.kind === 'due' && p.itemName && p.due) {
    const want = normName(p.itemName);
    let matched = false;
    const rules = policy.rules.map((r) => {
      if (r.kind !== 'group') return r;
      const items = r.items.map((it) => {
        if (normName(it.name) !== want) return it;
        matched = true;
        return { ...it, due: p.due };
      });
      return matched ? { ...r, items } : r;
    });
    return { policy: matched ? { ...policy, rules } : policy, due: { name: p.itemName, due: p.due } };
  }
  if (p.kind === 'note') {
    const note: NoteRule = {
      id: newId('r'),
      kind: 'note',
      category: 'other',
      text: p.text,
      confirmed: true,
      origin: 'announcement',
      source: { quote: p.quote, page: null },
      flag: null,
    };
    return { policy: { ...policy, rules: [...policy.rules, note] }, due: null };
  }
  return { policy, due: null };
}
