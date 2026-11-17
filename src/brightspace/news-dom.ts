/** The Announcements page (/d2l/lms/news/main.d2l?ou=…). Details: reference/dom-contract.md sections 2.1 and 8. */
import type { Announcement } from '../shared/types';

/** Whitespace (line breaks and non-breaking spaces included) collapsed to single spaces. */
export function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

/** The text of an HTML fragment on one line. Nothing in it runs or loads: DOMParser documents are inert. */
export function htmlText(html: string): string {
  const body = new DOMParser().parseFromString(html, 'text/html').body;
  for (const el of body.querySelectorAll('script, style')) el.remove();
  // textContent runs neighbouring blocks together ("…regards,Prof…"): put a space at every break.
  for (const el of body.querySelectorAll('br, p, div, li, tr, h1, h2, h3, h4, h5, h6')) el.after(' ');
  return oneLine(body.textContent ?? '');
}

/** Wall-clock time in an IANA zone → ISO UTC. */
function zonedToIso(y: number, mo: number, d: number, h: number, mi: number, timeZone: string): string {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
  const offsetAt = (t: number) => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) - t;
  };
  const wall = Date.UTC(y, mo - 1, d, h, mi);
  // Second pass: the first guess can sit on the other side of a daylight-saving change.
  return new Date(wall - offsetAt(wall - offsetAt(wall))).toISOString();
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** "Nov 13, 2026 6:35 PM" → ISO UTC, read in `timeZone`. null for anything else. */
export function parseD2LDateTime(text: string, timeZone: string): string | null {
  const m = text.trim().match(/^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4}) (\d{1,2}):(\d{2}) (AM|PM)$/i);
  const mo = m ? MONTHS.indexOf(m[1].toLowerCase()) : -1;
  if (!m || mo < 0) return null;
  const h = (+m[4] % 12) + (/pm/i.test(m[6]) ? 12 : 0);
  return zonedToIso(+m[3], mo + 1, +m[2], h, +m[5], timeZone);
}

/**
 * The announcements on the page, in page order. Only the grid page that is showing is in the DOM (20 by default).
 * null when the page has no announcements table.
 */
export function parseAnnouncements(doc: Document): Announcement[] | null {
  const table = doc.querySelector<HTMLTableElement>('table[summary="List of announcements"]');
  if (!table) return null;
  // Brightspace prints times in the student's Brightspace zone, not the browser's.
  let timeZone = 'America/Los_Angeles';
  try {
    timeZone = JSON.parse(doc.documentElement.getAttribute('data-timezone') ?? '{}').identifier || timeZone;
  } catch { /* keep USC's zone */ }

  const items: Announcement[] = [];
  // Rows come in pairs: a title row, then a tr.d_detailsRow with the body.
  for (const row of table.rows) {
    if (row.classList.contains('d_detailsRow')) {
      // The body's source is the `html` attribute of <d2l-html-block>; the rendered copy is in a shadow root.
      const html = row.querySelector('d2l-html-block')?.getAttribute('html');
      if (items.length && html) items[items.length - 1].text = htmlText(html);
      continue;
    }
    const link = row.querySelector('th a[href*="/d2l/le/news/"]');
    const id = link?.getAttribute('href')?.match(/\/d2l\/le\/news\/\d+\/(\d+)\/view/)?.[1];
    if (!link || !id) continue;
    // The link's own text: the cell also holds a hidden "(dismissed)" note.
    items.push({ id, title: oneLine(link.textContent ?? ''), postedAt: parseD2LDateTime(oneLine(row.querySelector('td label')?.textContent ?? ''), timeZone), text: '' });
  }
  return items;
}
