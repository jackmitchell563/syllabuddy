/**
 * The list inside the home banner (CONTEXT.md D13, D14, D15): upcoming work across every course,
 * soonest first, each with its weight in the course grade.
 */
import { useMemo, useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import { nextRows, upcomingRows, type UpcomingRow } from '../../shared/upcoming';
import { fmtWeight, parseDate } from '../../shared/util';
import { app, useStore } from '../store';
import { LinkButton, Tip } from '../ui/controls';
import { CheckIcon } from '../ui/icons';

export function gradesUrl(ou: string): string {
  return `/d2l/lms/grades/my_grades/main.d2l?ou=${encodeURIComponent(ou)}`;
}

/**
 * The submission history page of the assignment whose submit page is `submitUrl` (only assignments have submissions).
 * shortcut: grpid=0 is an individual assignment, upgrade to the folder's group id if group assignments open the wrong history.
 */
export function historyUrl(submitUrl: string): string {
  return submitUrl.replace('folder_submit_files.d2l?', 'folders_history.d2l?grpid=0&isprv=0&bp=0&');
}

/** An on/off display choice kept in the page's own storage, so it survives a reload. */
export function useStoredFlag(key: string): [boolean, (on: boolean) => void] {
  const [on, setOn] = useState(() => { try { return localStorage.getItem(key) === '1'; } catch { return false; } });
  return [on, (next) => {
    try { localStorage.setItem(key, next ? '1' : '0'); } catch { /* storage blocked: the choice lasts until reload */ }
    setOn(next);
  }];
}

function when(due: string): string {
  return parseDate(due)!.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function Weight({ row }: { row: UpcomingRow }) {
  if (row.needsSyllabus) {
    // D15: a "?" with a dashed underline in place of the weight; links to that course's grades page;
    // the reason shows instantly on hover and on focus.
    return (
      <Tip text={copy.needsSyllabus(row.code)}>
        <a class="pn-up-q" href={gradesUrl(row.ou)} aria-label={copy.needsSyllabus(row.code)}>?</a>
      </Tip>
    );
  }
  if (row.weight == null) return <span class="pn-muted" aria-label="no weight">—</span>;
  return (
    <>
      {fmtWeight(row.weight)}%
      {row.unconfirmed ? <span class="pn-up-unconfirmed"> {copy.unconfirmed}</span> : null}
    </>
  );
}

/** @param only org unit ids to include (this term's courses); every stored course when omitted. */
export function Upcoming({ now, only }: { now: Date; only?: string[] }) {
  const courses = useStore(app, (s) => s.courses);
  const all = useMemo(
    () => upcomingRows(Object.values(courses).filter((c) => !only || only.includes(c.ou)), now),
    [courses, only],
  );
  const next = useMemo(() => nextRows(all, now), [all]);
  const [showAll, setShowAll] = useStoredFlag('pn-home-all');
  const rows = showAll ? all : next;
  const more = all.length > next.length;

  return (
    <>
      {rows.length ? (
        <table class="pn-up">
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td class="pn-up-date">{when(r.due)}</td>
                <td class="pn-up-course"><a class="pn-link" href={gradesUrl(r.ou)}>{r.code}</a></td>
                <td class="pn-up-name">
                  {r.url ? <a class="pn-up-item" href={r.url}>{r.name}</a> : r.name}
                  {r.submissions ? (
                    <> <Tip text={copy.submissions(r.submissions)}><a class="pn-up-item" href={historyUrl(r.url!)} aria-label={copy.submissions(r.submissions)}><CheckIcon /></a></Tip></>
                  ) : null}
                  {!r.onBrightspace ? <span class="pn-muted"> · {copy.notOnBrightspace}</span> : null}
                </td>
                <td class="pn-up-weight"><Weight row={r} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <div class="pn-line pn-muted">{copy.homeEmpty}</div>
      )}
      {more ? (
        <div class="pn-up-more">
          <LinkButton onClick={() => setShowAll(!showAll)}>{showAll ? copy.showLess : copy.showAll}</LinkButton>
        </div>
      ) : null}
    </>
  );
}
