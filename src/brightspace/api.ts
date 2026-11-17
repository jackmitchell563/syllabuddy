/**
 * Same-origin GETs to Brightspace with the student's own session. Details: reference/brightspace-api-notes.md.
 * Nothing here throws: a refused, missing or signed-out answer is null or an empty list, logged once.
 */

const logged = new Set<string>();

/** One console line per failing route and status, however many courses hit it. */
export function warnOnce(path: string, status: number | string): void {
  const route = path.replace(/\?.*$/, '');
  const key = `${route.replace(/\d{3,}/g, 'N')} ${status}`;
  if (logged.has(key)) return;
  logged.add(key);
  console.warn('[Syllabuddy]', route, status);
}

/** A list from JSON we did not write: anything that is not an array counts as empty. */
export function arr<T>(x: unknown): T[] {
  return Array.isArray(x) ? x : [];
}

/**
 * One GET, read with `read`. A GET needs no header beyond the session cookies. Waits out one 429.
 * `expected` is a failing status that is an ordinary answer on this route (nothing there), so not worth a warning.
 */
export async function get<T>(path: string, read: (res: Response) => Promise<T | null>, expected?: number): Promise<T | null> {
  try {
    const once = () => fetch(path, { credentials: 'same-origin', signal: AbortSignal.timeout(15_000) });
    let res = await once();
    if (res.status === 429) {
      const seconds = Math.min(Number(res.headers.get('Retry-After')) || 5, 20);
      await new Promise((r) => setTimeout(r, seconds * 1000));
      res = await once();
    }
    if (res.ok) return await read(res);
    if (res.status !== expected) warnOnce(path, res.status);
  } catch {
    warnOnce(path, 'no answer');
  }
  return null;
}

/** JSON, or null. A signed-out session answers 200 with an HTML page, so a body that is not JSON is a failure. */
export function getJson<T>(path: string): Promise<T | null> {
  return get<T>(path, async (res) => {
    try {
      return (await res.json()) as T;
    } catch {
      warnOnce(path, 'not JSON (signed out?)');
      return null;
    }
  });
}

/** A Brightspace page as a Document, for the page parsers. Scripts do not run in it. */
export function getDoc(path: string): Promise<Document | null> {
  return get(path, async (res) => {
    // A signed-out session is redirected to the login page, which answers 200.
    if (/\/d2l\/login/.test(res.url)) {
      warnOnce(path, 'signed out');
      return null;
    }
    return new DOMParser().parseFromString(await res.text(), 'text/html');
  });
}

/**
 * Every row of a route that pages with a bookmark. `read` picks the rows and the next bookmark out of one page.
 * `path` must already have a query string.
 */
export async function bookmarked<P, T>(path: string, read: (page: P) => { rows: unknown; next: unknown }): Promise<T[]> {
  const out: T[] = [];
  let bookmark = '';
  // The cap stops a server that keeps answering "more" from looping us forever.
  for (let n = 0; n < 20; n++) {
    const page = await getJson<P>(bookmark ? `${path}&bookmark=${encodeURIComponent(bookmark)}` : path);
    if (!page) break;
    const { rows, next } = read(page);
    out.push(...arr<T>(rows));
    if (!next || String(next) === bookmark) break;
    bookmark = String(next);
  }
  return out;
}

/** Every object of a { Next, Objects } route. Some routes answer with a bare array instead. */
export async function allObjects<T>(path: string): Promise<T[]> {
  const out: T[] = [];
  let next: string | null = path;
  for (let n = 0; next && n < 20; n++) {
    const page: { Objects?: unknown; Next?: unknown } | T[] | null = await getJson(next);
    if (Array.isArray(page)) return page;
    out.push(...arr<T>(page?.Objects));
    // Next is an opaque URL from the server: follow it only while it stays on this origin's API.
    const url: URL | null = typeof page?.Next === 'string' ? URL.parse(page.Next, location.origin) : null;
    next = url && url.origin === location.origin && url.pathname.startsWith('/d2l/api/') ? url.pathname + url.search : null;
  }
  return out;
}

let versions: Promise<{ lp: string; le: string }> | undefined;

/** Newest contract of each API component, asked once per page load; the oldest fully supported ones when the list cannot be read. */
export function apiVersions(): Promise<{ lp: string; le: string }> {
  return (versions ??= getJson('/d2l/api/versions/').then((list) => {
    const latest = (code: string) => arr<{ ProductCode?: string; LatestVersion?: string }>(list).find((p) => p?.ProductCode === code)?.LatestVersion;
    return { lp: latest('lp') ?? '1.49', le: latest('le') ?? '1.82' };
  }));
}
