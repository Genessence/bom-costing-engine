/* Amber "SAC INV Specs" layout ⇄ BOM Costing spec. Pure functions over a sheet as rows of cells
   (array of arrays, column A = index 0), so they can be tested without a browser. SheetJS does the
   file reading and writing in features/spec/xlsxIo.ts.

   Layout (from docs/amber/Sample_spec_sheet.xlsx): group label in column B, sub-label in column D,
   value in column E. After "Costing Specifications ~ Only for Internal Working" the labels in B map to
   the internal section. Change-point and new-part rows are blank in the sample, so their columns are
   an assumption: change points D = field, E = from, F = to, G = cost effect; new parts D = part code,
   E = description, F = make, G = qty, H = price. */
import { ALL_ROWS, isBlank, num, rowDef, type SpecRowDef } from './engine';
import { BASE_MODELS, SPEC_TEMPLATE, normChassis } from './seed';
import type { ChangePoint, NewPart, Spec } from './types';

export type Cell = string | number | boolean | Date | null | undefined;
export type Rows = Cell[][];
export interface ParsedSheet { spec: Spec; changes: ChangePoint[]; parts: NewPart[]; unmapped: string[]; mapped: number }

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const str = (c: Cell): string => {
  if (c == null) return '';
  if (c instanceof Date) return c.toISOString().slice(0, 10);
  const s = String(c).replace(/\s*\n\s*/g, ' ').trim();
  return s === '#VALUE!' ? '' : s;
};

const MAIN = new Map<string, SpecRowDef[]>();
const INTERNAL = new Map<string, SpecRowDef>();
ALL_ROWS.forEach((r) => {
  // Fields with no row in Amber's sheet (Type, EEV part code, service valve) are exported under their own label.
  if (!r.xl.b) { if (!r.sec.internal && r.sec.kind === 'fields') MAIN.set(norm(r.label) + '|', [r]); return; }
  if (r.sec.internal) { INTERNAL.set(norm(r.xl.b), r); return; }
  const key = norm(r.xl.b) + '|' + norm(r.xl.d);
  MAIN.set(key, [...(MAIN.get(key) ?? []), r]);
});
const UNIT_ONLY = /^\s*-?\d*\.?\d+\s*(mm|hp|fpi|w|cmh|v|gms?|g|rpm)?\s*$/i;

/** Sheet value → spec value for one field. */
function toSpec(r: SpecRowDef, raw: Cell, out: Spec) {
  const v = str(raw);
  if (r.k === 'evOd' || r.k === 'cdOd') {
    // "7mm+0.21" → OD 7, wall 0.21; "7mm" → OD 7, wall left as it is.
    // "7mm+0.21" → OD 7, wall 0.21; "7mm" → OD 7, wall blank (the screen never lets a blank cell clear a filled value).
    const m = v.match(/^\s*(\d*\.?\d+)\s*mm?\s*(?:\+\s*(\d*\.?\d+))?/i);
    const wallKey = r.k === 'evOd' ? 'evWall' : 'cdWall';
    if (m) { out[r.k] = m[1]; out[wallKey] = m[2] ?? ''; } else { out[r.k] = v; out[wallKey] = ''; }
    return;
  }
  if (r.k === 'evWall' || r.k === 'cdWall') return; // filled with OD
  if (r.k === 'iduCh') { out[r.k] = v ? normChassis(v, 'IDU') : ''; return; }
  if (r.k === 'oduCh') { out[r.k] = v ? normChassis(v, 'ODU') : ''; return; }
  if (r.k === 'cdLen') { out[r.k] = v.replace(/\s*mm\s*$/i, ''); return; }
  // "12.7 MM" → "12.7", "7.0 MM" → "7.0": keep the number as written, drop the unit.
  if (r.kind === 'num') { out[r.k] = v && UNIT_ONLY.test(v) ? (v.match(/-?\d*\.?\d+/) as RegExpMatchArray)[0] : v; return; }
  if (r.kind === 'yn' || r.kind === 'yno') { out[r.k] = /^y/i.test(v) ? 'Yes' : /^n/i.test(v) ? 'No' : /^o/i.test(v) ? 'Optional' : v; return; }
  out[r.k] = v;
}

/** Reports, for each sheet row, the spec keys its value cell holds (used by the layout to tie sheet rows to fields). */
export type RowCallback = (rowIndex: number, keys: string[], mode: 'main' | 'internal' | 'changes' | 'parts') => void;

export function parseAmberSheet(rows: Rows, onRow?: RowCallback): ParsedSheet {
  const spec: Spec = {};
  const changes: ChangePoint[] = [];
  const parts: NewPart[] = [];
  const unmapped: string[] = [];
  let mode: 'main' | 'internal' | 'changes' | 'parts' = 'main';
  let group = '';
  let mapped = 0;
  rows.forEach((row, ri) => {
    const B = str(row[1]), D = str(row[3]), E = row[4];
    const nb = norm(B);
    if (nb.startsWith('costingspecifications')) { mode = 'internal'; return; }
    if (nb.startsWith('additionalfeature')) { group = ''; return; }
    if (nb.startsWith('basemodel')) {
      const v = str(E);
      const m = BASE_MODELS.find((x) => norm(x.id) === norm(v) || norm(x.code) === norm(v) || norm(x.name) === norm(v));
      spec.baseModel = m ? m.id : '';
      onRow?.(ri, ['baseModel'], mode);
      if (v && !m) unmapped.push('Base Model "' + v + '" (not an Amber CBU model in the master)');
      mapped++;
      return;
    }
    if (nb.startsWith('changepointlist')) { mode = 'changes'; return; }
    if (nb.startsWith('newpartlist')) { mode = 'parts'; return; }
    if (mode === 'changes') {
      onRow?.(ri, [], mode);
      const [f, a, b, c] = [3, 4, 5, 6].map((i) => str(row[i]));
      if (f || a || b) changes.push({ id: 'XL-' + (changes.length + 1), label: f, from: a, to: b, cost: c && !isNaN(num(c)) ? num(c) : null });
      return;
    }
    if (mode === 'parts') {
      onRow?.(ri, [], mode);
      const [pc, desc, make, qty, price] = [3, 4, 5, 6, 7].map((i) => str(row[i]));
      if (pc || desc) parts.push({ id: 'XL-' + (parts.length + 1), pc, desc, make, qty: num(qty) > 0 ? num(qty) : 1, price: price && !isNaN(num(price)) ? num(price) : null });
      return;
    }
    if (mode === 'internal') {
      if (!B) return;
      const r = INTERNAL.get(nb);
      if (r) { spec[r.k] = str(E); mapped++; onRow?.(ri, [r.k], mode); } else if (str(E)) unmapped.push(B);
      return;
    }
    if (B) group = B;
    if (!B && !D) return;
    const key = D ? norm(group) + '|' + norm(D) : nb + '|';
    const defs = MAIN.get(key);
    if (defs) { defs.forEach((r) => toSpec(r, E, spec)); mapped++; onRow?.(ri, defs.map((d) => d.k), mode); return; }
    if (norm(B).endsWith('picture')) return; // pictures are uploaded in the app, not read from cells
    if (str(E)) unmapped.push(D ? group + ' / ' + D : B);
  });
  // The sheet has no Type row: a filled reverse valve means Heat & Cool.
  if (isBlank(spec.type)) spec.type = !isBlank(spec.rv) && !/^na$/i.test(spec.rv) ? 'Inverter Heat & Cool' : 'Inverter Cool only';
  // Service valve sizes only appear in the internal summary in Amber's sheet.
  if (isBlank(spec.svc) && !isBlank(spec.iSvc)) spec.svc = spec.iSvc;
  if (num(spec.capFL) > 0) spec.capHL = String(Math.round(num(spec.capFL) / 2));
  return { spec, changes, parts, unmapped, mapped };
}

/** Spec value → sheet value, in Amber's notation. */
export function toSheet(k: string, spec: Spec): Cell {
  const v = spec[k] ?? '';
  if (v === '') return '';
  const n = Number(v);
  switch (k) {
    case 'evOd': case 'cdOd': { const w = spec[k === 'evOd' ? 'evWall' : 'cdWall']; return v + 'mm' + (w ? '+' + w : ''); }
    case 'evHp': case 'cdHp': return isNaN(n) ? v : v + 'HP';
    case 'evLen': return isNaN(n) ? v : v + 'mm';
    case 'cdLen': return v + ' MM';
    case 'evFpi': case 'cdFpi': return isNaN(n) ? v : v + 'FPI';
    case 'liqDia': case 'liqThk': case 'liqLen': case 'gasDia': case 'gasThk': case 'gasLen': return isNaN(n) ? v : v + ' MM';
    case 'iduCh': return 'IDU - ' + v;
    case 'oduCh': return 'ODU - ' + v;
    // Part codes and other text stay text, so codes like 000123456 keep their leading zeros.
    default: return rowDef(k)?.kind === 'num' && /^-?\d*\.?\d+$/.test(v) && !isNaN(n) ? n : v;
  }
}

/** Typed cell text → the spec fields of that row (e.g. "7mm+0.21" → OD and wall). */
export function fromCell(keys: string[], text: string): Spec {
  const out: Spec = {};
  keys.forEach((k) => { const d = ALL_ROWS.find((r) => r.k === k); if (d) toSpec(d, text, out); });
  return out;
}

export interface ExportOptions { customer: boolean }
/** Writes the spec back in Amber's layout. The customer export drops the internal section and the base model / change point / new part sections. */
export function exportAmberSheet(spec: Spec, changes: ChangePoint[], parts: NewPart[], opts: ExportOptions): Rows {
  const rows: Rows = [[]];
  const row = (b: string, d: string, e: Cell, extra: Cell[] = []) => rows.push(['', b, '', d, e, ...extra]);
  SPEC_TEMPLATE.forEach((sec) => {
    if (opts.customer && (sec.internal || sec.customerHidden)) return;
    if (sec.kind === 'pictures') { ['IDU Picture', 'ODU Picture', 'Remote Picture'].forEach((l) => row(l, '', '')); return; }
    if (sec.id === 'fNo') row('Additional Feature ~ With No Cost Impact', '', '');
    if (sec.id === 'fCost') row('Additional Feature ~ With Cost Impact', '', '');
    if (sec.internal) row('Costing Specifications ~ Only for Internal Working', '', '');
    let lastB = '';
    sec.rows.forEach((r) => {
      if (r.k === 'evWall' || r.k === 'cdWall') return;
      if (r.k === 'capHL') { row(r.xl.b!, '', num(spec.capFL) > 0 ? Math.round(num(spec.capFL) / 2) : ''); return; }
      const b = r.xl.b ?? r.label, d = r.xl.d ?? '';
      if (sec.kind === 'base') {
        const m = BASE_MODELS.find((x) => x.id === spec.baseModel);
        row(b, '', m ? m.code : '');
        return;
      }
      row(d && b === lastB ? '' : b, d, toSheet(r.k, spec));
      lastB = b;
    });
    if (sec.kind === 'base') {
      row('Change Point List', 'Field changed', 'From', ['To', 'Cost effect (₹)']);
      changes.forEach((c) => row('', c.label, c.from, [c.to, c.cost ?? '']));
      row('New Part List', 'Part code', 'Description', ['Make', 'Qty', 'Price (₹)']);
      parts.forEach((p) => row('', p.pc, p.desc, [p.make, p.qty, p.price ?? '']));
    }
  });
  return rows;
}

/** Field-by-field differences between the current spec and an imported one, for the preview. */
export function diffSpecs(cur: Spec, next: Spec): { k: string; from: string; to: string }[] {
  return ALL_ROWS.filter((r) => r.k in next && (cur[r.k] ?? '') !== (next[r.k] ?? '')).map((r) => ({ k: r.k, from: cur[r.k] ?? '', to: next[r.k] ?? '' }));
}
