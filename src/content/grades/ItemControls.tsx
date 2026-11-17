/**
 * The two controls a remaining item gets in its table row (CONTEXT.md D5): the slider, and the
 * editable number beside it with a fixed "%" outside the field. Both read and write the same
 * calculator state, so they move in tandem with each other and with the target slider.
 */
import { useState } from 'preact/hooks';
import { copy } from '../../shared/copy';
import { useStore } from '../store';
import { Slider } from '../ui/Slider';
import { calc, derive, lockItem, unlockItem } from './calc';

export function ItemSlider({ id }: { id: string }) {
  const state = useStore(calc, (s) => s);
  const row = derive(state)?.rows[id];
  if (!row) return null;
  const valueText = row.locked
    ? `locked at ${row.shown} percent`
    : row.shown == null
      ? 'any score will do'
      : `needs ${row.shown} percent`;
  return (
    // The id lets the card bring a row a scenario changed into view.
    <div data-pn-item={id}>
    <Slider
      min={0}
      max={100}
      value={row.position}
      locked={row.locked}
      label={copy.sliderLabel(row.item.name)}
      valueText={valueText}
      onInput={(v) => lockItem(id, v)}
      // Clicking a locked handle unlocks it; clicking an unlocked one locks it where it stands.
      // Extra credit is always the student's own value, so there is nothing to unlock.
      onHandleClick={() => {
        if (!row.locked) lockItem(id, row.position);
        else if (!row.item.extraCredit) unlockItem(id);
      }}
    />
    </div>
  );
}

export function ItemNumber({ id }: { id: string }) {
  const state = useStore(calc, (s) => s);
  const row = derive(state)?.rows[id];
  // While the field has focus it shows what the student is typing, not what the calculator computes.
  const [draft, setDraft] = useState<string | null>(null);
  if (!row) return null;
  const computed = row.shown == null ? copy.any : String(row.shown);
  const showPercent = draft != null || row.shown != null;
  return (
    <span class={`pn-num${row.over && !row.locked ? ' pn-num-over' : ''}${row.locked ? ' pn-num-locked' : ''}`}>
      <input
        class="pn-num-input"
        type="text"
        inputMode="numeric"
        aria-label={copy.numberLabel(row.item.name)}
        value={draft ?? computed}
        onFocus={(e) => { setDraft(row.locked ? String(row.shown) : ''); requestAnimationFrame(() => (e.target as HTMLInputElement).select()); }}
        onInput={(e) => {
          const raw = (e.target as HTMLInputElement).value;
          setDraft(raw);
          const n = parseFloat(raw);
          if (Number.isFinite(n)) lockItem(id, n);
        }}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') (e.target as HTMLInputElement).blur(); }}
      />
      {/* The % sign is outside the field and cannot be edited. */}
      <span class="pn-num-pct" aria-hidden="true">{showPercent ? '%' : ''}</span>
    </span>
  );
}
