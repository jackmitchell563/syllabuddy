/**
 * The slider used for the target grade and for every remaining item.
 * Behaviour is the signed-off mock (reference/tandem-mock.html, CONTEXT.md D3b):
 *  - drag or click the track → onInput(value)
 *  - click the handle without dragging (or Enter/Space) → onHandleClick()  (lock / unlock)
 *  - the lock glyph lives inside the handle; there is no separate lock control
 * The component is controlled: it draws `value` and reports intent; it holds no value of its own.
 */
import { useEffect, useRef } from 'preact/hooks';
import { LockIcon } from './icons';

export interface SliderProps {
  min: number;
  max: number;
  /** Drawn clamped to [min, max]; may itself be outside (a need of 112%). */
  value: number;
  locked?: boolean;
  /** aria-label */
  label: string;
  /** aria-valuetext, e.g. "needs 90 percent" or "locked at 85 percent". */
  valueText?: string;
  /** Rounding for reported values. Default 1. 0 reports the raw position. */
  step?: number;
  ticks?: { at: number; label: string }[];
  /** The part of the track that can be reached: filled, and the handle is filled too while it stands inside. */
  reach?: { min: number; max: number };
  /** Rings ripple out from the handle until the first input: the hint that it can be dragged. */
  pulse?: boolean;
  onInput: (value: number) => void;
  onHandleClick?: () => void;
}

const DRAG_THRESHOLD = 3;

export function Slider(props: SliderProps) {
  const { min, max, value, locked, label, valueText, step = 1, ticks, reach, pulse, onInput: report, onHandleClick } = props;
  const touched = useRef(false);
  const onInput = (v: number) => {
    touched.current = true;
    report(v);
  };
  const rings = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!pulse || touched.current || globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // One ring a second. A ring already out finishes by itself (CSS) after the first input stops new ones.
    const emit = () => {
      if (touched.current) return clearInterval(timer);
      const ring = document.createElement('span');
      ring.className = 'pn-pulse';
      // Placed on the track where the handle stands now, so a ring stays behind when the handle moves on.
      ring.style.left = `${at.current}%`;
      ring.onanimationend = () => ring.remove();
      rings.current?.append(ring);
    };
    const timer = setInterval(emit, 1000);
    emit();
    return () => clearInterval(timer);
  }, [pulse]);
  // The letter the handle stands on: the highest tick at or below the value.
  const on = ticks?.reduce<{ at: number; label: string } | undefined>((best, t) => (t.at <= value && (!best || t.at > best.at) ? t : best), undefined);
  const box = useRef<HTMLDivElement>(null);
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef({ active: false, startX: 0, moved: false, onHandle: false });

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const round = (v: number) => (step > 0 ? Math.round(v / step) * step : v);
  const pct = max > min ? ((clamp(value) - min) / (max - min)) * 100 : 0;

  const valueAt = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    return clamp(round(min + ((clientX - r.left) / r.width) * (max - min)));
  };

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    drag.current = { active: true, startX: e.clientX, moved: false, onHandle: !!handle.current?.contains(e.target as Node) };
    box.current!.setPointerCapture(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d.active) return;
    if (Math.abs(e.clientX - d.startX) > DRAG_THRESHOLD) d.moved = true;
    if (d.moved) onInput(valueAt(e.clientX));
  };
  const onPointerUp = (e: PointerEvent) => {
    const d = drag.current;
    if (!d.active) return;
    d.active = false;
    if (d.moved) return;
    if (d.onHandle) onHandleClick?.();
    else onInput(valueAt(e.clientX));
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const by = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 1
      : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -1
      : e.key === 'PageUp' ? 10
      : e.key === 'PageDown' ? -10
      : 0;
    if (by) {
      e.preventDefault();
      onInput(clamp(round(clamp(value) + by * (step || 1))));
    } else if (e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      onInput(e.key === 'Home' ? min : max);
    } else if ((e.key === 'Enter' || e.key === ' ') && onHandleClick) {
      e.preventDefault();
      onHandleClick();
    }
  };

  const at = useRef(pct);
  at.current = pct;

  return (
    <div class="pn-slider-wrap">
      <div
        ref={box}
        class={`pn-slider${locked ? ' pn-slider-locked' : ''}${reach && value >= reach.min - 1e-9 && value <= reach.max + 1e-9 ? ' pn-slider-in' : ''}`}
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Math.round(clamp(value))}
        aria-valuetext={valueText}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={() => (drag.current.active = false)}
        onKeyDown={onKeyDown}
      >
        <div class="pn-slider-track" />
        {reach && max > min ? (
          <div class="pn-slider-reach" style={{ left: `${((clamp(reach.min) - min) / (max - min)) * 100}%`, right: `${((max - clamp(reach.max)) / (max - min)) * 100}%` }} />
        ) : null}
        {pulse ? <span ref={rings} class="pn-pulses" /> : null}
        <div ref={handle} class="pn-slider-handle" style={{ left: `${pct}%` }}>
          {locked ? <LockIcon /> : null}
        </div>
      </div>
      {ticks && ticks.length > 0 ? (
        <div class="pn-slider-ticks" aria-hidden="true">
          {ticks.map((t) => (
            <span key={t.label} class={`${t === on ? 'pn-tick-on' : ''}${reach && t.at >= reach.min - 1e-9 && t.at <= reach.max + 1e-9 ? ' pn-tick-in' : ''}`} onClick={() => onInput(t.at)} style={{ left: `${max > min ? ((t.at - min) / (max - min)) * 100 : 0}%` }}>{t.label}</span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
