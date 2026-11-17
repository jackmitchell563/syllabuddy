/**
 * Turns a rule into the one-line sentence shown in the rules list.
 * Deterministic: the model never writes this text, so it always matches what the engine computes.
 */
import { copy, noteKindLabel } from './copy';
import { fmtWeight } from './util';
import type { RuleBody } from './types';

export function describeRule(rule: RuleBody): string {
  switch (rule.kind) {
    case 'group': {
      if (rule.extraCredit) return `${rule.name} · up to ${fmtWeight(rule.weight)}% ${copy.extraCredit}`;
      const parts: string[] = [];
      const n = rule.count ?? (rule.items.filter((i) => i.counts).length || null);
      const fixed = rule.items.filter((i) => i.counts && i.weight != null);
      if (fixed.length > 1 && fixed.every((i) => i.weight === fixed[0].weight) && fixed.length === (n ?? fixed.length)) {
        parts.push(`${fixed.length} at ${fmtWeight(fixed[0].weight!)}% each`);
      } else if (fixed.length > 1) {
        parts.push(fixed.map((i) => `${i.name} ${fmtWeight(i.weight!)}%`).join(', '));
      } else if (n && n > 1) {
        const counted = n - rule.dropLowest;
        if (rule.mode === 'points') parts.push(`${n} items, weighted by points`);
        else if (counted > 0) parts.push(`${n} at ${fmtWeight(rule.weight / counted)}% each`);
      }
      if (rule.dropLowest > 0) parts.push(copy.lowestDropped(rule.dropLowest));
      if (rule.keepBest) parts.push(copy.bestCount(rule.keepBest));
      if (rule.cap) parts.push(copy.capped);
      if (rule.minToPass) parts.push(copy.minToPass(fmtWeight(rule.minToPass)));
      return `${rule.name} · ${fmtWeight(rule.weight)}%${parts.length ? ', ' + parts.join(', ') : ''}`;
    }
    case 'scale': {
      const top = [...rule.cutoffs].sort((a, b) => b.min - a.min)[0];
      const head = top ? `${top.letter} starts at ${fmtWeight(top.min)}` : 'Letter grades';
      const rounded = rule.round ? `, ${copy.rounded(rule.round)}` : '';
      return rule.isDefault ? `${head}${rounded} · ${copy.defaultScale}` : head + rounded;
    }
    case 'replace':
      return `${rule.with} replaces ${rule.target} ${rule.when === 'higher' ? copy.replaceIfHigher : copy.replaceIfExcused}`;
    case 'note':
      return rule.text || noteKindLabel[rule.category];
    case 'weights':
      return `${copy.altWeights}: ${rule.weights.map((w) => `${w.group} ${fmtWeight(w.weight)}%`).join(', ')} · ${copy.altWeightsBest}`;
  }
}

/** Short label for the kind of rule, used in the editor. */
export function ruleKindLabel(rule: RuleBody): string {
  switch (rule.kind) {
    case 'group': return rule.extraCredit ? 'Extra credit' : 'Graded group';
    case 'scale': return 'Letter grades';
    case 'replace': return 'Score replacement';
    case 'note': return noteKindLabel[rule.category];
    case 'weights': return copy.altWeights;
  }
}
