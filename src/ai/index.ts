/**
 * The AI layer's public surface. The background calls only these.
 * Every function throws AiError (never anything else) so the caller can turn it into an AppError.
 * No function here receives a score.
 */
import type { Announcement, AskResult, GradeItem, Mapping, Policy, ProviderId, Proposal } from '../shared/types';
import { toAskResult, toAssignments, toPolicy, toProposals } from './convert';
import { AiError } from './error';
import { announceInput, askInput, mapInput } from './inputs';
import { ANNOUNCE_SYSTEM, ASK_SYSTEM, COMPILE_IMAGES_PROMPT, COMPILE_SYSTEM, MAP_SYSTEM, announcePrompt, askPrompt, compilePrompt, mapPrompt, termSentence } from './prompts';
import { runStructured } from './run';
import { announceSchema, askSchema, compileSchema, mapSchema } from './schemas';

export { AiError };
export { checkProvider } from './check';

/** Everything needed to reach a model. Only the background ever holds this. */
export interface ModelSettings {
  provider: ProviderId;
  /** Empty string means "use the provider's default model". */
  model: string;
  /** Empty for 'local'. */
  apiKey: string;
  /** Used by 'local' only. */
  baseUrl: string;
}

/** Output caps, thinking included (models-notes section 6). A long syllabus yields about 3,000 tokens of rules. */
const MAX_TOKENS = { compile: 16_000, small: 4_000 };

/** Runs conversion code so that a result we cannot use is 'bad-output' like any other. */
function usable<T>(fn: () => T): T {
  try {
    return fn();
  } catch (e) {
    throw e instanceof AiError ? e : new AiError('bad-output', e instanceof Error ? e.message : String(e));
  }
}

/**
 * Reads a syllabus and returns the rules, all unconfirmed.
 * - Uses `pages` (text) when any page has usable text; otherwise `images`.
 * - `context.term` is the term Brightspace knows for the course ("Fall 2026"); dates take their year from it.
 * - Validates the model's output, normalises it (ids, defaults, weights as numbers, cutoffs sorted),
 *   drops rules that are unusable (a group with no name or weight), keeps each rule's quote and page,
 *   and turns each `unsure` into a Flag whose options carry complete rule bodies.
 * - When the syllabus gives no letter scale, appends a scale rule with USC_DEFAULT_SCALE,
 *   origin 'default', isDefault true (it still needs confirming).
 * - Throws AiError('bad-output') when the result has no group rule at all.
 */
export async function compileSyllabus(
  s: ModelSettings,
  syllabus: { pages: string[]; images: string[] },
  context?: { term?: string | null; /** Called when the answer starts arriving, and again when its last section does. */ onStep?: (step: 'outlining' | 'finalizing') => void },
): Promise<Policy> {
  const hasText = syllabus.pages.some((p) => p.trim());
  if (!hasText && !syllabus.images.length) throw new AiError('unreadable');
  let step = '';
  const out = await runStructured({
    settings: s,
    system: COMPILE_SYSTEM,
    prompt: hasText ? compilePrompt(syllabus.pages, context?.term) : COMPILE_IMAGES_PROMPT + termSentence(context?.term),
    images: hasText ? undefined : syllabus.images,
    schema: compileSchema,
    maxOutputTokens: MAX_TOKENS.compile,
    // Speed over depth for the syllabus read. Remove this line to let the model think again.
    noThinking: true,
    // `notes` is the schema's last key: once the model is writing it, the answer is nearly done.
    onText: (soFar) => {
      const next = soFar.includes('"notes"') ? 'finalizing' : 'outlining';
      if (next !== step) context?.onStep?.((step = next));
    },
  });
  const policy = usable(() => toPolicy(out));
  return { ...policy, term: policy.term ?? (context?.term?.trim() || null) };
}

/**
 * Asks the model which syllabus group (and named item) each Brightspace item belongs to, and how the
 * items a group still expects should be named. Keys and ids the model invents are discarded.
 * The caller turns this into a Mapping with reconcile() from shared/mapping.ts, which also decides
 * every count; with no key or on failure the caller uses fallbackMapping() instead.
 */
export async function mapItems(
  s: ModelSettings,
  policy: Policy,
  items: GradeItem[],
): Promise<{ assign: Mapping['assign']; suggested: Record<string, { name: string; itemId: string | null }[]> }> {
  const out = await runStructured({ settings: s, system: MAP_SYSTEM, prompt: mapPrompt(mapInput(policy, items)), schema: mapSchema, maxOutputTokens: MAX_TOKENS.small });
  return usable(() => toAssignments(out, policy, items));
}

/** The text line (D11). `remaining` are the slider rows; `pages` is the stored syllabus text. */
export async function askLine(
  s: ModelSettings,
  input: { text: string; policy: Policy; remaining: { id: string; name: string; group: string }[]; pages: string[] },
): Promise<AskResult> {
  const out = await runStructured({ settings: s, system: ASK_SYSTEM, prompt: askPrompt(askInput(input)), schema: askSchema, maxOutputTokens: MAX_TOKENS.small });
  return usable(() => toAskResult(out, input.remaining.map((r) => r.id)));
}

/** Looks for grading or due-date changes in announcements (D14). Returns open proposals; may be empty. */
export async function proposeChanges(
  s: ModelSettings,
  input: { today: string; policy: Policy; upcoming: { name: string; group: string; due: string | null }[]; announcements: Announcement[] },
): Promise<Proposal[]> {
  if (!input.announcements.length) return [];
  const out = await runStructured({ settings: s, system: ANNOUNCE_SYSTEM, prompt: announcePrompt(announceInput(input)), schema: announceSchema, maxOutputTokens: MAX_TOKENS.small });
  return usable(() => toProposals(out, input.policy));
}
