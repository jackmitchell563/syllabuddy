/**
 * What the table enhancer renders into the Weight column. Both follow the calculator by themselves,
 * so dragging a slider never rebuilds a row (see ../table.ts).
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { copy } from '../../../shared/copy';
import type { ModelGroup, Rule } from '../../../shared/types';
import { fmtWeight } from '../../../shared/util';
import { useStore } from '../../store';
import { LinkButton, Popover } from '../../ui/controls';
import { RuleQuote } from '../Rules';
import { calc, derive } from '../calc';

const PANEL_ROOM = 260;

/** An item's weight, and the "dropped" tag with the greyed row while the current slider values drop it (D14, B5). */
export function ItemWeight({ id, row }: { id: string; row: HTMLElement }) {
  const state = useStore(calc, (s) => s);
  const d = derive(state);
  const dropped = !!d?.dropped.has(id);
  // Layout effect: the row greys in the same frame the tag appears.
  useLayoutEffect(() => {
    row.classList.toggle('pn-dropped', dropped);
    return () => row.classList.remove('pn-dropped');
  }, [dropped]);
  const weight = d?.weights[id];
  return (
    <>
      {dropped ? <span class="pn-tag">{copy.dropped}</span> : null}
      {weight == null ? '' : `${fmtWeight(weight)}%`}
    </>
  );
}

/**
 * A group's weight with its group-level rule ("lowest dropped", "extra credit"). The weight is a quiet
 * button: it opens the syllabus sentence behind the rule, with an Edit link (D8).
 */
export function GroupWeight({ group, rule, onEdit }: { group: ModelGroup; rule: Rule | undefined; onEdit: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  // Where the panel hangs, in viewport coordinates, and whether it opens upwards; null while closed.
  const [at, setAt] = useState<{ left: number; top: number; up: boolean } | null>(null);
  const close = () => setAt(null);
  // The panel is fixed to the viewport (Brightspace's table wrapper clips overflow), so it closes when the page moves under it.
  useEffect(() => {
    if (!at) return;
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [at != null]);
  const text = `${fmtWeight(group.weight)}%`;
  return (
    <>
      {group.dropLowest > 0 ? <span class="pn-tag">{copy.lowestDropped(group.dropLowest)}</span> : null}
      {group.extraCredit ? <span class="pn-tag">{copy.extraCredit}</span> : null}
      {rule ? (
        <>
          <button
            ref={button}
            type="button"
            class="pn-wbtn"
            aria-haspopup="dialog"
            aria-expanded={at != null}
            // The panel closes on any mousedown outside it; without this the click that follows would reopen it.
            onMouseDown={(e) => e.stopPropagation()}
            onClick={() => {
              if (at) return close();
              const r = button.current!.getBoundingClientRect();
              // Near the bottom of the window the panel opens above the weight instead (PANEL_ROOM is its height limit in table.css, plus a margin).
              const below = window.innerHeight - r.bottom;
              const up = below < PANEL_ROOM && r.top > below;
              setAt({ left: r.right, top: up ? r.top : r.bottom, up });
            }}
          >
            {text}
          </button>
          {at ? (
            <span class={`pn-pop${at.up ? ' pn-pop-up' : ''}`} style={{ left: `${at.left}px`, top: `${at.top}px` }}>
              <Popover open onClose={close} label={group.name}>
                <RuleQuote rule={rule} />
                <LinkButton onClick={() => { close(); onEdit(); }}>{copy.edit}</LinkButton>
              </Popover>
            </span>
          ) : null}
        </>
      ) : (
        text
      )}
    </>
  );
}
