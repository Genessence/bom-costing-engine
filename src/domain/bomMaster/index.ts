/* BOM Master: the BOM item list as fetched from SAP, kept in the portal and cleaned by Costing over time.
   SAP's data is not sanitised (blank fields, wrong values), so Costing corrects cells here. A correction never
   overwrites what SAP said: each cell keeps SAP's value next to the corrected one, with who and when, and a new
   fetch from SAP never overwrites a correction (if SAP's own value has changed since, the cell is flagged). Rows
   are never deleted here: a row SAP no longer returns is flagged "Not in SAP".
   Pure functions only; the API stores the state and enforces who may edit. */

/** A SAP column, in SAP's export order. To add one of SAP's other fields, add it here: the sheet, filters,
 *  search, edit history and sync all follow. `key` is never shown; `label` is SAP's header text. */
export interface BomColumn {
  key: string;
  label: string;
  /** Default width in px. */
  w: number;
  /** The SAP key: identifies the row across fetches, so it cannot be corrected here. */
  id?: boolean;
}
export const BOM_COLUMNS: BomColumn[] = [
  { key: 'item', label: 'Item number', w: 190, id: true },
  { key: 'product', label: 'Product name', w: 210 },
  { key: 'spec', label: 'Specification', w: 300 },
];
export const BOM_ID_COLUMN = BOM_COLUMNS.find((c) => c.id)!.key;
export const MAX_CELL = 200;

/** One row as SAP returns it: column key → text. */
export type SapBomRow = Record<string, string>;
export interface BomFix {
  value: string;
  by: string;
  t: string;
  /** SAP's value when the correction was made. If SAP later says something else, the cell is flagged. */
  sapAtFix: string;
}
export interface BomRow {
  /** The SAP item number (the id column). */
  id: string;
  /** Position in SAP's latest export (the sheet's natural order). */
  n: number;
  sap: Record<string, string>;
  fix: Record<string, BomFix>;
  /** False once a fetch from SAP no longer returns this item. */
  inSap: boolean;
}
/** fix: corrected; revert: back to SAP's value; keep: a correction confirmed after SAP's own value changed;
 *  sap: SAP itself now says what the correction said, so the correction is no longer needed (logged on a fetch). */
export interface BomEdit { t: string; who: string; id: string; col: string; from: string; to: string; kind: 'fix' | 'revert' | 'keep' | 'sap' }
export interface BomMasterState {
  rows: BomRow[];
  lastFetch: string | null;
  lastFetchBy: string | null;
  /** Newest first. */
  log: BomEdit[];
}
export const emptyBomMaster = (): BomMasterState => ({ rows: [], lastFetch: null, lastFetchBy: null, log: [] });

/** The value shown in a cell: the correction, else SAP's. */
export const cellValue = (r: BomRow, col: string): string => r.fix[col]?.value ?? r.sap[col] ?? '';
export type CellState = 'sap' | 'fixed' | 'conflict' | 'blank';
/** fixed: corrected here. conflict: corrected, and SAP's own value has changed since. blank: missing in SAP, not corrected. */
export function cellState(r: BomRow, col: string): CellState {
  const f = r.fix[col];
  if (f) return (r.sap[col] ?? '') !== f.sapAtFix ? 'conflict' : 'fixed';
  return (r.sap[col] ?? '').trim() ? 'sap' : 'blank';
}

const clean = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v)).replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_CELL);

export interface FetchResult {
  state: BomMasterState; added: number; changed: number; conflicts: number; gone: number; back: number;
  /** Corrections SAP has caught up with (SAP now holds the corrected value): removed, logged. */
  caughtUp: number;
  /** SAP rows that could not be taken: no item number, or an item number already seen in this fetch. */
  skippedBlank: number; duplicates: string[];
}
export class BomFetchError extends Error {}
/**
 * Merge a fetch from SAP. New items are added in SAP's order; SAP values are refreshed; corrections are kept as they
 * are (a correction whose SAP value changed becomes a conflict); items SAP no longer returns stay, flagged.
 * Rows with a blank or duplicate item number are skipped (they cannot be matched next time).
 */
export function mergeSapFetch(prev: BomMasterState, incoming: SapBomRow[], who: string, t: string): FetchResult {
  const byId = new Map(prev.rows.map((r) => [r.id, r]));
  const seen = new Set<string>();
  const rows: BomRow[] = [];
  const log: BomEdit[] = [];
  const duplicates: string[] = [];
  let added = 0, changed = 0, conflicts = 0, back = 0, caughtUp = 0, skippedBlank = 0;
  // An empty answer is a failed export, not "every item left SAP": refuse it rather than flag the whole sheet.
  if (!Array.isArray(incoming) || !incoming.some((raw) => raw && clean(raw[BOM_ID_COLUMN]))) throw new BomFetchError('SAP returned no BOM rows; nothing was changed. Try the fetch again.');
  incoming.forEach((raw) => {
    const sap: Record<string, string> = {};
    BOM_COLUMNS.forEach((c) => { sap[c.key] = clean(raw?.[c.key]); });
    const id = sap[BOM_ID_COLUMN];
    if (!id) { skippedBlank++; return; }
    if (seen.has(id)) { if (!duplicates.includes(id)) duplicates.push(id); return; }
    seen.add(id);
    const old = byId.get(id);
    if (!old) { added++; rows.push({ id, n: rows.length, sap, fix: {}, inSap: true }); return; }
    if (!old.inSap) back++;
    const diff = BOM_COLUMNS.some((c) => (old.sap[c.key] ?? '') !== sap[c.key]);
    if (diff) changed++;
    const r: BomRow = { ...old, n: rows.length, sap, inSap: true, fix: { ...old.fix } };
    Object.entries(r.fix).forEach(([k, f]) => {
      if (sap[k] === f.value) { delete r.fix[k]; caughtUp++; log.push({ t, who, id, col: k, from: f.value, to: f.value, kind: 'sap' }); }
    });
    if (Object.keys(r.fix).some((k) => cellState(r, k) === 'conflict' && cellState(old, k) !== 'conflict')) conflicts++;
    rows.push(r);
  });
  let gone = 0;
  prev.rows.forEach((r) => {
    if (seen.has(r.id)) return;
    if (r.inSap) gone++;
    rows.push({ ...r, n: rows.length, inSap: false });
  });
  return { state: { ...prev, rows, lastFetch: t, lastFetchBy: who, log: [...log, ...prev.log] }, added, changed, conflicts, gone, back, caughtUp, skippedBlank, duplicates };
}

export class BomEditError extends Error {
  constructor(public status: 400 | 404, message: string) { super(message); }
}
/** Correct one cell. Setting it back to SAP's value removes the correction ("revert"); saving the same correction on a
 *  conflicted cell confirms it against SAP's new value ("keep"). Returns the new state (the same object if nothing changed). */
export function applyBomEdit(prev: BomMasterState, id: string, col: string, raw: unknown, who: string, t: string): BomMasterState {
  const c = BOM_COLUMNS.find((x) => x.key === col);
  if (!c) throw new BomEditError(400, 'Unknown column');
  if (c.id) throw new BomEditError(400, c.label + ' is SAP\'s key for the row and cannot be corrected here');
  if (typeof raw !== 'string') throw new BomEditError(400, 'A cell value is text');
  if (raw.length > MAX_CELL) throw new BomEditError(400, 'Up to ' + MAX_CELL + ' characters');
  const value = clean(raw);
  const i = prev.rows.findIndex((r) => r.id === id);
  if (i < 0) throw new BomEditError(404, 'No item ' + String(id).slice(0, 40) + ' in the BOM Master');
  const r = prev.rows[i];
  const from = cellValue(r, col);
  const sapV = r.sap[col] ?? '';
  // Back to SAP's value is a revert, also on a conflicted cell whose correction equals SAP's new value.
  if (value === sapV && r.fix[col]) {
    const fix = { ...r.fix }; delete fix[col];
    const rows = prev.rows.slice(); rows[i] = { ...r, fix };
    return { ...prev, rows, log: [{ t, who, id, col, from, to: value, kind: 'revert' } as BomEdit, ...prev.log] };
  }
  if (value === from) {
    if (cellState(r, col) !== 'conflict') return prev;
    const rows = prev.rows.slice();
    rows[i] = { ...r, fix: { ...r.fix, [col]: { ...r.fix[col], by: who, t, sapAtFix: sapV } } };
    return { ...prev, rows, log: [{ t, who, id, col, from, to: value, kind: 'keep' } as BomEdit, ...prev.log] };
  }
  const fix = { ...r.fix };
  const revert = value === sapV;
  if (revert) delete fix[col];
  else fix[col] = { value, by: who, t, sapAtFix: sapV };
  const rows = prev.rows.slice();
  rows[i] = { ...r, fix };
  const entry: BomEdit = { t, who, id, col, from, to: value, kind: revert ? 'revert' : 'fix' };
  return { ...prev, rows, log: [entry, ...prev.log] };
}

/** Excel-style column filter: the values ticked in the column's dropdown (null = no filter). '' stands for (Blanks). */
export type ColFilters = Record<string, string[] | null | undefined>;
export interface BomQuery {
  q?: string;
  filters?: ColFilters;
  only?: 'all' | 'fixed' | 'blank' | 'conflict' | 'gone';
  sort?: { col: string; dir: 'asc' | 'desc' } | null;
}
const norm = (x: string) => x.toLowerCase();
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
/** Rows matching the search (any column, shown or SAP value), the column filters and the quick filter, sorted. */
export function queryBom(rows: BomRow[], qy: BomQuery): BomRow[] {
  const q = norm((qy.q ?? '').trim());
  const f = Object.entries(qy.filters ?? {}).filter((e): e is [string, string[]] => Array.isArray(e[1]));
  const out = rows.filter((r) => {
    if (qy.only === 'fixed' && !Object.keys(r.fix).length) return false;
    if (qy.only === 'conflict' && !Object.keys(r.fix).some((k) => cellState(r, k) === 'conflict')) return false;
    if (qy.only === 'blank' && !BOM_COLUMNS.some((c) => !cellValue(r, c.key).trim())) return false;
    if (qy.only === 'gone' && r.inSap) return false;
    for (const [col, vals] of f) if (!vals.includes(cellValue(r, col).trim())) return false;
    return !q || BOM_COLUMNS.some((c) => norm(cellValue(r, c.key)).includes(q) || norm(r.sap[c.key] ?? '').includes(q));
  });
  const s = qy.sort;
  if (s && BOM_COLUMNS.some((c) => c.key === s.col)) {
    const k = s.dir === 'desc' ? -1 : 1;
    out.sort((a, b) => k * collator.compare(cellValue(a, s.col), cellValue(b, s.col)) || a.n - b.n);
  } else out.sort((a, b) => a.n - b.n);
  return out;
}
/** Distinct shown values of a column (for its filter dropdown), sorted, '' (Blanks) last. */
export function distinctValues(rows: BomRow[], col: string): string[] {
  const vs = [...new Set(rows.map((r) => cellValue(r, col).trim()))];
  return vs.filter(Boolean).sort(collator.compare).concat(vs.includes('') ? [''] : []);
}
export interface BomStats { rows: number; fixedCells: number; fixedRows: number; blankCells: number; blankRows: number; conflicts: number; conflictRows: number; gone: number }
export function bomStats(rows: BomRow[]): BomStats {
  let fixedCells = 0, fixedRows = 0, blankCells = 0, blankRows = 0, conflicts = 0, conflictRows = 0, gone = 0;
  rows.forEach((r) => {
    const n = Object.keys(r.fix).length;
    fixedCells += n; if (n) fixedRows++;
    if (!r.inSap) gone++;
    let b = 0, c2 = 0;
    BOM_COLUMNS.forEach((c) => { const st = cellState(r, c.key); if (st === 'blank') b++; if (st === 'conflict') c2++; });
    blankCells += b; conflicts += c2; if (b) blankRows++; if (c2) conflictRows++;
  });
  return { rows: rows.length, fixedCells, fixedRows, blankCells, blankRows, conflicts, conflictRows, gone };
}
/** Excel column letters: 0 → A, 25 → Z, 26 → AA. */
export function colLetter(i: number): string {
  let s = '', n = i + 1;
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
