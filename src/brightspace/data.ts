/** Data from Brightspace's endpoints and pages. Details: reference/brightspace-api-notes.md section 10. */
import type { Announcement, CourseRef, DueItem, GradesSnapshot } from '../shared/types';
import { courseCode, normName } from '../shared/util';
import { allObjects, apiVersions, arr, bookmarked, get, getDoc, getJson, warnOnce } from './api';
import { readOpenModule } from './content-dom';
import { parseGrades } from './grades-dom';
import { htmlText, oneLine, parseAnnouncements } from './news-dom';

// ───────────────────────── grades ─────────────────────────

/** Fetches a course's My Grades page and parses it. Used by the home page, which is not on that page. */
export async function fetchGrades(ou: string): Promise<GradesSnapshot | null> {
  const path = `/d2l/lms/grades/my_grades/main.d2l?ou=${ou}`;
  const doc = await getDoc(path);
  if (!doc) return null;
  const grades = parseGrades(doc, ou);
  if (!grades) warnOnce(path, 'no grade table in the fetched page');
  return grades && nameUntitled(grades);
}

interface GradeValue { GradeObjectIdentifier?: string | number; GradeObjectName?: string; PointsDenominator?: number | null }
interface GradedTool { Name?: string; GradeItemId?: number | string | null }

/** The name Brightspace gives a grade item its instructor never named. */
const UNTITLED = /^untitled$/i;

/**
 * Gives each "Untitled" grade item the name of the assignment or quiz that feeds it: the tool's
 * GradeItemId is the grade item's id. Keys stay as parsed, so rows are still found in the table.
 * Asks Brightspace nothing when no item is untitled.
 */
export async function nameUntitled(grades: GradesSnapshot): Promise<GradesSnapshot> {
  if (!grades.items.some((i) => UNTITLED.test(i.name))) return grades;
  const { le } = await apiVersions();
  const api = `/d2l/api/le/${le}/${grades.ou}`;
  const [values, folders, quizzes] = await Promise.all([
    getJson<GradeValue[]>(`${api}/grades/values/myGradeValues/`),
    allObjects<GradedTool>(`${api}/dropbox/folders/`),
    allObjects<GradedTool>(`${api}/quizzes/`),
  ]);
  const toolName = new Map<string, string>();
  for (const t of [...folders, ...quizzes]) if (t?.GradeItemId != null && t.Name?.trim()) toolName.set(String(t.GradeItemId), t.Name.trim());
  const items = grades.items.map((item) => {
    if (!UNTITLED.test(item.name)) return item;
    // The table carries no ids: an untitled value with the same maximum is the same item.
    // shortcut: two untitled items with the same maximum stay untitled, upgrade to matching by row order if that turns up.
    const names = new Set(
      arr<GradeValue>(values)
        .filter((v) => UNTITLED.test(v?.GradeObjectName?.trim() ?? '') && (v.PointsDenominator == null || item.pointsMax == null || v.PointsDenominator === item.pointsMax))
        .map((v) => toolName.get(String(v.GradeObjectIdentifier)))
        .filter((n) => n != null),
    );
    return names.size === 1 ? { ...item, name: [...names][0] } : item;
  });
  return { ...grades, items };
}

// ───────────────────────── courses ─────────────────────────

interface Enrollment {
  OrgUnit?: { Id: number; Type?: { Id: number }; Name: string; Code?: string | null };
  Access?: { IsActive?: boolean; CanAccess?: boolean; StartDate?: string | null; EndDate?: string | null };
}
interface MyCourse { OrgUnitId: number; Name: string; Code?: string | null; StartDate?: string | null; EndDate?: string | null; IsActive?: boolean; CanAccessCourse?: boolean }
interface Course { ou: number; name: string; code?: string | null; start?: string | null; end?: string | null }

/** USC term code for a date: the year, then 1 (spring, to mid-May), 2 (summer, to mid-August) or 3 (fall). */
function uscTerm(d: Date): string {
  const md = (d.getMonth() + 1) * 100 + d.getDate();
  return `${d.getFullYear()}${md < 516 ? 1 : md < 816 ? 2 : 3}`;
}

/** The courses of the current term, out of every course the student can open. */
function currentTerm(courses: Course[], now: Date): CourseRef[] {
  // USC codes are "<term>_<section>" ("20263_12345"), and the course name starts with the code.
  const term = (c: Course) => /^(\d{5})_/.exec(c.code || c.name)?.[1];
  // The newest term that has started: a spring course opened early must not displace fall during finals.
  const current = courses.map(term).filter((t) => t && t <= uscTerm(now)).sort().pop();
  const t = now.getTime();
  const chosen = current
    ? courses.filter((c) => term(c) === current)
    : // Codes of another shape: a dated course that has started and not ended. Undated org units are not term courses.
      courses.filter((c) => (c.start || c.end) && !(Date.parse(c.start ?? '') > t) && !(Date.parse(c.end ?? '') < t));
  return chosen.map((c) => ({ ou: String(c.ou), code: courseCode(c.name), title: c.name }));
}

/** The student's courses for the current term. */
export async function listCourses(): Promise<CourseRef[]> {
  const { lp } = await apiVersions();
  const now = new Date();
  const enrollments = await bookmarked<{ Items?: unknown; PagingInfo?: { Bookmark?: unknown; HasMoreItems?: boolean } }, Enrollment>(
    `/d2l/api/lp/${lp}/enrollments/myenrollments/?orgUnitTypeId=3&isActive=true&canAccess=true`,
    (page) => ({ rows: page.Items, next: page.PagingInfo?.HasMoreItems ? page.PagingInfo.Bookmark : null }),
  );
  const mine = currentTerm(
    enrollments
      // The server may ignore a filter it does not know. CanAccess is what turns false for a closed past course; IsActive stays true.
      .filter((e) => e?.OrgUnit?.Type?.Id === 3 && e.Access?.IsActive !== false && e.Access?.CanAccess !== false)
      .map((e) => ({ ou: e.OrgUnit!.Id, name: e.OrgUnit!.Name, code: e.OrgUnit!.Code, start: e.Access?.StartDate, end: e.Access?.EndDate })),
    now,
  );
  if (mine.length) return mine;

  // Fallback: the request Brightspace's own My Courses widget makes.
  const widget = await bookmarked<{ Courses?: unknown; Bookmark?: unknown }, MyCourse>(
    '/d2l/le/manageCourses/api/mycourses?pageSize=20&sort=current&autoPinCourses=false&orgUnitTypeId=3&promotePins=true&embedDepth=0',
    (page) => ({ rows: page.Courses, next: page.Bookmark }),
  );
  return currentTerm(
    widget
      .filter((c) => c?.Name && c.IsActive !== false && c.CanAccessCourse !== false)
      .map((c) => ({ ou: c.OrgUnitId, name: c.Name, code: c.Code, start: c.StartDate, end: c.EndDate })),
    now,
  );
}

// ───────────────────────── syllabus ─────────────────────────

interface TocTopic { TopicId: number; TypeIdentifier?: string; ActivityType?: number; Title?: string; Url?: string | null; IsBroken?: boolean }
interface TocModule { Title?: string; Modules?: unknown; Topics?: unknown }

const SYLLAB = /syllab/i;
/** What src/extract can read. */
const READABLE = /\.(pdf|docx|html?|txt|png|jpe?g)$/i;
const MAX_BYTES = 25 * 1024 * 1024;
const EXTENSION: Record<string, string> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'text/html': 'html',
  'text/plain': 'txt',
};

/** "attachment; filename*=UTF-8''a%20b.pdf" or filename="a b.pdf" → "a b.pdf". */
function dispositionName(header: string | null): string | null {
  if (!header) return null;
  const encoded = /filename\*\s*=\s*[^']*'[^']*'([^;]+)/i.exec(header);
  if (encoded) {
    try {
      return decodeURIComponent(encoded[1].trim());
    } catch { /* fall through to the plain form */ }
  }
  const plain = /filename\s*=\s*("([^"]*)"|[^;]*)/i.exec(header);
  return (plain?.[2] ?? plain?.[1] ?? '').trim() || null;
}

/** The file name at the end of a topic's Url ("/content/enforced/…/ABC 101 syllabus.pdf"); '' when there is none. */
function fileName(url: string | null | undefined): string {
  const last = (url ?? '').split(/[?#]/)[0].split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** Downloads a file. null when Brightspace answers with something that is not the file. */
function download(path: string, fallbackName: string, expected?: number): Promise<{ name: string; type: string; bytes: Uint8Array } | null> {
  return get(path, async (res) => {
    if (Number(res.headers.get('Content-Length')) > MAX_BYTES) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const head = new TextDecoder().decode(bytes.subarray(0, 4000));
    let name = dispositionName(res.headers.get('Content-Disposition')) ?? fallbackName;
    let type = (res.headers.get('Content-Type') ?? '').split(';')[0].trim().toLowerCase();
    // The first bytes decide where they can: the header is often a generic application/octet-stream.
    if (head.startsWith('%PDF')) type = 'application/pdf';
    // A refused or missing file can come back as an ordinary Brightspace page with status 200,
    // and a signed-out session gets the login page: neither is the file.
    const html = type === 'text/html' || /^\s*<(!doctype html|html)\b/i.test(head);
    if (!bytes.length || (html && (!/\.html?$/i.test(name) || /\/d2l\/(lp\/auth\/)?login/i.test(head)))) {
      warnOnce(path, 'not the file');
      return null;
    }
    if (!/\.\w{2,5}$/.test(name) && EXTENSION[type]) name += `.${EXTENSION[type]}`;
    return { name, type, bytes };
  }, expected);
}

/**
 * Looks for the syllabus in the course's Content and downloads it.
 * Returns null when nothing that looks like a syllabus is there.
 * @param onDownload called once the Content tree is read and the first download is about to start.
 */
export async function findSyllabus(ou: string, onDownload?: () => void): Promise<{ name: string; type: string; bytes: Uint8Array } | null> {
  const { le } = await apiVersions();
  const api = `/d2l/api/le/${le}/${ou}`;
  // Lower rank is better: where "syllab" was found (topic title 0, file name 2, module name 4), plus 1 when not a PDF.
  const hits: { topicId: number | string; name: string; rank: number }[] = [];

  // One call: the whole tree, already filtered to what the student may see.
  const toc = await getJson<{ Modules?: unknown }>(`${api}/content/toc`);
  (function walk(modules: unknown, inSyllabusModule: boolean): void {
    for (const m of arr<TocModule>(modules)) {
      const here = inSyllabusModule || SYLLAB.test(m.Title ?? '');
      for (const t of arr<TocTopic>(m.Topics)) {
        const name = fileName(t.Url);
        if ((t.TypeIdentifier !== 'File' && t.ActivityType !== 1) || t.IsBroken || !READABLE.test(name)) continue;
        const where = SYLLAB.test(t.Title ?? '') ? 0 : SYLLAB.test(name) ? 2 : here ? 4 : null;
        if (where != null) hits.push({ topicId: t.TopicId, name, rank: where + (/\.pdf$/i.test(name) ? 0 : 1) });
      }
      walk(m.Modules, here);
    }
  })(toc?.Modules, false);

  if (!toc) {
    // The table of contents was refused: the Content page still lists the topics of the module it opens.
    const doc = await getDoc(`/d2l/le/content/${ou}/Home`);
    const open = doc && readOpenModule(doc);
    for (const t of open?.topics ?? []) {
      const pdf = /pdf/i.test(t.kind ?? '');
      const where = SYLLAB.test(t.title) ? 0 : SYLLAB.test(open!.title) ? 4 : null;
      if (where != null) hits.push({ topicId: t.topicId, name: pdf ? `${t.title}.pdf` : t.title, rank: where + (pdf ? 0 : 1) });
    }
  }

  hits.sort((a, b) => a.rank - b.rank);
  onDownload?.();
  // The best few only: a download may count as the student viewing the topic, so never crawl them all.
  for (const hit of hits.slice(0, 3)) {
    const file = await download(`${api}/content/topics/${hit.topicId}/file?stream=true`, hit.name);
    if (file) return file;
  }
  // Some instructors attach the syllabus to the Content overview instead. Most do not: 404 is the usual answer.
  return download(`${api}/overview/attachment`, 'syllabus', 404);
}

// ───────────────────────── announcements ─────────────────────────

interface NewsItem {
  Id: number; Title: string; Body?: { Text?: string | null; Html?: string | null } | null;
  StartDate?: string | null; CreatedDate?: string | null; IsHidden?: boolean; IsPublished?: boolean;
}

const MAX_ANNOUNCEMENTS = 40;

/** The course's announcements, newest first. */
export async function fetchAnnouncements(ou: string): Promise<Announcement[]> {
  const { le } = await apiVersions();
  const news = await getJson<NewsItem[]>(`/d2l/api/le/${le}/${ou}/news/`);
  let items: Announcement[];
  if (Array.isArray(news)) {
    items = news
      .filter((n) => n && n.IsHidden !== true && n.IsPublished !== false)
      // StartDate is the date the page shows. A rich-text body may carry only one of Text and Html.
      .map((n) => ({ id: String(n.Id), title: n.Title, postedAt: n.StartDate ?? n.CreatedDate ?? null, text: oneLine(n.Body?.Text ?? '') || htmlText(n.Body?.Html ?? '') }));
  } else {
    // Fallback: the page the student would see. It holds the newest 20 only.
    const path = `/d2l/lms/news/main.d2l?ou=${ou}`;
    const doc = await getDoc(path);
    const parsed = doc && parseAnnouncements(doc);
    if (doc && !parsed) warnOnce(path, 'no announcements table in the fetched page');
    items = parsed ?? [];
  }
  // Undated ones sort last.
  return items.sort((a, b) => (b.postedAt ?? '').localeCompare(a.postedAt ?? '')).slice(0, MAX_ANNOUNCEMENTS);
}

// ───────────────────────── due dates ─────────────────────────

interface CalendarEvent { Title?: string; StartDateTime?: string | null; EndDateTime?: string | null; EventType?: number }
interface DropboxFolder { Id?: number | string; Name?: string; DueDate?: string | null; IsHidden?: boolean }
interface Quiz { QuizId?: number | string; Name?: string; DueDate?: string | null; EndDate?: string | null; IsActive?: boolean }

const DAY = 86_400_000;
const DUE_EVENT = 6;
/** Brightspace ends the title of a due-date event with this. */
const DUE_SUFFIX = /\s+-\s+Due\s*$/i;

/** Dated items Brightspace knows for this course (calendar, assignments, quizzes), any date. */
export async function fetchDue(ou: string): Promise<DueItem[]> {
  const { le } = await apiVersions();
  const api = `/d2l/api/le/${le}/${ou}`;
  // The calendar route requires a window: a whole term on either side of today.
  const day = (n: number) => encodeURIComponent(new Date(Date.now() + n * DAY).toISOString());
  const [events, folders, quizzes] = await Promise.all([
    allObjects<CalendarEvent>(`${api}/calendar/events/myEvents/?startDateTime=${day(-150)}&endDateTime=${day(240)}&eventType=${DUE_EVENT}`),
    allObjects<DropboxFolder>(`${api}/dropbox/folders/`),
    allObjects<Quiz>(`${api}/quizzes/`),
  ]);

  const byName = new Map<string, DueItem>();
  const add = (name: string | undefined, due: string | null | undefined, url?: string) => {
    const key = normName(name ?? '');
    const had = byName.get(key);
    // The first source to name an item keeps it; a tool that lists it too still gives its page.
    if (had) {
      had.url ??= url;
      return;
    }
    const t = Date.parse(due ?? '');
    if (key && !Number.isNaN(t)) byName.set(key, { name: name!.trim(), due: new Date(t).toISOString(), ...(url ? { url } : {}) });
  };
  const page = (path: string, param: string, id: number | string | undefined) =>
    id == null ? undefined : `/d2l/lms/${path}?ou=${encodeURIComponent(ou)}&${param}=${encodeURIComponent(id)}`;
  const folderUrl = (f: DropboxFolder) => page('dropbox/user/folder_submit_files.d2l', 'db', f.Id);
  // Calendar first. Only its due-date events: the rest are availability dates, not deadlines.
  // The server ignores eventType before le 1.94 and sends no EventType either; then the title's suffix decides.
  for (const e of events) {
    const title = e?.Title ?? '';
    if (e?.EventType === DUE_EVENT || (e?.EventType == null && DUE_SUFFIX.test(title))) add(title.replace(DUE_SUFFIX, ''), e.EndDateTime ?? e.StartDateTime);
  }
  // The tools' own records catch what an instructor kept off the calendar.
  for (const f of folders) if (f?.IsHidden !== true) add(f?.Name, f?.DueDate, folderUrl(f));
  // Many instructors set only an end date on a quiz; that is its deadline.
  for (const q of quizzes) if (q?.IsActive !== false) add(q?.Name, q?.DueDate ?? q?.EndDate, page('quizzing/user/quiz_summary.d2l', 'qi', q?.QuizId));
  // The student's own submissions, one request per assignment, so only for those still coming up.
  await Promise.all(folders.map(async (f) => {
    const item = byName.get(normName(f?.Name ?? ''));
    if (!item?.url || item.url !== folderUrl(f) || Date.parse(item.due) < Date.now() - DAY) return;
    const mine = await getJson(`${api}/dropbox/folders/${encodeURIComponent(f.Id!)}/submissions/mysubmissions/`);
    const n = arr<{ Submissions?: unknown }>(mine).reduce((sum, e) => sum + arr(e?.Submissions).length, 0);
    if (n) item.submissions = n;
  }));
  return [...byName.values()];
}
