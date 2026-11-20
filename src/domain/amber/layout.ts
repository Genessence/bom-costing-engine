/* Amber's "SAC INV Specs" sheet as a layout: column widths, row heights, merges, cell styles, labels and the
   in-cell pictures. The real layout is extracted from Amber's workbook by scripts/extract-amber-layout.ts into
   layout.json, which is client material and never committed. When it is missing (a fresh clone, CI) a plain
   layout is built from the spec template, so the app and the tests still run.

   Each value cell in column E is tied to spec fields with the same label matching the importer uses
   (parseAmberSheet), so the spec sheet form, import and export agree on which row is which field. */
import { exportAmberSheet, parseAmberSheet, type Cell, type Rows } from '../amberXlsx';
import { rowDef } from '../engine';
import type { Spec } from '../types';

export interface XlBorderSide { style: string; color?: string }
export interface XlStyle {
  font: { name: string; size: number; bold: boolean; italic: boolean; underline: boolean; color?: string };
  fill?: string;
  border: { l?: XlBorderSide; r?: XlBorderSide; t?: XlBorderSide; b?: XlBorderSide };
  align: { h?: string; v?: string; wrap?: boolean; rotate?: number; indent?: number };
  numFmt?: string;
}
export interface XlCell { ref: string; r: number; c: number; s: number; v?: string | number; f?: string; pic?: string }
export interface XlPicture { cell: string; r: number; c: number; image: string; file: string; label: string }
export interface Layout {
  source: string;
  sheet: string;
  defaultColPx: number;
  defaultRowPt: number;
  defaultRowPx: number;
  maxRow: number;
  maxCol: number;
  cols: { c: number; col: string; chars: number; px: number }[];
  rows: { r: number; pt: number; px: number; custom: boolean }[];
  merges: string[];
  styles: XlStyle[];
  cells: XlCell[];
  pictures: XlPicture[];
  cond: { sqref: string; text: string; style: { fill?: string; fontColor?: string; bold?: boolean } }[];
  /** True when built from the template because Amber's layout.json is not on this machine. */
  fallback?: boolean;
}

/** Where a field sits: the row and the list it belongs to. */
export type RowMode = 'main' | 'internal' | 'base' | 'changes' | 'parts';
export interface RowInfo { r: number; keys: string[]; mode: RowMode }

export const COL = (c: number) => String.fromCharCode(64 + c);
export const ref = (r: number, c: number) => COL(c) + r;
export function parseRef(a: string): { r: number; c: number } {
  const m = a.match(/^([A-Z]+)(\d+)$/);
  if (!m) throw new Error('Bad cell ref ' + a);
  return { c: m[1].split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0), r: Number(m[2]) };
}
export interface Merge { r1: number; c1: number; r2: number; c2: number }
export const parseMerge = (m: string): Merge => {
  const [a, b] = m.split(':').map(parseRef);
  return { r1: a.r, c1: a.c, r2: b.r, c2: b.c };
};

/* ----- loading ----- */
const found = import.meta.glob<Layout>('./layout.json', { eager: true, import: 'default' });
const real: Layout | undefined = Object.values(found)[0];

const THIN = { style: 'thin', color: '#000000' };
const BOX = { l: THIN, r: THIN, t: THIN, b: THIN };
const font = (bold = false, size = 11) => ({ name: 'Calibri', size, bold, italic: false, underline: false, color: '#000000' });

/** A plain layout in Amber's row order, from the spec template (no pictures, Amber's widths approximated). */
export function fallbackLayout(): Layout {
  const rows = exportAmberSheet({}, [], [], { customer: false });
  const styles: XlStyle[] = [
    { font: font(), border: {}, align: {} },
    { font: font(true), fill: '#E7E9EC', border: BOX, align: { v: 'center', wrap: true } },
    { font: font(), border: BOX, align: { v: 'center', wrap: true } },
    { font: font(), border: BOX, align: { h: 'center', v: 'center', wrap: true } },
  ];
  const cells: XlCell[] = [];
  const merges: string[] = [];
  const pictures: XlPicture[] = [];
  rows.forEach((row, i) => {
    const r = i + 1;
    if (r === 1) return;
    const B = String(row[1] ?? ''), D = String(row[3] ?? '');
    if (!B && !D && row[4] == null) return;
    const header = /^(Costing Specifications|Additional Feature|Change Point List|New Part List)/.test(B);
    cells.push({ ref: ref(r, 2), r, c: 2, s: 1, v: B });
    cells.push({ ref: ref(r, 3), r, c: 3, s: header ? 1 : 2, v: '' });
    cells.push({ ref: ref(r, 4), r, c: 4, s: header ? 1 : 2, v: D });
    cells.push({ ref: ref(r, 5), r, c: 5, s: header ? 1 : 3, v: '' });
    if (!D && !header) merges.push(ref(r, 2) + ':' + ref(r, 4));
    if (header) merges.push(ref(r, 2) + ':' + ref(r, 5));
  });
  return {
    source: 'template', sheet: 'SAC INV Specs', defaultColPx: 69, defaultRowPt: 15, defaultRowPx: 20, maxRow: rows.length, maxCol: 5,
    cols: [{ c: 1, col: 'A', chars: 3.7, px: 31 }, { c: 2, col: 'B', chars: 32.7, px: 234 }, { c: 3, col: 'C', chars: 20, px: 145 }, { c: 4, col: 'D', chars: 22, px: 160 }, { c: 5, col: 'E', chars: 35, px: 251 }],
    rows: [], merges, styles, cells, pictures, cond: [], fallback: true,
  };
}

let cached: Layout | null = null;
export function getLayout(): Layout {
  if (!cached) cached = real ?? fallbackLayout();
  return cached;
}
export const hasAmberLayout = () => !!real;

/* ----- the sheet as text rows, and which fields each row holds ----- */
export function layoutRows(L: Layout): Rows {
  const rows: Rows = Array.from({ length: L.maxRow }, () => [] as Cell[]);
  L.cells.forEach((c) => { rows[c.r - 1][c.c - 1] = c.v ?? ''; });
  return rows;
}

const mapCache = new WeakMap<Layout, RowInfo[]>();
/** Every row of the layout with the spec keys its column-E cell holds. */
export function rowMap(L: Layout): RowInfo[] {
  const hit = mapCache.get(L);
  if (hit) return hit;
  const info: RowInfo[] = [];
  parseAmberSheet(layoutRows(L), (i, keys, m) => {
    if (keys.length) info.push({ r: i + 1, keys, mode: keys[0] === 'baseModel' ? 'base' : m });
  });
  mapCache.set(L, info);
  return info;
}

/** The Change Point List and New Part List blocks: Amber merges the label over B:D for six rows. */
export function listBlocks(L: Layout): { changes?: Merge; parts?: Merge } {
  const out: { changes?: Merge; parts?: Merge } = {};
  L.cells.forEach((c) => {
    const t = String(c.v ?? '').toLowerCase();
    if (c.c !== 2 || !/^(change point list|new part list)/.test(t)) return;
    const m = L.merges.map(parseMerge).find((x) => x.r1 === c.r && x.c1 === 2) ?? { r1: c.r, c1: 2, r2: c.r, c2: 4 };
    if (t.startsWith('change')) out.changes = m; else out.parts = m;
  });
  return out;
}

/** Field key → the row it is shown on (the first key of a shared cell, e.g. OD + wall, maps to the same row). */
export function keyRows(L: Layout): Map<string, number> {
  const m = new Map<string, number>();
  rowMap(L).forEach((ri) => ri.keys.forEach((k) => { if (!m.has(k)) m.set(k, ri.r); }));
  return m;
}

export { toSheet as cellText, fromCell } from '../amberXlsx';

/** True when the cell can be typed into by R&D (not a calculated row, not internal). */
export function cellEditable(keys: string[]): boolean {
  return keys.length > 0 && keys.every((k) => { const d = rowDef(k); return !!d && d.kind !== 'computed' && !d.sec.internal; });
}

/** Display value of a row's E cell from a spec. */
export function displayValue(keys: string[], spec: Spec, toSheet: (k: string, s: Spec) => Cell): string {
  const k = keys.find((x) => x !== 'evWall' && x !== 'cdWall') ?? keys[0];
  const v = toSheet(k, spec);
  return v == null ? '' : String(v);
}
