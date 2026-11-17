/**
 * Content script for My Grades. Puts one root element under the "Grades" heading and decides what it
 * shows: exactly one banner (consent, key warning, reading, upload, or the rules), then the course
 * card, and it enhances Brightspace's table once the course has rules (reference/architecture.md §3).
 *
 * If the page is not recognised we do nothing at all (CONTEXT.md D14).
 */
import { render } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { locateGradesPage, parseGrades, type GradesPageDom } from '../../brightspace';
import { finalFields } from '../../brightspace/grades-dom';
import { copy } from '../../shared/copy';
import { buildModel, standing } from '../../shared/engine';
import { send } from '../../shared/messages';
import type { CourseRef, GradesSnapshot } from '../../shared/types';
import { courseCode } from '../../shared/util';
import { canCallModel, runCourse, uploadSyllabus } from '../pipeline';
import { app, connect, setCourse, useStore } from '../store';
import { Consent, KeyWarning } from '../ui/Consent';
import { ScanProgress } from '../ui/controls';
import { UploadZone } from './Banner';
import { Card } from './Card';
import { Rules } from './Rules';
import { setModel } from './calc';
import { enhanceTable, type TableHandle } from './table';

const HIDDEN = 'pn-native-hidden';

function GradesApp({ page, grades }: { page: GradesPageDom; grades: GradesSnapshot | null }) {
  const settings = useStore(app, (s) => s.settings);
  const course = useStore(app, (s) => s.courses[page.ou] ?? null);
  const [editing, setEditing] = useState<string | null>(null);
  const table = useRef<TableHandle | null>(null);
  const ref: CourseRef = useMemo(() => ({ ou: page.ou, code: courseCode(page.courseTitle), title: page.courseTitle }), [page]);
  const active = !!settings?.enabled && !!settings.consent;

  // Bring the course up to date whenever we become able to (turned on, a key was added, provider changed).
  useEffect(() => {
    if (active) void runCourse(ref, grades);
  }, [active, settings?.hasKey, settings?.provider]);

  const policy = active ? course?.policy ?? null : null;
  const model = useMemo(() => (policy && grades ? buildModel(policy, grades.items, course?.mapping ?? null) : null), [policy, course?.mapping, grades]);

  useEffect(() => {
    setModel(model);
    if (!model || !policy) {
      table.current?.restore();
      table.current = null;
      return;
    }
    table.current ??= enhanceTable(page);
    table.current.update(model, { policy, onEditRule: setEditing });
  }, [model]);

  // Brightspace's own final grade gives way to one line only once the rules are confirmed (D4).
  const fcgNote = useMemo(() => {
    const final = grades?.final;
    if (!model?.confirmed || final?.pct == null) return null;
    const ours = standing(model).pct;
    if (ours == null || Math.abs(ours - final.pct) < 0.1) return null;
    return copy.fcg(String(final.pct));
  }, [model, grades]);

  // Until then it stays, but on one compact line of ours in place of Brightspace's large block.
  const native = useMemo(() => {
    const [heading, block] = page.finalBlock;
    const fields = block ? finalFields(block).filter((x) => x.value) : [];
    return heading && fields.length ? { title: heading.textContent?.trim() ?? '', fields } : null;
  }, [page]);

  useEffect(() => {
    for (const el of page.finalBlock) el.classList.toggle(HIDDEN, active && (!!native || !!fcgNote));
  }, [active, fcgNote]);

  // The note goes under the grade table, which is outside our root: a plain element beside Brightspace's grid.
  useEffect(() => {
    if (!fcgNote) return;
    const note = document.createElement('div');
    note.className = 'pn-root pn-fcg';
    note.textContent = fcgNote;
    (page.table.closest('.d2l-grid-container') ?? page.table).after(note);
    return () => note.remove();
  }, [fcgNote]);

  // Leaving the page as Brightspace made it, whenever we go away.
  useEffect(
    () => () => {
      table.current?.restore();
      for (const el of page.finalBlock) el.classList.remove(HIDDEN);
    },
    [],
  );

  if (!settings?.enabled) return null;

  let banner;
  if (!settings.consent) {
    banner = <Consent settings={settings} />;
  } else if (course?.policy) {
    banner = (
      <Rules
        course={course}
        itemNames={model ? model.groups.flatMap((g) => g.items.map((i) => i.name)) : []}
        editing={editing}
        onEditing={setEditing}
        onReplace={(file) => void uploadSyllabus(ref, file, true)}
      />
    );
  } else if (course?.status === 'needs-syllabus') {
    banner = <UploadZone error={course.error} onFile={(file) => void uploadSyllabus(ref, file, false)} />;
  } else if (!canCallModel(settings)) {
    banner = <KeyWarning text={copy.needKeyCourse} />;
  } else {
    banner = <ScanProgress step={course?.step} />;
  }

  return (
    <>
      <div class="pn-banner">{banner}</div>
      {model ? <Card ou={page.ou} /> : null}
      {active && native && !fcgNote ? (
        <div class="pn-final">
          <div class="pn-final-title" role="heading" aria-level={2}>{native.title}</div>
          {native.fields.map((x) => (
            <div key={x.label}>
              <div class="pn-final-label">{x.label}</div>
              <div>{x.value}</div>
            </div>
          ))}
        </div>
      ) : null}
    </>
  );
}

async function main() {
  let page: GradesPageDom | null = null;
  try {
    page = locateGradesPage(document);
  } catch (e) {
    console.warn('[Syllabuddy] grades page not recognised', e);
  }
  if (!page) return;

  const settings = await connect();
  if (!settings) return;

  let grades: GradesSnapshot | null = null;
  try {
    grades = parseGrades(document, page.ou);
  } catch (e) {
    console.warn('[Syllabuddy] grade table not readable', e);
  }

  // Known state first, so a returning student never sees a "reading" flash.
  const known = await send({ type: 'course.get', ou: page.ou });
  if (known.ok && known.data) setCourse(known.data);

  const host = document.createElement('div');
  host.className = 'pn-root pn-grades';
  page.insert.parent.insertBefore(host, page.insert.before);
  render(<GradesApp page={page} grades={grades} />, host);
}

void main();
