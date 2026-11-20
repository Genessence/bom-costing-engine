/* File in / file out for Amber spec sheets. SheetJS is loaded on demand so it stays out of the main bundle. */
import { exportAmberSheet, parseAmberSheet, type ParsedSheet } from '../domain/amberXlsx';
import type { ChangePoint, NewPart, Spec } from '../domain/types';
import { MAX_ROWS, rowsToBook, sheetRows } from './xlsxRows';

export const MAX_XLSX_BYTES = 5 * 1024 * 1024;
const SHEET = 'SAC INV Specs';

export async function readAmberFile(file: File): Promise<ParsedSheet & { sheet: string }> {
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Pick an .xlsx file in Amber\'s spec sheet format');
  if (file.size > MAX_XLSX_BYTES) throw new Error('That file is over 5 MB. Amber spec sheets are much smaller; check you picked the right file.');
  const buf = new Uint8Array(await file.arrayBuffer());
  // An .xlsx is a zip: refuse anything else (SheetJS would otherwise also parse CSV, HTML or old XLS).
  if (buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) throw new Error('That file is not a real .xlsx workbook');
  const X = await import('xlsx');
  const wb = X.read(buf, { type: 'array', cellDates: true, sheetRows: MAX_ROWS, cellFormula: false, cellHTML: false, cellStyles: false, bookVBA: false });
  const name = wb.SheetNames.includes(SHEET) ? SHEET : wb.SheetNames[0];
  if (!name) throw new Error('That workbook has no sheets');
  const parsed = parseAmberSheet(sheetRows(X, wb.Sheets[name]));
  if (parsed.mapped < 10) throw new Error(`Sheet "${name}" doesn't look like Amber's spec layout (labels in column B/D, values in column E).`);
  const cap = (v: string) => v.slice(0, 200);
  return {
    ...parsed, sheet: name,
    changes: parsed.changes.slice(0, 60).map((c) => ({ ...c, label: cap(c.label), from: cap(c.from), to: cap(c.to) })),
    parts: parsed.parts.slice(0, 60).map((p) => ({ ...p, pc: cap(p.pc), desc: cap(p.desc), make: cap(p.make), qty: Math.min(999, p.qty) })),
    spec: Object.fromEntries(Object.entries(parsed.spec).map(([k, v]) => [k, cap(v)])),
  };
}

export async function downloadAmberFile(spec: Spec, changes: ChangePoint[], parts: NewPart[], customer: boolean, fileBase: string) {
  const X = await import('xlsx');
  const wb = rowsToBook(X, exportAmberSheet(spec, changes, parts, { customer }), SHEET);
  const safe = fileBase.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'spec';
  X.writeFile(wb, `BOM_Costing_${safe}${customer ? '_customer' : '_internal'}.xlsx`);
}
