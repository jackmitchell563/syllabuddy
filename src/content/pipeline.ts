/**
 * Brings one course up to date (reference/architecture.md section 2). Shared by the grades page and
 * the home page. Every step is skipped when its result is already stored, so calling this on every
 * page load is cheap: after the first run it only re-checks what Brightspace shows.
 *
 * Nothing here runs before the student has clicked "Turn on" (the callers check consent).
 */
import { fetchAnnouncements, fetchDue, fetchGrades, findSyllabus } from '../brightspace';
import { errorText } from '../shared/copy';
import { send, type SyllabusPayload } from '../shared/messages';
import { PROVIDERS } from '../shared/providers';
import type { AppError, CourseRef, CourseState, GradesSnapshot, ScanStep, Settings } from '../shared/types';
import { app, setCourse } from './store';

// pdf.js is 1.7 MB. A syllabus is read once per course, so it is loaded only when one has to be read.
type Extract = typeof import('../extract');
let extract: Promise<Extract> | undefined;
const loadExtract = () => (extract ??= import(chrome.runtime.getURL('extract.js')) as Promise<Extract>);

const inFlight = new Map<string, Promise<void>>();

function err(code: AppError['code']): AppError {
  return { code, message: errorText[code] };
}

export function canCallModel(settings: Settings): boolean {
  return !PROVIDERS[settings.provider].needsKey || settings.hasKey;
}

async function sync(course: CourseRef, patch: { grades?: GradesSnapshot; due?: CourseState['due']; status?: CourseState['status']; step?: ScanStep; error?: AppError | null }): Promise<CourseState | null> {
  const reply = await send({ type: 'course.sync', course, ...patch });
  if (!reply.ok) return null;
  setCourse(reply.data);
  return reply.data;
}

async function compile(course: CourseRef, file: { name: string; type: string; bytes: Uint8Array }, source: SyllabusPayload['source']): Promise<CourseState | null> {
  let payload: SyllabusPayload;
  await sync(course, { status: 'reading', step: 'parsing', error: null });
  try {
    const { pages, images } = await (await loadExtract()).extractFile(file);
    payload = { fileName: file.name, source, pages, images };
  } catch {
    return sync(course, { status: 'needs-syllabus', error: err('unreadable') });
  }
  const reply = await send({ type: 'course.compile', course, syllabus: payload });
  if (!reply.ok) return sync(course, { status: 'needs-syllabus', error: reply.error });
  setCourse(reply.data);
  return reply.data;
}

/**
 * Runs the pipeline for one course. Safe to call repeatedly and from several places: a second call
 * while one is running joins it.
 * @param grades the parsed table when the caller is on that course's grades page; otherwise it is fetched.
 */
export function runCourse(course: CourseRef, grades?: GradesSnapshot | null): Promise<void> {
  const running = inFlight.get(course.ou);
  if (running) return running;
  const p = run(course, grades ?? null).catch((e) => console.warn('[Syllabuddy] pipeline', course.code, e)).finally(() => inFlight.delete(course.ou));
  inFlight.set(course.ou, p);
  return p;
}

async function run(course: CourseRef, given: GradesSnapshot | null): Promise<void> {
  const settings = app.get().settings;
  if (!settings?.enabled || !settings.consent) return;

  // Grades and due dates first: they need no model and the banner can already use them.
  const [grades, due] = await Promise.all([given ?? fetchGrades(course.ou), fetchDue(course.ou).catch(() => [])]);
  let state = await sync(course, { ...(grades ? { grades } : {}), due });
  if (!state) return;

  if (!state.policy) {
    // A file that could not be read will not read better on the next visit: wait for an upload.
    // Every other failure (nothing in Content yet, a rejected key, a busy provider) is worth one retry per page load.
    if (state.status === 'needs-syllabus' && state.error?.code === 'unreadable') return;
    if (!canCallModel(settings)) {
      await sync(course, { status: 'new', error: err('no-key') });
      return;
    }
    await sync(course, { status: 'finding', step: 'finding', error: null });
    const file = await findSyllabus(course.ou, () => void sync(course, { status: 'finding', step: 'downloading', error: null })).catch(() => null);
    if (!file) {
      await sync(course, { status: 'needs-syllabus', error: err('not-found') });
      return;
    }
    state = await compile(course, file, 'content');
    if (!state?.policy) return;
  }

  if (grades) {
    const mapped = await send({ type: 'course.map', ou: course.ou, items: grades.items });
    if (mapped.ok) setCourse(mapped.data);
  }

  // Announcements are a refinement; never hold the page up for them.
  void fetchAnnouncements(course.ou)
    .then(async (items) => {
      if (!items.length) return;
      const reply = await send({ type: 'course.announcements', ou: course.ou, items });
      if (reply.ok) setCourse(reply.data);
    })
    .catch(() => undefined);
}

/** A syllabus the student dropped or chose. `replace` forgets the current rules first ("Replace syllabus"). */
export async function uploadSyllabus(course: CourseRef, file: File, replace: boolean): Promise<void> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (replace) {
    const reset = await send({ type: 'course.reset', ou: course.ou });
    if (reset.ok) setCourse(reset.data);
  }
  const state = await compile(course, { name: file.name, type: file.type, bytes }, 'upload');
  if (state?.policy && state.grades) {
    const mapped = await send({ type: 'course.map', ou: course.ou, items: state.grades.items });
    if (mapped.ok) setCourse(mapped.data);
  }
}
