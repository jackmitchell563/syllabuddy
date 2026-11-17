/**
 * Background service worker: the one place that holds state, the API key, and the door to the model.
 * Content scripts and the extension's pages talk to it with the messages in shared/messages.ts.
 */
import './zod-setup';
import { errorText } from '../shared/copy';
import { buildModel, remainingItems } from '../shared/engine';
import { fallbackMapping, groupsOf, mappingInputHash, reconcile } from '../shared/mapping';
import type { Broadcast, Reply, Request, Responses } from '../shared/messages';
import { answerFlag, applyProposal, confirmAll, confirmRule, removeRule, updateRule } from '../shared/rules';
import type { AppError, CourseState, ErrorCode, Policy, ScanStep } from '../shared/types';
import { hash, normName, termFromTitle } from '../shared/util';
import * as ai from './runner';
import {
  applySettingsPatch,
  emptyCourse,
  listCourses,
  modelSettings,
  publicCourse,
  publicSettings,
  readCourse,
  readSettings,
  saveKey,
  scanSteps,
  withCourse,
  writeCourse,
  type StoredCourse,
} from './store';

const BRIGHTSPACE = 'https://brightspace.usc.edu/*';

// The key lives in storage.local. Closing that area to content scripts keeps it out of web pages.
void chrome.storage.local.setAccessLevel?.({ accessLevel: 'TRUSTED_CONTEXTS' });

function appError(code: ErrorCode): AppError {
  return { code, message: errorText[code] };
}

function toAppError(e: unknown): AppError {
  const code = (e as { code?: ErrorCode } | null)?.code;
  if (code && code in errorText) return appError(code);
  console.warn('[Syllabuddy]', e);
  return appError('unknown');
}

async function broadcast(msg: Broadcast): Promise<void> {
  const tabs = await chrome.tabs.query({ url: BRIGHTSPACE }).catch(() => []);
  for (const t of tabs) if (t.id != null) chrome.tabs.sendMessage(t.id, msg).catch(() => undefined);
  // The popup and the settings page listen too.
  chrome.runtime.sendMessage(msg).catch(() => undefined);
}

async function save(c: StoredCourse): Promise<CourseState> {
  await writeCourse(c);
  const state = publicCourse(c);
  void broadcast({ type: 'course.changed', state });
  return state;
}

/** Keeps the mapping in step with the rules after an edit, without calling the model. */
function remap(c: StoredCourse): StoredCourse {
  if (!c.policy || !c.grades) return c;
  const items = c.grades.items;
  const mapping = c.mapping ? reconcile(c.policy, items, c.mapping.assign, c.mapping.by) : fallbackMapping(c.policy, items);
  // An edit that changes the groups invalidates the model's mapping: ask again next time.
  const stale = c.mapping && c.mapping.inputHash !== mappingInputHash(c.policy, items);
  return { ...c, mapping: stale ? { ...mapping, by: 'fallback' } : mapping };
}

// One model call per (task, course) at a time: a home tab and a grades tab must not both pay for it.
const jobs = new Map<string, Promise<unknown>>();
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const running = jobs.get(key) as Promise<T> | undefined;
  if (running) return running;
  const p = fn().finally(() => jobs.delete(key));
  jobs.set(key, p);
  return p;
}

/** Chrome stops an idle worker after 30 s. A model call can take longer, so tick while one runs. */
async function keepAwake<T>(fn: () => Promise<T>): Promise<T> {
  const timer = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => undefined), 20_000);
  try {
    return await fn();
  } finally {
    clearInterval(timer);
  }
}

/** Moves a running scan to its next step and tells the pages, without a storage write. */
async function setStep(ou: string, step: ScanStep): Promise<void> {
  scanSteps.set(ou, step);
  const c = await readCourse(ou);
  if (c) void broadcast({ type: 'course.changed', state: publicCourse(c) });
}

async function editPolicy(ou: string, fn: (p: Policy) => Policy): Promise<CourseState> {
  return withCourse(ou, async () => {
    const c = await readCourse(ou);
    if (!c?.policy) throw appError('unknown');
    return save(remap({ ...c, policy: fn(c.policy) }));
  });
}

type Handlers = { [K in Request['type']]: (req: Extract<Request, { type: K }>) => Promise<Responses[K]> };

const handlers: Handlers = {
  'settings.get': async () => publicSettings(await readSettings()),

  'settings.set': async ({ patch }) => {
    const settings = publicSettings(await applySettingsPatch(patch));
    void broadcast({ type: 'settings.changed', settings });
    return settings;
  },

  'settings.setKey': async ({ provider, key }) => {
    const settings = publicSettings(await saveKey(provider, key));
    void broadcast({ type: 'settings.changed', settings });
    return settings;
  },

  'provider.check': async () => {
    const ms = modelSettings(await readSettings());
    if (!ms) return { ok: false, models: [], error: appError('no-key') };
    return keepAwake(() => ai.checkProvider(ms));
  },

  'options.open': async () => {
    await chrome.runtime.openOptionsPage();
    return null;
  },

  'course.get': async ({ ou }) => {
    const c = await readCourse(ou);
    return c ? publicCourse(c) : null;
  },

  'course.list': async () => (await listCourses()).map(publicCourse),

  'course.sync': async ({ course, grades, due, status, step, error }) =>
    withCourse(course.ou, async () => {
      let c = (await readCourse(course.ou)) ?? emptyCourse(course);
      c = { ...c, code: course.code, title: course.title };
      if (grades) c.grades = grades;
      if (due) c.due = due;
      // A course that already has rules stays 'ready' whatever the page thinks it is doing.
      if (status && !c.policy) {
        c.status = status;
        c.error = error ?? null;
        if (step) scanSteps.set(course.ou, step);
        else scanSteps.delete(course.ou);
      }
      return save(remap(c));
    }),

  'course.compile': async ({ course, syllabus }) =>
    once(`compile:${course.ou}`, async () => {
      const ms = modelSettings(await readSettings());
      const start = await withCourse(course.ou, async () => {
        const c = { ...((await readCourse(course.ou)) ?? emptyCourse(course)), code: course.code, title: course.title };
        scanSteps.delete(course.ou);
        if (!ms) return save({ ...c, status: 'needs-syllabus', error: appError('no-key') });
        scanSteps.set(course.ou, 'waiting');
        await save({ ...c, status: 'reading', error: null });
        return null;
      });
      if (start || !ms) return start!;

      let policy: Policy | null = null;
      let failure: AppError | null = null;
      try {
        policy = await keepAwake(() => ai.compileSyllabus(ms, { pages: syllabus.pages, images: syllabus.images }, { term: termFromTitle(course.title), onStep: (step) => void setStep(course.ou, step) }));
      } catch (e) {
        failure = toAppError(e);
      }

      return withCourse(course.ou, async () => {
        scanSteps.delete(course.ou);
        const c = (await readCourse(course.ou)) ?? emptyCourse(course);
        if (!policy) return save({ ...c, status: 'needs-syllabus', error: failure });
        return save(
          remap({
            ...c,
            status: 'ready',
            error: null,
            policy,
            mapping: null,
            proposals: [],
            dueOverrides: {},
            announcementsHash: null,
            syllabus: { fileName: syllabus.fileName, source: syllabus.source },
            pages: syllabus.pages,
          }),
        );
      });
    }),

  'course.map': async ({ ou, items }) =>
    once(`map:${ou}`, async () => {
      const c0 = await readCourse(ou);
      if (!c0?.policy) throw appError('unknown');
      const policy = c0.policy;
      const wanted = mappingInputHash(policy, items);
      const fresh = c0.mapping?.by === 'model' && c0.mapping.inputHash === wanted;

      let fromModel: Awaited<ReturnType<typeof ai.mapItems>> | null = null;
      if (!fresh) {
        // Called only when the gradebook's names or the groups changed (D5).
        const ms = modelSettings(await readSettings());
        if (ms && items.length && groupsOf(policy).length) {
          try {
            fromModel = await keepAwake(() => ai.mapItems(ms, policy, items));
          } catch (e) {
            console.warn('[Syllabuddy] mapping fell back to name matching', e);
          }
        }
      }

      return withCourse(ou, async () => {
        const c = await readCourse(ou);
        if (!c?.policy) throw appError('unknown');
        const mapping = fromModel
          ? reconcile(c.policy, items, fromModel.assign, 'model', fromModel.suggested)
          : c.mapping && fresh
            ? reconcile(c.policy, items, c.mapping.assign, c.mapping.by)
            : c.mapping && c.mapping.inputHash === wanted
              ? reconcile(c.policy, items, c.mapping.assign, c.mapping.by)
              : fallbackMapping(c.policy, items);
        return save({ ...c, mapping });
      });
    }),

  'course.announcements': async ({ ou, items }) =>
    once(`announce:${ou}`, async () => {
      const c0 = await readCourse(ou);
      if (!c0?.policy) throw appError('unknown');
      const listHash = hash(JSON.stringify(items.map((a) => [a.id, a.title, a.postedAt])));
      if (c0.announcementsHash === listHash || !items.length) return publicCourse(c0);

      const ms = modelSettings(await readSettings());
      if (!ms) return publicCourse(c0); // no key: try again once there is one

      const model = buildModel(c0.policy, c0.grades?.items ?? [], c0.mapping);
      const groupName = new Map(model.groups.map((g) => [g.id, g.name]));
      const upcoming = remainingItems(model).map((i) => ({ name: i.name, group: groupName.get(i.groupId) ?? '', due: i.due }));
      let found: Awaited<ReturnType<typeof ai.proposeChanges>> = [];
      try {
        found = await keepAwake(() => ai.proposeChanges(ms, { today: new Date().toISOString().slice(0, 10), policy: c0.policy!, upcoming, announcements: items }));
      } catch (e) {
        console.warn('[Syllabuddy] announcements not checked', e);
        return publicCourse(c0); // leave the hash unset so the next visit retries
      }

      return withCourse(ou, async () => {
        const c = await readCourse(ou);
        if (!c) throw appError('unknown');
        // The same change must not come back after the student accepted or dismissed it.
        const sig = (p: { kind: string; itemName: string | null; groupId: string | null; due: string | null; count: number | null; text: string }) =>
          [p.kind, normName(p.itemName ?? ''), p.groupId ?? '', p.due ?? '', p.count ?? '', p.kind === 'note' ? normName(p.text) : ''].join('|');
        const seen = new Set(c.proposals.map(sig));
        const added = found.filter((p) => !seen.has(sig(p)));
        return save({ ...c, proposals: [...c.proposals, ...added], announcementsHash: listHash });
      });
    }),

  'course.reset': async ({ ou }) =>
    withCourse(ou, async () => {
      const c = await readCourse(ou);
      if (!c) throw appError('unknown');
      return save({ ...c, status: 'new', error: null, syllabus: null, policy: null, mapping: null, proposals: [], dueOverrides: {}, pages: [], announcementsHash: null });
    }),

  'rule.confirm': async ({ ou, ruleId }) => editPolicy(ou, (p) => confirmRule(p, ruleId)),
  'rule.confirmAll': async ({ ou }) => editPolicy(ou, confirmAll),
  'rule.update': async ({ ou, ruleId, body }) => editPolicy(ou, (p) => updateRule(p, ruleId, body)),
  'rule.remove': async ({ ou, ruleId }) => editPolicy(ou, (p) => removeRule(p, ruleId)),
  'rule.answer': async ({ ou, ruleId, option }) => editPolicy(ou, (p) => answerFlag(p, ruleId, option)),

  'proposal.resolve': async ({ ou, id, accept }) =>
    withCourse(ou, async () => {
      const c = await readCourse(ou);
      if (!c?.policy) throw appError('unknown');
      const proposal = c.proposals.find((p) => p.id === id);
      if (!proposal) return publicCourse(c);
      let next: StoredCourse = { ...c, proposals: c.proposals.map((p) => (p.id === id ? { ...p, status: accept ? ('accepted' as const) : ('dismissed' as const) } : p)) };
      if (accept) {
        const applied = applyProposal(c.policy, proposal);
        next = { ...next, policy: applied.policy };
        if (applied.due) next.dueOverrides = { ...next.dueOverrides, [normName(applied.due.name)]: applied.due.due };
      }
      return save(remap(next));
    }),

  ask: async ({ ou, text, items }) => {
    const ms = modelSettings(await readSettings());
    if (!ms) throw appError('no-key');
    const c = await readCourse(ou);
    if (!c?.policy) throw appError('unknown');
    const result = await keepAwake(() => ai.askLine(ms, { text, policy: c.policy!, remaining: items, pages: c.pages }));
    // The model may only move sliders that exist, and only within 0–100.
    const known = new Set(items.map((i) => i.id));
    return {
      ...result,
      sets: result.sets.filter((s) => known.has(s.itemId)).map((s) => ({ itemId: s.itemId, score: Math.min(100, Math.max(0, s.score)) })),
    };
  },
};

/** True for the settings page and the popup. A content script's origin is the web page's. */
function fromExtensionPage(sender: chrome.runtime.MessageSender): boolean {
  return sender.id === chrome.runtime.id && sender.origin === self.location.origin;
}

/**
 * The key, and where syllabi are sent, can only be changed from the extension's own pages.
 * A page script on Brightspace must not be able to point the extension at another server.
 */
function allowed(req: Request, sender: chrome.runtime.MessageSender): boolean {
  if (req.type === 'settings.setKey') return fromExtensionPage(sender);
  if (req.type === 'settings.set' && ('provider' in req.patch || 'model' in req.patch || 'baseUrl' in req.patch)) return fromExtensionPage(sender);
  return true;
}

// First-time setup starts on the settings page, where the API key is entered (D15).
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === 'install') void chrome.runtime.openOptionsPage();
});

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse: (r: Reply<unknown>) => void) => {
  const handler = handlers[req?.type] as ((r: Request) => Promise<unknown>) | undefined;
  if (!handler) return false; // a broadcast, or not ours
  if (!allowed(req, sender)) {
    sendResponse({ ok: false, error: appError('unknown') });
    return false;
  }
  handler(req).then(
    (data) => sendResponse({ ok: true, data }),
    (e) => sendResponse({ ok: false, error: (e as AppError)?.code && (e as AppError).message ? (e as AppError) : toAppError(e) }),
  );
  return true; // the reply is sent later
});
