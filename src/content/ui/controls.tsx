/**
 * Plain controls styled to match Brightspace's own (see ui.css and reference/dom-contract.md).
 * Real <button>, <input> and <select> elements: keyboard and screen readers work without extra code.
 */
import type { ComponentChildren, JSX } from 'preact';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { createPortal } from 'preact/compat';
import { copy } from '../../shared/copy';
import { send } from '../../shared/messages';
import type { ScanStep } from '../../shared/types';

export function openSettings(): void {
  void send({ type: 'options.open' });
}

interface ButtonProps {
  primary?: boolean;
  disabled?: boolean;
  onClick?: (e: MouseEvent) => void;
  children: ComponentChildren;
  type?: 'button' | 'submit';
  /** Smaller, for use inside table rows and the rules list. */
  small?: boolean;
}

export function Button({ primary, disabled, onClick, children, type = 'button', small }: ButtonProps) {
  return (
    // .d2l-button is Brightspace's own class: the page's stylesheet draws it, including the `primary` attribute.
    <button
      type={type}
      class={`d2l-button pn-btn${small ? ' pn-btn-small' : ''}`}
      {...(primary ? { primary: true } : {})}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

/** A button that reads as a native link. */
export function LinkButton(props: { onClick?: (e: MouseEvent) => void; children: ComponentChildren; disabled?: boolean; label?: string }) {
  return (
    <button type="button" class="pn-link" onClick={props.onClick} disabled={props.disabled} aria-label={props.label}>
      {props.children}
    </button>
  );
}

interface FieldProps {
  label: string;
  /** Hide the label visually (it stays for screen readers). */
  hideLabel?: boolean;
  /** Fixed, non-editable text after the field, e.g. "%". */
  suffix?: string;
  /** Narrow field for numbers. */
  narrow?: boolean;
}

export function TextField(
  props: FieldProps & {
    value: string;
    onInput: (value: string) => void;
    placeholder?: string;
    type?: 'text' | 'password' | 'url';
    disabled?: boolean;
    onEnter?: () => void;
  },
) {
  const id = useId();
  return (
    <span class={`pn-field${props.narrow ? ' pn-field-narrow' : ''}`}>
      <label class={props.hideLabel ? 'pn-sr' : 'd2l-label'} for={id}>{props.label}</label>
      <span class="pn-field-row">
        <input
          id={id}
          class="d2l-edit"
          // Preact types the input by its literal type; all three behave as text inputs here.
          type={(props.type ?? 'text') as 'text'}
          value={props.value}
          placeholder={props.placeholder}
          disabled={props.disabled}
          autocomplete="off"
          spellcheck={false}
          onInput={(e) => props.onInput((e.target as HTMLInputElement).value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && props.onEnter) { e.preventDefault(); props.onEnter(); } }}
        />
        {props.suffix ? <span class="pn-suffix">{props.suffix}</span> : null}
      </span>
    </span>
  );
}

export function NumberField(
  props: FieldProps & { value: number | null; onInput: (value: number | null) => void; min?: number; max?: number; step?: number },
) {
  const id = useId();
  return (
    <span class="pn-field pn-field-narrow">
      <label class={props.hideLabel ? 'pn-sr' : 'd2l-label'} for={id}>{props.label}</label>
      <span class="pn-field-row">
        <input
          id={id}
          class="d2l-edit"
          type="number"
          inputMode="decimal"
          value={props.value ?? ''}
          min={props.min}
          max={props.max}
          step={props.step ?? 'any'}
          onInput={(e) => {
            const raw = (e.target as HTMLInputElement).value;
            const n = raw === '' ? null : Number(raw);
            props.onInput(n != null && Number.isFinite(n) ? n : null);
          }}
        />
        {props.suffix ? <span class="pn-suffix">{props.suffix}</span> : null}
      </span>
    </span>
  );
}

export function SelectField<T extends string>(
  props: FieldProps & { value: T; options: { value: T; label: string }[]; onChange: (value: T) => void },
) {
  const id = useId();
  return (
    <span class="pn-field pn-field-auto">
      <label class={props.hideLabel ? 'pn-sr' : 'd2l-label'} for={id}>{props.label}</label>
      <select id={id} class="d2l-select" value={props.value} onChange={(e) => props.onChange((e.target as HTMLSelectElement).value as T)}>
        {props.options.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </span>
  );
}

/**
 * Instant tooltip (CONTEXT.md D15: no hover delay). Shows on hover and on keyboard focus,
 * hides on leave, blur and Escape. The text is also the child's accessible description.
 */
export function Tip({ text, children }: { text: string; children: ComponentChildren }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span
      class="pn-tip-anchor"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onFocusCapture={() => setOpen(true)}
      onBlurCapture={() => setOpen(false)}
      onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
      aria-describedby={id}
    >
      {children}
      <span id={id} role="tooltip" class={`pn-tip${open ? ' pn-tip-open' : ''}`}>{text}</span>
    </span>
  );
}

/** Small panel under an anchor element. Closes on outside click and Escape. */
export function Popover(props: { open: boolean; onClose: () => void; children: ComponentChildren; label: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!props.open) return;
    const onDown = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) props.onClose(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') props.onClose(); };
    // Next tick: the click that opened it must not close it.
    const t = setTimeout(() => document.addEventListener('mousedown', onDown), 0);
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(t); document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey); };
  }, [props.open]);
  if (!props.open) return null;
  return (
    <div ref={ref} class="pn-popover" role="dialog" aria-label={props.label}>
      {props.children}
    </div>
  );
}

/**
 * Our own confirmation dialog (CONTEXT.md D14: never a browser dialog).
 * Focus moves in, Tab stays inside, Escape closes, focus returns to the opener.
 */
export function Modal(props: { title: string; onClose: () => void; children: ComponentChildren; actions: ComponentChildren }) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useLayoutEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    const focusables = () =>
      Array.from(ref.current?.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])') ?? []).filter(
        (el) => !el.hasAttribute('disabled'),
      );
    focusables()[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); props.onClose(); return; }
      if (e.key !== 'Tab') return;
      const f = focusables();
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); opener?.focus?.(); };
  }, []);
  const dialog: JSX.Element = (
    <div class="pn-modal-backdrop pn-root" onMouseDown={(e) => { if (e.target === e.currentTarget) props.onClose(); }}>
      <div ref={ref} class="pn-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} class="pn-modal-title">{props.title}</h2>
        <div class="pn-modal-body">{props.children}</div>
        <div class="pn-modal-actions">{props.actions}</div>
      </div>
    </div>
  );
  return createPortal(dialog, document.body);
}

/**
 * Where each step starts on the bar, in percent. A real step change moves the bar at least this far,
 * and the step named under the bar is the one the bar has reached.
 */
const SCAN_FLOOR: Record<ScanStep, number> = { finding: 0, downloading: 8, parsing: 15, waiting: 25, outlining: 55, finalizing: 85 };
export const SCAN_ORDER = Object.keys(SCAN_FLOOR) as ScanStep[];
/** The bar never fills by itself: the banner is replaced when the scan ends. */
const SCAN_CAP = 96;

/**
 * The scan's progress bar with a step named under it.
 * Its movement is the usual trick, not a measurement: every so often it covers a random small share of
 * what is left, so it starts fast, keeps slowing, and never moves in even steps.
 * The step named follows the bar, so it is never behind the real step but is often ahead of it: most
 * real steps pass in an instant and the model call takes nearly all the time.
 * @param prefix shown before the step, e.g. a course code.
 */
export function ScanProgress({ step, prefix }: { step: ScanStep | null | undefined; prefix?: string }) {
  const [crept, setCrept] = useState(3);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      setCrept((p) => p + (SCAN_CAP - p) * (0.015 + Math.random() * 0.06));
      timer = setTimeout(tick, 400 + Math.random() * 600);
    };
    timer = setTimeout(tick, 200);
    return () => clearTimeout(timer);
  }, []);
  const at = Math.max(crept, step ? SCAN_FLOOR[step] : 0);
  const shown = SCAN_ORDER.findLast((s) => SCAN_FLOOR[s] <= at)!;
  return (
    <div class="pn-scan">
      <div class="pn-scan-bar" aria-hidden="true">
        <div class="pn-scan-fill" style={{ width: `${at}%` }} />
      </div>
      <div class="pn-line pn-muted" role="status">{prefix ? `${prefix} · ` : ''}{copy.scanStep[shown]}</div>
    </div>
  );
}
