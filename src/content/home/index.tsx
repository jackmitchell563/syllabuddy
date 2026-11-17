/**
 * Content script for the Brightspace home page (CONTEXT.md D2, D13–D15).
 * Adds one full-width widget under the welcome banner listing upcoming work across every course, and
 * on the first visit reads every course's syllabus (D7). Only on the organisation home, never a course home.
 */
import { render } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useState } from 'preact/hooks';
import { createWidgetFrame, isOrgHome, listCourses, locateHomeSlot } from '../../brightspace';
import { copy } from '../../shared/copy';
import { send } from '../../shared/messages';
import type { CourseRef } from '../../shared/types';
import { canCallModel, runCourse } from '../pipeline';
import { app, connect, setCourse, useStore } from '../store';
import { Consent, KeyWarning } from '../ui/Consent';
import { LinkButton, SCAN_ORDER, ScanProgress } from '../ui/controls';
import { EyeIcon } from '../ui/icons';
import { Upcoming, useStoredFlag } from './Upcoming';

const HIDE_WELCOME = 'pn-hide-welcome';
// Every course of a usual term at once; the cap keeps a long list from tripping the provider's rate limit.
const AT_ONCE = 6;

function HomeApp({ frame, welcome }: { frame: HTMLElement; welcome: HTMLElement | null }) {
  const settings = useStore(app, (s) => s.settings);
  const courses = useStore(app, (s) => s.courses);
  const [term, setTerm] = useState<CourseRef[] | null>(null);
  const [hidden, setHidden] = useStoredFlag('pn-home-hidden');
  const active = !!settings?.enabled && !!settings.consent;
  const show = !!settings?.enabled && !!settings.homeBanner;

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    void (async () => {
      // What we already know shows at once; then each course is brought up to date, two at a time.
      const stored = await send({ type: 'course.list' });
      if (stored.ok) stored.data.forEach(setCourse);
      const refs = await listCourses().catch(() => [] as CourseRef[]);
      if (stopped) return;
      setTerm(refs);
      const queue = [...refs];
      const worker = async () => {
        for (let c = queue.shift(); c && !stopped; c = queue.shift()) await runCourse(c);
      };
      await Promise.all(Array.from({ length: AT_ONCE }, worker));
    })();
    return () => { stopped = true; };
  }, [active, settings?.hasKey, settings?.provider]);

  // The widget frame is Brightspace's markup, created outside Preact: show or remove it as a whole.
  useEffect(() => { frame.hidden = !show; }, [show]);
  useEffect(() => { frame.classList.toggle('pn-home-hidden', hidden); }, [hidden]);
  useEffect(() => { welcome?.classList.toggle(HIDE_WELCOME, !!settings?.enabled && !!settings.hideWelcome); }, [settings?.enabled, settings?.hideWelcome]);

  if (!settings || !show) return null;
  if (!settings.consent) return <Consent settings={settings} />;

  const mine = term ? term.map((c) => courses[c.ou]).filter(Boolean) : [];
  const reading = mine.some((c) => c.status === 'finding' || c.status === 'reading') || term == null;
  const needKey = !canCallModel(settings) && (term == null || term.some((c) => !courses[c.ou]?.policy));
  const hasRows = mine.some((c) => c.policy || c.due.length);
  // Several courses are read at once: the line follows whichever is furthest along.
  const ahead = mine.filter((c) => c.step).sort((a, b) => SCAN_ORDER.indexOf(b.step!) - SCAN_ORDER.indexOf(a.step!))[0];

  // The title line is Brightspace's header, outside our render root: the hide button is portalled into it.
  const toggle = createPortal(
    <LinkButton onClick={() => setHidden(!hidden)} label={hidden ? copy.unhide : copy.hide}><EyeIcon off={hidden} /></LinkButton>,
    frame.querySelector('.d2l-homepage-header-wrapper')!,
  );
  if (hidden) return toggle;

  return (
    <>
      {toggle}
      {needKey ? <KeyWarning text={copy.needKeyHome} /> : null}
      {reading && !hasRows ? (
        <ScanProgress step={ahead?.step} prefix={ahead?.code} />
      ) : (
        <Upcoming now={new Date()} only={term?.map((c) => c.ou)} />
      )}
    </>
  );
}

async function main() {
  let place: ReturnType<typeof locateHomeSlot> = null;
  try {
    if (!isOrgHome(document)) return;
    place = locateHomeSlot(document);
  } catch (e) {
    console.warn('[Syllabuddy] home page not recognised', e);
  }
  if (!place) return;

  const settings = await connect();
  if (!settings) return;

  const frame = createWidgetFrame(document, copy.homeTitle);
  frame.root.classList.add('pn-root', 'pn-home');
  frame.root.hidden = !(settings.enabled && settings.homeBanner);
  place.slot.prepend(frame.root);
  render(<HomeApp frame={frame.root} welcome={place.welcome} />, frame.body);
}

void main();
