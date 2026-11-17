/** The My Grades page: its landmarks and its table. Details: reference/dom-contract.md sections 3-5. */
import type { FinalGrade, GradeItem, GradesSnapshot } from '../shared/types';
import { makeKeys } from '../shared/util';

/** Handles to the parts of the live My Grades page the UI needs. */
export interface GradesPageDom {
  ou: string;
  courseTitle: string;
  /** Where our root element goes: under the "Grades" heading, above Brightspace's final-grade block. */
  insert: { parent: Element; before: Element | null };
  /** Every element of Brightspace's own final-grade block, so it can be hidden and shown as a unit. Empty when the page has none. */
  finalBlock: HTMLElement[];
  /** The native grade table. */
  table: HTMLTableElement;
}

/** What the table enhancer adds carries this class; the readers below skip it, so an enhanced table reads like the native one. */
const OURS = 'pn-own';

/** Visible text: NBSP → space, whitespace collapsed. Never includes shadow-root content, nor anything we added. */
function txt(el: Element | null | undefined): string {
  if (!el) return '';
  let node: Element = el;
  if (el.querySelector(`.${OURS}`)) {
    node = el.cloneNode(true) as Element;
    node.querySelectorAll(`.${OURS}`).forEach((x) => x.remove());
  }
  return (node.textContent ?? '').replace(/ /g, ' ').replace(/\s+/g, ' ').trim();
}

function json(doc: Document, attribute: string): any {
  try {
    return JSON.parse(doc.documentElement.getAttribute(attribute) || 'null');
  } catch {
    return null;
  }
}

interface Symbols {
  decimal: string;
  group: string;
}

/** "52.5" → 52.5, "1,234.5" → 1234.5, "-" / "" → null. */
function parseNum(text: string, sym: Symbols): number | null {
  const t = text.replace(/ /g, ' ').trim();
  if (!t || t === '-') return null;
  const cleaned = t.split(sym.group).join('').replace(sym.decimal, '.');
  return /^-?\d+(\.\d+)?$/.test(cleaned) ? Number(cleaned) : null;
}

/** "52.5 / 60" → {earned: 52.5, max: 60}; "- / 100" → {earned: null, max: 100}; no slash or no denominator → null. */
function parseFraction(text: string, sym: Symbols): { earned: number | null; max: number } | null {
  const i = text.indexOf('/');
  if (i < 0) return null;
  const max = parseNum(text.slice(i + 1), sym);
  return max === null ? null : { earned: parseNum(text.slice(0, i), sym), max };
}

/** "87.5 %" → 87.5; "-%" → null; tolerates a trailing scheme symbol ("87.5 % A"). */
function parsePercent(text: string, sym: Symbols): number | null {
  const m = text.replace(/ /g, ' ').match(/(-?[\d.,]*\d)\s*%/);
  return m ? parseNum(m[1], sym) : null;
}

/** Strict on purpose: Announcements uses the same table classes inside the same form#d2l_form. */
function findTable(doc: Document): HTMLTableElement | null {
  return doc.querySelector<HTMLTableElement>('#d_content form#d2l_form table.d2l-table.d2l-grid[summary="List of grade items and their values"]');
}

/** A row's own cells, without the Weight cell the enhancer adds. */
const nativeCells = (row: HTMLTableRowElement): HTMLTableCellElement[] => [...row.cells].filter((c) => !c.classList.contains(OURS));

export interface GradeColumns {
  header: HTMLTableRowElement;
  /** How many columns the table has, the name being one. */
  count: number;
  /** Table cells the name column spans. 2 in a gradebook with categories: items under one start with an indent cell. */
  nameSpan: number;
  /** Table cells a full-width row spans. */
  span: number;
  points: number;
  weight: number;
  grade: number;
  comments: number;
}

/**
 * The table's header row and which column is which (-1: the column is not there). The name is column 0.
 * Header texts are English; any other interface language gives null.
 */
export function gradeColumns(table: HTMLTableElement): GradeColumns | null {
  const header = [...table.rows].find((r) => r.hasAttribute('header') || r.classList.contains('d_gh'));
  if (!header) return null;
  const cells = nativeCells(header);
  const heads = cells.map(txt);
  if (heads[0] !== 'Grade Item') return null;
  return {
    header,
    count: heads.length,
    nameSpan: cells[0].colSpan,
    span: cells.reduce((n, c) => n + c.colSpan, 0),
    points: heads.indexOf('Points'),
    weight: heads.indexOf('Weight Achieved'),
    grade: heads.indexOf('Grade'),
    comments: heads.indexOf('Comments and Assessments'),
  };
}

/**
 * A row's native cells by column, and the indent cells before its name. null when the row is not shaped
 * like the header. In a gradebook with categories the header's name cell spans two table cells: a category
 * row's name fills both, and an item under a category has an empty indent cell and then its name.
 */
function byColumn(row: HTMLTableRowElement, cols: GradeColumns): { cells: HTMLTableCellElement[]; indent: HTMLTableCellElement[] } | null {
  const cells: HTMLTableCellElement[] = [];
  const indent: HTMLTableCellElement[] = [];
  let at = 0;
  for (const c of nativeCells(row)) {
    if (at < cols.nameSpan) {
      // The last cell inside the name's span is the name; what came before it is indent.
      if (cells[0]) indent.push(cells[0]);
      cells[0] = c;
    } else cells[at - cols.nameSpan + 1] = c;
    at += c.colSpan;
  }
  return at === cols.span && cells.length === cols.count && !cells.includes(undefined as never) ? { cells, indent } : null;
}

/** Brightspace's own final-grade block: an <h2.dhdg_1> immediately followed by <table.d_FG>. */
function findFinalBlock(doc: Document): { heading: HTMLElement; table: HTMLElement } | null {
  const table = doc.querySelector<HTMLElement>('#d_content form#d2l_form > div > table.d_FG');
  const heading = table?.previousElementSibling as HTMLElement | null | undefined;
  if (!table || !heading || !/^H[1-6]$/.test(heading.tagName) || !heading.classList.contains('dhdg_1')) return null;
  return { heading, table };
}

function courseTitle(doc: Document, ou: string): string {
  // Saved and fetched copies hold absolute or root-relative hrefs, so match the tail.
  const link = doc.querySelector(`header a.d2l-navigation-s-link[href$="/d2l/home/${ou}"]`);
  return txt(link) || (doc.title.match(/^Grades - (.*) - USC$/)?.[1] ?? '');
}

/** Finds the My Grades page's landmarks. null when the page is not recognised (then we do nothing, D14). */
export function locateGradesPage(doc: Document): GradesPageDom | null {
  try {
    const table = findTable(doc);
    // Our root stays out of form#d2l_form: a button there would submit it.
    const form = table?.closest('#d_content_r_p > form#d2l_form');
    if (!table || !form?.parentElement || !gradeColumns(table)) return null;
    const ou = String(json(doc, 'data-global-context')?.orgUnitId ?? new URLSearchParams(doc.location?.search ?? '').get('ou') ?? '');
    if (!ou) return null;
    const final = findFinalBlock(doc);
    return { ou, courseTitle: courseTitle(doc, ou), insert: { parent: form.parentElement, before: form }, finalBlock: final ? [final.heading, final.table] : [], table };
  } catch {
    return null;
  }
}

/** The final-grade block's fields as Brightspace words them, in page order. */
export function finalFields(table: Element): { label: string; value: string }[] {
  return [...table.querySelectorAll(':scope > tbody > tr > td.fl_n label.d2l-label')].map((label) => ({
    label: txt(label),
    value: txt(label.closest('tr')?.nextElementSibling?.querySelector('td.fct_w')),
  }));
}

function parseFinal(doc: Document, sym: Symbols): FinalGrade | null {
  const block = findFinalBlock(doc);
  if (!block) return null;
  // Label row, then value row, repeated ("Points", "Grade", and "Weight Achieved" in a weighted gradebook).
  const fields: Record<string, string> = Object.fromEntries(finalFields(block.table).map((f) => [f.label, f.value]));
  const weight = fields['Weight Achieved'] ? parseFraction(fields['Weight Achieved'], sym) : null;
  const f = (fields['Points'] ? parseFraction(fields['Points'], sym) : null) ?? weight;
  let pct = fields['Grade'] ? parsePercent(fields['Grade'], sym) : null;
  if (pct === null && f && f.earned !== null && f.max > 0) pct = (f.earned / f.max) * 100;
  return { label: txt(block.heading), pointsEarned: f?.earned ?? null, pointsMax: f?.max ?? null, pct, weighted: !!weight };
}

/** Reads the grade table and final-grade block out of a My Grades document (the live page or a fetched copy). */
export function parseGrades(doc: Document, ou: string): GradesSnapshot | null {
  try {
    const table = findTable(doc);
    const cols = table && gradeColumns(table);
    if (!table || !cols) return null;
    const symbols = json(doc, 'data-intl-overrides')?.number?.symbols ?? {};
    const sym: Symbols = { decimal: symbols.decimal ?? '.', group: symbols.group ?? ',' };
    const items: GradeItem[] = [];
    let category: string | null = null;
    for (const r of readRows(table)) {
      // Category membership is not marked in the DOM: the only signal is row order after a category row.
      if (r.kind === 'category') category = r.name;
      if (r.kind !== 'item') continue;
      const pts = r.cells.points ? parseFraction(txt(r.cells.points), sym) : null;
      const wt = r.cells.weight ? parseFraction(txt(r.cells.weight), sym) : null;
      const gradePct = r.cells.grade ? parsePercent(txt(r.cells.grade), sym) : null;
      const graded = pts ? pts.earned !== null : wt ? wt.earned !== null : gradePct !== null;
      let pct = gradePct;
      if (pct === null && pts && pts.earned !== null && pts.max > 0) pct = (pts.earned / pts.max) * 100;
      if (pct === null && !pts && wt && wt.earned !== null && wt.max > 0) pct = (wt.earned / wt.max) * 100;
      items.push({
        key: r.key!,
        name: r.name,
        category,
        pointsEarned: pts?.earned ?? null,
        pointsMax: pts?.max ?? null,
        weightEarned: wt?.earned ?? null,
        weightMax: wt?.max ?? null,
        pct: graded ? pct : null,
        graded,
      });
    }
    return { ou, courseTitle: courseTitle(doc, ou), items, final: parseFinal(doc, sym), hasWeightColumn: cols.weight >= 0, fetchedAt: Date.now() };
  } catch {
    return null;
  }
}

/** One row of the native grade table, with handles to its cells. */
export interface NativeRow {
  row: HTMLTableRowElement;
  /** 'item': a grade item. 'category': one of Brightspace's own category headings. 'other': anything else. */
  kind: 'item' | 'category' | 'other';
  /** For items: the key from makeKeys() over all item names in table order. null otherwise. */
  key: string | null;
  name: string;
  cells: { name: HTMLElement; points: HTMLElement | null; weight: HTMLElement | null; grade: HTMLElement | null; comments: HTMLElement | null };
  /** The row's cells by column (gradeColumns' indexes). Empty for 'other'. */
  byColumn: HTMLTableCellElement[];
  /** Empty cells Brightspace puts before the name of an item under a category. */
  indent: HTMLTableCellElement[];
}

/** Reads the body rows of the native grade table, in order. The same keys parseGrades() gives its items. */
export function readRows(table: HTMLTableElement): NativeRow[] {
  try {
    const cols = gradeColumns(table);
    if (!cols) return [];
    const rows: NativeRow[] = [];
    for (const row of table.rows) {
      // Rows the enhancer added are not Brightspace's.
      if (row === cols.header || row.classList.contains(OURS)) continue;
      const shaped = byColumn(row, cols);
      const cells = shaped?.cells ?? nativeCells(row);
      const name = cells[0];
      if (!name) continue;
      const at = (i: number): HTMLElement | null => (i >= 0 ? cells[i] ?? null : null);
      // Only rows shaped like the header are items or categories.
      const kind = !shaped ? 'other' : row.classList.contains('d_ggl1') ? 'category' : 'item';
      rows.push({
        row,
        kind,
        key: null,
        name: txt(name.querySelector('label') ?? name),
        cells: { name, points: at(cols.points), weight: at(cols.weight), grade: at(cols.grade), comments: at(cols.comments) },
        byColumn: shaped?.cells ?? [],
        indent: shaped?.indent ?? [],
      });
    }
    // shortcut: keys of repeated names follow the current row order, so read before the enhancer moves rows (it does); upgrade if a moved table must be re-read.
    const items = rows.filter((r) => r.kind === 'item');
    makeKeys(items.map((r) => r.name)).forEach((key, i) => (items[i].key = key));
    return rows;
  } catch {
    return [];
  }
}
