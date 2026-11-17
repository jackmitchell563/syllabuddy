/**
 * Persistent state. Only the background (and the extension's own pages) can read this storage area;
 * content scripts are shut out on purpose because the API key lives here (see index.ts).
 */
import { DEFAULT_SETTINGS, type CourseRef, type CourseState, type ProviderId, type ScanStep, type Settings } from '../shared/types';
import { PROVIDERS } from '../shared/providers';
import type { ModelSettings } from '../ai';

interface StoredSettings {
  enabled: boolean;
  consent: boolean;
  homeBanner: boolean;
  hideWelcome: boolean;
  provider: ProviderId;
  baseUrl: string;
  /** The student's chosen model, remembered per provider. */
  models: Partial<Record<ProviderId, string>>;
  keys: Partial<Record<ProviderId, string>>;
}

/** A course as stored: the public state plus what content scripts never see. */
export interface StoredCourse extends CourseState {
  /** Syllabus text, one string per page. Kept for the text line; never broadcast. */
  pages: string[];
  /** Hash of the announcement list the model last looked at. */
  announcementsHash: string | null;
}

const SETTINGS = 'settings';
const courseKey = (ou: string) => `course:${ou}`;

const DEFAULT_STORED: StoredSettings = {
  enabled: DEFAULT_SETTINGS.enabled,
  consent: DEFAULT_SETTINGS.consent,
  homeBanner: DEFAULT_SETTINGS.homeBanner,
  hideWelcome: DEFAULT_SETTINGS.hideWelcome,
  provider: DEFAULT_SETTINGS.provider,
  baseUrl: DEFAULT_SETTINGS.baseUrl,
  models: {},
  keys: {},
};

export async function readSettings(): Promise<StoredSettings> {
  const got = await chrome.storage.local.get(SETTINGS);
  return { ...DEFAULT_STORED, ...(got[SETTINGS] as Partial<StoredSettings> | undefined) };
}

export async function writeSettings(next: StoredSettings): Promise<void> {
  await chrome.storage.local.set({ [SETTINGS]: next });
}

/** Settings as everything outside the background sees them: no key, only whether one is saved. */
export function publicSettings(s: StoredSettings): Settings {
  return {
    enabled: s.enabled,
    consent: s.consent,
    homeBanner: s.homeBanner,
    hideWelcome: s.hideWelcome,
    provider: s.provider,
    model: s.models[s.provider] ?? '',
    baseUrl: s.baseUrl,
    hasKey: !PROVIDERS[s.provider].needsKey || !!s.keys[s.provider],
  };
}

export async function applySettingsPatch(patch: Partial<Omit<Settings, 'hasKey'>>): Promise<StoredSettings> {
  const s = await readSettings();
  const { model, ...rest } = patch;
  const next: StoredSettings = { ...s, ...rest };
  if (model !== undefined) next.models = { ...next.models, [next.provider]: model };
  await writeSettings(next);
  return next;
}

export async function saveKey(provider: ProviderId, key: string): Promise<StoredSettings> {
  const s = await readSettings();
  const keys = { ...s.keys };
  if (key.trim()) keys[provider] = key.trim();
  else delete keys[provider];
  const next = { ...s, keys };
  await writeSettings(next);
  return next;
}

/** What the AI layer needs to reach the chosen model, or null when a key is required and missing. */
export function modelSettings(s: StoredSettings): ModelSettings | null {
  const info = PROVIDERS[s.provider];
  const apiKey = s.keys[s.provider] ?? '';
  if (info.needsKey && !apiKey) return null;
  return { provider: s.provider, model: s.models[s.provider] ?? '', apiKey, baseUrl: s.baseUrl };
}

export function emptyCourse(ref: CourseRef): StoredCourse {
  return {
    ou: ref.ou,
    code: ref.code,
    title: ref.title,
    status: 'new',
    error: null,
    syllabus: null,
    policy: null,
    mapping: null,
    proposals: [],
    grades: null,
    due: [],
    dueOverrides: {},
    updatedAt: Date.now(),
    pages: [],
    announcementsHash: null,
  };
}

export async function readCourse(ou: string): Promise<StoredCourse | null> {
  const got = await chrome.storage.local.get(courseKey(ou));
  return (got[courseKey(ou)] as StoredCourse | undefined) ?? null;
}

export async function writeCourse(c: StoredCourse): Promise<void> {
  await chrome.storage.local.set({ [courseKey(c.ou)]: { ...c, updatedAt: Date.now() } });
}

export async function listCourses(): Promise<StoredCourse[]> {
  const all = await chrome.storage.local.get(null);
  return Object.entries(all)
    .filter(([k]) => k.startsWith('course:'))
    .map(([, v]) => v as StoredCourse);
}

/** Drops the fields content scripts must not receive. */
/** The scan step per course. In memory only, so a worker that died mid-scan leaves no stale step behind. */
export const scanSteps = new Map<string, ScanStep>();

export function publicCourse(c: StoredCourse): CourseState {
  const { pages: _pages, announcementsHash: _hash, ...rest } = c;
  return { ...rest, step: scanSteps.get(c.ou) ?? null };
}

// One writer per course at a time, so two messages about the same course cannot overwrite each other.
const queues = new Map<string, Promise<unknown>>();

export function withCourse<T>(ou: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(ou) ?? Promise.resolve();
  const run = prev.then(fn, fn);
  const tail = run.then(() => undefined, () => undefined);
  queues.set(ou, tail);
  void tail.then(() => { if (queues.get(ou) === tail) queues.delete(ou); });
  return run;
}
