/**
 * Enhances Brightspace's own grade table in place (reference/architecture.md section 3.4).
 * We never build a second table: native links, feedback and styling survive, and if anything here
 * fails the student still has the table Brightspace rendered.
 *
 * Contract for the implementation:
 *  - `update()` is idempotent and may be called on every model change (a rule edit, a new mapping).
 *    It must leave the table exactly as a fresh `enhance + update` would.
 *  - Values that change while dragging (the slider, the number, weights, the "dropped" tag) must not
 *    rebuild rows: render small Preact components into the cells and let them follow the `calc` store
 *    (see ItemControls.tsx and calc.ts `derive()`).
 *  - `restore()` puts the table back exactly as Brightspace rendered it: original row order, hidden
 *    rows shown, added rows/cells/classes removed, native cell contents back.
 *  - Never throw. If the table does not look as expected, do nothing and return a no-op handle.
 *
 * How it is done: `update()` undoes the previous pass and builds again from the native table, which is
 * what makes it idempotent. Each syllabus group becomes its own <tbody> so its heading can be a real
 * <th scope="rowgroup">. Everything we add carries the class `pn-own` (the page readers skip it).
 */
import { h, render, type ComponentChild } from 'preact';
import type { GradesPageDom } from '../../brightspace';
import { gradeColumns, readRows, type NativeRow } from '../../brightspace/grades-dom';
import { copy } from '../../shared/copy';
import type { CourseModel, ModelItem, Policy } from '../../shared/types';
import { fmtWeight } from '../../shared/util';
import { ItemNumber, ItemSlider } from './ItemControls';
import { GroupWeight, ItemWeight } from './table/cells';

export interface TableContext {
  policy: Policy;
  /** Opens a rule in the rules component's editor (used by the group heading's "Edit"). */
  onEditRule: (ruleId: string) => void;
}

export interface TableHandle {
  update(model: CourseModel, ctx: TableContext): void;
  restore(): void;
}

const NOOP: TableHandle = { update() {}, restore() {} };
const HIDDEN = 'pn-native-hidden';
// Brightspace's table wrapper keeps these on the last cell and row by itself, one frame after rows change.
// Saved pages and tests have no wrapper running, and the borders hang on them, so we set them too.
const LAST_CELL = 'd2l-table-cell-last';
const LAST_ROW = 'd2l-table-row-last';
// Instructor feedback renders inside its own shadow root, where page CSS cannot reach, with a paragraph's
// margins above and below. This goes in with it: the label and the first paragraph share one line.
const FEEDBACK_CSS = `
:host, .d2l-html-block-rendered { display: block !important; }
.feedback-container .name { display: inline; margin: 0 0.4rem 0 0; font-size: 0.7rem; line-height: 1; color: var(--pn-muted, #494c4e); }
.feedback-container .feedback { display: inline; }
.feedback-container .feedback > * { margin: 0.2rem 0 0 !important; }
.feedback-container .feedback > :first-child { display: inline; margin: 0 !important; }
:host(:not([data-pn-open])) .feedback-container { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 1; overflow: hidden; }
@media print { .feedback-container { display: block !important; } }
`;
const OPEN = 'data-pn-open';

export function enhanceTable(page: GradesPageDom): TableHandle {
  try {
    const table = page.table;
    const doc = table.ownerDocument;
    const cols = gradeColumns(table);
    const body = cols?.header.parentElement;
    // Outside its wrapper the table's classes style nothing, and our rows would be bare.
    const wrapper = table.closest('d2l-table-wrapper');
    // The slider takes the Points cell and the number the Grade cell; a gradebook that hides one still gets both.
    const sliderAt = cols ? [cols.points, cols.weight, cols.grade].find((i) => i >= 0) : undefined;
    if (!cols || !body || !wrapper || sliderAt == null) return NOOP;
    const numberAt = cols.grade >= 0 ? cols.grade : sliderAt;

    // Read once, while the table is still as Brightspace made it.
    const natives = readRows(table);
    const original = [...body.childNodes];

    let active = false;
    const roots: Element[] = [];
    const added: Element[] = [];
    const wrapped: HTMLElement[] = [];
    const classes = new Map<Element, string | null>();
    const spans = new Map<HTMLTableCellElement, number>();
    const renamed = new Map<Element, string | null>();
    const feedback: { block: Element; text: Element; toggle: HTMLButtonElement }[] = [];
    /** Shows "more" only where the feedback does not fit on its one line. Measured with the toggle out of the way. */
    const fit = () => {
      for (const f of feedback) {
        if (f.block.hasAttribute(OPEN)) continue;
        f.toggle.hidden = true;
        f.toggle.hidden = f.text.scrollHeight <= f.text.clientHeight + 1;
      }
    };
    // Column widths follow the window, and with them what fits.
    const resized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);

    /** Changes an element's classes, remembering what it had so restore() can put that back to the letter. */
    const mark = (el: Element, add: string[], remove: string[] = []) => {
      if (!classes.has(el)) classes.set(el, el.getAttribute('class'));
      el.classList.add(...add);
      el.classList.remove(...remove);
    };
    const own = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = ''): HTMLElementTagNameMap[K] => {
      const el = doc.createElement(tag);
      el.className = `pn-own ${cls}`.trim();
      added.push(el);
      return el;
    };
    /** Appends our Weight cell to a row. */
    const weigh = (row: HTMLTableRowElement, content: ComponentChild, tag: 'td' | 'th' = 'td', cls = 'pn-wt d_gn d_gr d_gt') => {
      const last = row.lastElementChild;
      if (last?.classList.contains(LAST_CELL)) mark(last, [], [LAST_CELL]);
      const cell = own(tag, `${cls} ${LAST_CELL}`);
      if (typeof content === 'string') cell.textContent = content;
      else if (content) {
        render(content, cell);
        roots.push(cell);
      }
      row.append(cell);
      return cell;
    };
    /** Puts controls into a cell. What Brightspace had there is hidden, never deleted. */
    const put = (cell: Element, ...controls: ComponentChild[]) => {
      if (cell.childNodes.length) {
        const keep = doc.createElement('span');
        keep.className = HIDDEN;
        keep.append(...cell.childNodes);
        cell.append(keep);
        wrapped.push(keep);
      }
      for (const control of controls) {
        const mount = own('div');
        cell.append(mount);
        render(control, mount);
        roots.push(mount);
      }
    };
    const heading = (name: string, weight: ComponentChild) => {
      // d_ggl1 is Brightspace's own category-row class: the page tints it.
      const row = own('tr', 'pn-row d_ggl1');
      const th = doc.createElement('th');
      th.scope = 'rowgroup';
      th.colSpan = cols.span;
      th.className = 'd_gt d_ich d2l-table-cell-first';
      th.textContent = name;
      row.append(th);
      weigh(row, weight);
      return row;
    };
    /**
     * Brightspace indents an item under one of its categories with an empty cell. Our grouping replaces
     * its categories, so the indent cell is hidden and the name takes its room, like a top-level item's.
     */
    const flatten = (r: NativeRow) => {
      if (!r.indent.length) return;
      for (const cell of r.indent) mark(cell, [HIDDEN]);
      const name = r.byColumn[0];
      spans.set(name, name.colSpan);
      name.colSpan = cols.nameSpan;
      // Not Brightspace's own first-cell class: its table component keeps that on the row's first cell, the hidden one.
      mark(name, ['pn-first']);
    };
    /** A row for an item Brightspace does not list, with the classes of a native row. */
    const blank = (item: ModelItem) => {
      const row = own('tr');
      const cells = Array.from({ length: cols.count }, (_, i) => {
        const cell = doc.createElement(i ? 'td' : 'th');
        cell.className = i === 0 ? 'd_gt d_ich d2l-table-cell-first' : i === cols.comments ? 'd_gt' : 'd_gn d_gr d_gt';
        return cell;
      });
      (cells[0] as HTMLTableCellElement).scope = 'row';
      cells[0].colSpan = cols.nameSpan;
      const name = doc.createElement('label');
      name.textContent = item.name;
      cells[0].append(name);
      if (!item.onBrightspace) {
        const tag = doc.createElement('span');
        tag.className = 'pn-tag';
        tag.textContent = copy.notOnBrightspace;
        cells[0].append(tag);
      }
      row.append(...cells);
      return { row, cells };
    };

    const restore = () => {
      if (!active) return;
      active = false;
      resized?.disconnect();
      for (const f of feedback.splice(0)) f.block.removeAttribute(OPEN);
      for (const el of roots.splice(0)) render(null, el);
      for (const keep of wrapped.splice(0)) keep.replaceWith(...keep.childNodes);
      body.append(...original);
      for (const el of added.splice(0)) el.remove();
      for (const [el, cls] of classes) {
        if (cls == null) el.removeAttribute('class');
        else el.setAttribute('class', cls);
      }
      classes.clear();
      for (const [cell, span] of spans) cell.colSpan = span;
      spans.clear();
      for (const [label, text] of renamed) label.textContent = text;
      renamed.clear();
    };

    const build = (model: CourseModel, ctx: TableContext) => {
      active = true;
      // Compact rows (D6): the class sets the wrapper's own padding variable (table.css).
      mark(wrapper, ['pn-compact']);
      mark(table, ['pn-table']);
      const head = weigh(cols.header, copy.colWeight, 'th', 'd_hch d_gr');
      head.scope = 'col';
      for (const block of table.querySelectorAll('d2l-html-block')) {
        if (!block.shadowRoot) continue;
        const style = own('style');
        style.textContent = FEEDBACK_CSS;
        block.shadowRoot.append(style);
        const text = block.shadowRoot.querySelector('.feedback-container');
        if (!text) continue;
        // Longer feedback shows one line until asked for. The toggle sits beside the block, where page CSS reaches.
        const toggle = own('button', 'pn-link pn-more');
        toggle.type = 'button';
        const set = (open: boolean) => {
          block.toggleAttribute(OPEN, open);
          toggle.textContent = open ? copy.feedbackLess : copy.feedbackMore;
          toggle.setAttribute('aria-expanded', String(open));
        };
        toggle.onclick = () => set(!block.hasAttribute(OPEN));
        set(false);
        block.after(toggle);
        feedback.push({ block, text, toggle });
      }
      fit();
      resized?.observe(table);

      const byKey = new Map(natives.filter((r) => r.kind === 'item').map((r) => [r.key!, r]));
      const placed = new Set<HTMLTableRowElement>();
      for (const group of model.groups) {
        const section = own('tbody');
        const multi = group.items.length > 1;
        const groupWeight = () =>
          h(GroupWeight, { group, rule: ctx.policy.rules.find((r) => r.id === group.id), onEdit: () => ctx.onEditRule(group.id) });
        if (multi) section.append(heading(group.name, groupWeight()));
        for (const item of group.items) {
          const found = item.gradeKey != null ? byKey.get(item.gradeKey) : undefined;
          const native = found && !placed.has(found.row) ? found : null;
          const made = native ? null : blank(item);
          const row = native ? native.row : made!.row;
          const cell = (i: number): Element | null => (i < 0 ? null : made ? made.cells[i] : native!.byColumn[i] ?? null);
          if (native) flatten(native);
          // An "Untitled" row shows the name found for it (nameUntitled).
          const label = native && native.name !== item.name ? native.cells.name.querySelector('label') : null;
          if (label) {
            renamed.set(label, label.textContent);
            label.textContent = item.name;
          }
          placed.add(row);
          // pn-row gives the row our colour variables; pn-in indents it under its group heading (D14).
          mark(row, multi ? ['pn-row', 'pn-in'] : ['pn-row']);
          if (item.score == null) {
            const slider = cell(sliderAt);
            const number = cell(numberAt);
            if (slider && slider === number) put(slider, h(ItemSlider, { id: item.id }), h(ItemNumber, { id: item.id }));
            else {
              if (slider) put(slider, h(ItemSlider, { id: item.id }));
              if (number) put(number, h(ItemNumber, { id: item.id }));
            }
            // "Weight Achieved" says nothing about a score that does not exist yet.
            const achieved = cell(cols.weight);
            if (achieved && achieved !== slider) put(achieved);
          } else {
            // A weighted gradebook leaves a graded item's Grade cell empty. The sliders put a percentage in
            // that column, so every row gets one, written as Brightspace writes it ("87.5 %").
            const grade = cell(cols.grade);
            if (grade && !grade.textContent?.trim()) {
              const pct = own('span');
              pct.textContent = `${fmtWeight(item.score)} %`;
              grade.append(pct);
            }
          }
          // A one-item group is its own heading: its weight is the group's.
          weigh(row, multi ? h(ItemWeight, { id: item.id, row }) : groupWeight());
          section.append(row);
        }
        table.append(section);
      }

      // Brightspace rows the syllabus does not count stay visible, last (B13).
      const rest = natives.filter((r) => r.kind === 'item' && !placed.has(r.row));
      if (rest.length) {
        const section = own('tbody');
        section.append(heading(copy.notCounted, null));
        for (const r of rest) {
          flatten(r);
          mark(r.row, ['pn-row', 'pn-in']);
          weigh(r.row, '—');
          section.append(r.row);
        }
        table.append(section);
      }
      // Brightspace's own category rows give way to our grouping.
      for (const r of natives) if (r.kind === 'category') mark(r.row, [HIDDEN]);

      const visible = [...table.rows].filter((r) => !r.classList.contains(HIDDEN));
      const last = visible[visible.length - 1];
      for (const r of visible) {
        if (r === last) mark(r, [LAST_ROW]);
        else if (r.classList.contains(LAST_ROW)) mark(r, [], [LAST_ROW]);
      }
    };

    const safely = (fn: () => void) => {
      try {
        fn();
      } catch (e) {
        console.warn('[Syllabuddy] grade table left as Brightspace made it', e);
        try {
          restore();
        } catch {
          // Nothing more to undo.
        }
      }
    };

    return {
      update: (model, ctx) => safely(() => { restore(); build(model, ctx); }),
      restore: () => safely(restore),
    };
  } catch {
    return NOOP;
  }
}
