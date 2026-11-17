/**
 * Message protocol between content scripts / popup / options and the background.
 * The background owns storage and every AI call. Content scripts own the page and
 * every request to Brightspace (same origin, the student's own session).
 *
 * Every request gets a Reply. Errors are values, never thrown across the boundary.
 */
import type {
  Announcement,
  AppError,
  AskResult,
  CourseRef,
  CourseState,
  DueItem,
  GradeItem,
  GradesSnapshot,
  ProviderId,
  RuleBody,
  ScanStep,
  Settings,
} from './types';

export type Reply<T> = { ok: true; data: T } | { ok: false; error: AppError };

/** A syllabus as the content script extracted it. Text only unless the file had none. */
export interface SyllabusPayload {
  fileName: string;
  source: 'content' | 'upload';
  /** One string per page, in order. Empty strings for pages with no text. */
  pages: string[];
  /** Data URLs (image/jpeg) of the pages, only when the file has no usable text. */
  images: string[];
}

export type Request =
  // settings
  | { type: 'settings.get' }
  | { type: 'settings.set'; patch: Partial<Omit<Settings, 'hasKey'>> }
  | { type: 'settings.setKey'; provider: ProviderId; key: string }
  /** Checks the saved key by asking the provider for its model list. */
  | { type: 'provider.check' }
  | { type: 'options.open' }
  // courses
  | { type: 'course.get'; ou: string }
  | { type: 'course.list' }
  /** Registers a course and stores what the page knows about it. Never calls the model. */
  | { type: 'course.sync'; course: CourseRef; grades?: GradesSnapshot; due?: DueItem[]; status?: CourseState['status']; step?: ScanStep; error?: AppError | null }
  /** The model reads the syllabus and writes the rules. Replaces any existing policy. */
  | { type: 'course.compile'; course: CourseRef; syllabus: SyllabusPayload }
  /** Maps Brightspace items to syllabus items. Calls the model only when the item list changed. */
  | { type: 'course.map'; ou: string; items: GradeItem[] }
  /** Looks for rule or date changes in announcements. Calls the model only when the list changed. */
  | { type: 'course.announcements'; ou: string; items: Announcement[] }
  /** Forget this course's syllabus, rules and mapping ("Replace syllabus"). */
  | { type: 'course.reset'; ou: string }
  // rules
  | { type: 'rule.confirm'; ou: string; ruleId: string }
  /** Confirms every rule that has no open flag (D9). */
  | { type: 'rule.confirmAll'; ou: string }
  /** Saves an edited rule and marks it confirmed. */
  | { type: 'rule.update'; ou: string; ruleId: string; body: RuleBody }
  | { type: 'rule.remove'; ou: string; ruleId: string }
  /** Answers a flag with one of its options. An option with a body applies it and confirms the rule. */
  | { type: 'rule.answer'; ou: string; ruleId: string; option: number }
  | { type: 'proposal.resolve'; ou: string; id: string; accept: boolean }
  // text line
  | { type: 'ask'; ou: string; text: string; items: { id: string; name: string; group: string }[] };

export interface ProviderCheck {
  ok: boolean;
  /** Model ids the provider offers, when it can list them. */
  models: string[];
  error: AppError | null;
}

/** Response type for each request type. */
export interface Responses {
  'settings.get': Settings;
  'settings.set': Settings;
  'settings.setKey': Settings;
  'provider.check': ProviderCheck;
  'options.open': null;
  'course.get': CourseState | null;
  'course.list': CourseState[];
  'course.sync': CourseState;
  'course.compile': CourseState;
  'course.map': CourseState;
  'course.announcements': CourseState;
  'course.reset': CourseState;
  'rule.confirm': CourseState;
  'rule.confirmAll': CourseState;
  'rule.update': CourseState;
  'rule.remove': CourseState;
  'rule.answer': CourseState;
  'proposal.resolve': CourseState;
  ask: AskResult;
}

/** Pushed from the background to every Brightspace tab when something changes. */
export type Broadcast =
  | { type: 'course.changed'; state: CourseState }
  | { type: 'settings.changed'; settings: Settings };

/** Typed sendMessage for content scripts, popup and options. */
export async function send<R extends Request>(req: R): Promise<Reply<Responses[R['type']]>> {
  try {
    const reply = (await chrome.runtime.sendMessage(req)) as Reply<Responses[R['type']]> | undefined;
    if (!reply) return { ok: false, error: { code: 'unknown', message: 'The extension did not respond. Reload the page.' } };
    return reply;
  } catch {
    // The extension was reloaded or removed while this page stayed open.
    return { ok: false, error: { code: 'unknown', message: 'The extension was updated. Reload the page.' } };
  }
}
