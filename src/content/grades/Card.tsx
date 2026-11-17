/**
 * The course card (CONTEXT.md D3, D3b, D8b, D11): the current grade, the target slider with its caption,
 * and the one text line.
 */
import { useEffect, useRef, useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import { remainingItems } from '../../shared/engine';
import { send } from '../../shared/messages';
import type { AppError, AskResult, CourseModel } from '../../shared/types';
import { fmtPct } from '../../shared/util';
import { useStore } from '../store';
import { KeyWarning } from '../ui/Consent';
import { Slider } from '../ui/Slider';
import { Spinner } from '../ui/icons';
import { applyScenario, calc, derive, setTarget } from './calc';
import { readHistory, remember, step } from './history';

type AskOutput = { kind: 'answer'; answer: string; quote: string | null; page: number | null } | { kind: 'unclear' } | { kind: 'scenario' } | { kind: 'error'; error: AppError } | null;

function AskLine({ ou, model }: { ou: string; model: CourseModel }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<AskOutput>(null);
  // Up and down walk the lines sent before; `draft` is what was being typed when the walk began.
  const recall = useRef<{ lines: string[]; at: number; draft: string } | null>(null);
  const onArrow = (e: KeyboardEvent) => {
    const r = (recall.current ??= (() => { const lines = readHistory(ou); return { lines, at: lines.length, draft: text }; })());
    const to = step(r.lines, r.at, e.key as 'ArrowUp' | 'ArrowDown');
    if (to == null) return;
    e.preventDefault();
    r.at = to;
    setText(to === r.lines.length ? r.draft : r.lines[to]);
  };

  const submit = async () => {
    const line = text.trim();
    if (!line || busy) return;
    remember(ou, line);
    recall.current = null;
    setBusy(true);
    const groupName = new Map(model.groups.map((g) => [g.id, g.name]));
    const items = remainingItems(model).map((i) => ({ id: i.id, name: i.name, group: groupName.get(i.groupId) ?? '' }));
    const reply = await send({ type: 'ask', ou, text: line, items });
    setBusy(false);
    if (!reply.ok) { setOut({ kind: 'error', error: reply.error }); return; }
    const r: AskResult = reply.data;
    if (r.kind === 'scenario' && (r.sets.length || r.target != null)) {
      // The answer to a scenario is the sliders and the caption changing; the line only points at them (D11).
      applyScenario(r.sets, r.target);
      setOut({ kind: 'scenario' });
      // Once the sliders have redrawn, the topmost row the line named comes to the middle of the screen
      // (the first slider when it only named a grade, since every unlocked row moved).
      // Not while the bar is pinned: the student is already down in the table, and the bar shows the result.
      if (!document.querySelector('.pn-pin.pn-stuck')) requestAnimationFrame(() => {
        const sliders = [...document.querySelectorAll<HTMLElement>('[data-pn-item]')];
        const top = sliders.find((el) => r.sets.some((s) => s.itemId === el.dataset.pnItem)) ?? sliders[0];
        top?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      });
      setText('');
    } else if (r.kind === 'answer' && r.answer) {
      setOut({ kind: 'answer', answer: r.answer, quote: r.quote, page: r.page });
    } else {
      setOut({ kind: 'unclear' });
    }
  };

  return (
    <div class="pn-ask">
      <div class="pn-ask-row">
        <label class="pn-sr" for="pn-ask-input">{copy.askLabel}</label>
        <input
          id="pn-ask-input"
          class="d2l-edit pn-ask-input"
          type="text"
          value={text}
          placeholder={copy.askPlaceholder}
          disabled={busy}
          autocomplete="off"
          onInput={(e) => { recall.current = null; setText((e.target as HTMLInputElement).value); }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') { e.preventDefault(); void submit(); }
            else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') onArrow(e);
          }}
        />
        {busy ? <Spinner /> : null}
      </div>
      <div class="pn-ask-out" aria-live="polite">
        {out?.kind === 'answer' ? (
          <>
            <div class="pn-line">{out.answer}</div>
            {out.quote ? (
              <div class="pn-line pn-muted">
                “{out.quote}”{out.page != null ? ` · ${copy.page(out.page)}` : ''}
              </div>
            ) : null}
          </>
        ) : out?.kind === 'unclear' ? (
          <div class="pn-line">{copy.askUnclear}</div>
        ) : out?.kind === 'scenario' ? (
          <div class="pn-line">{copy.askScenario}</div>
        ) : out?.kind === 'error' ? (
          out.error.code === 'no-key' ? <KeyWarning text={copy.needKeyAsk} /> : <div class="pn-line pn-danger">{out.error.message}</div>
        ) : null}
      </div>
    </div>
  );
}

export function Card({ ou }: { ou: string }) {
  const state = useStore(calc, (s) => s);
  const d = derive(state);
  const model = state.model;
  // The drag hint shows until the student has moved this course's target once, ever. A display flag only,
  // so it lives in the page's own storage. Read once: rings already out finish after the first move.
  const hintKey = `pn-dragged:${ou}`;
  const [hint] = useState(() => { try { return localStorage.getItem(hintKey) == null; } catch { return true; } });
  const moved = useRef(false);
  const onTarget = (v: number) => {
    if (!moved.current) {
      moved.current = true;
      try { localStorage.setItem(hintKey, '1'); } catch { /* storage blocked: the hint returns next visit */ }
    }
    setTarget(v);
  };
  // The caption, target and text line stay at the top of the window once the page scrolls past them (CSS sticky).
  // `stuck` only adds the line under the bar; nothing moves when it changes.
  const sentinel = useRef<HTMLDivElement>(null);
  const [stuck, setStuck] = useState(false);
  const shown = !!d && !!model;
  useEffect(() => {
    if (!sentinel.current || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver(([entry]) => setStuck(!entry.isIntersecting && entry.boundingClientRect.top < 0));
    seen.observe(sentinel.current);
    return () => seen.disconnect();
  }, [shown]);
  if (!d || !model) return null;
  const s = d.standing;
  const status = model.confirmed ? '' : ` · ${copy.unconfirmed}`;
  const scaleNote = model.scaleIsDefault ? ` · ${copy.usingDefaultScale}` : '';

  return (
    <section class="pn-card" aria-label="Where you stand">
      <div class="pn-now">
        <div class="pn-now-box">
          <div class="pn-now-label">{copy.currentGrade}{status}</div>
          {s.pct != null && s.letter
            ? <div class="pn-letter">{s.letter}</div>
            : <div class="pn-letter pn-letter-none">{copy.noGrades}</div>}
        </div>
        <div class="pn-card-sub">
          {s.pct != null && s.letter ? copy.onGraded(fmtPct(s.pct), fmtPct(s.weightIn)) : copy.noneIn}{scaleNote}
        </div>
      </div>

      <div class="pn-card-rule" />
      {/* An empty line that leaves the window exactly when the bar below starts to stick. */}
      <div ref={sentinel} />
      <div class={`pn-pin${stuck ? ' pn-stuck' : ''}`}>
      <div class="pn-caption" aria-live="polite">{d.caption}</div>
      <div class="pn-target">
        <Slider
          min={d.axis.min}
          max={d.axis.max}
          value={d.target}
          locked={d.targetLocked}
          label={copy.targetLabel}
          valueText={d.caption}
          step={0}
          ticks={d.ticks}
          reach={d.reach}
          pulse={hint && d.hasRemaining}
          onInput={onTarget}
        />
      </div>

      <AskLine ou={ou} model={model} />
      </div>
    </section>
  );
}
