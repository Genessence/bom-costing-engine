/* SheetJS helpers shared by the spec import/export screen and the tests. */
import type * as XLSXNS from 'xlsx';
import type { Rows } from '../domain/amberXlsx';

type X = typeof XLSXNS;
export const MAX_ROWS = 400, MAX_COLS = 12;
/** Sheet → rows with column A at index 0 (SheetJS otherwise starts at the first used column, here B). */
export function sheetRows(X: X, ws: XLSXNS.WorkSheet): Rows {
  const ref = ws['!ref'];
  if (!ref) return [];
  const r = X.utils.decode_range(ref);
  // Amber's layout fits in A1:L400. Clamping stops a file that declares a huge range from building billions of cells.
  r.s.r = 0; r.s.c = 0;
  r.e.r = Math.min(r.e.r, MAX_ROWS - 1); r.e.c = Math.min(r.e.c, MAX_COLS - 1);
  return X.utils.sheet_to_json<Rows[number]>(ws, { header: 1, raw: true, defval: null, range: r });
}
export function rowsToBook(X: X, rows: Rows, sheetName: string): XLSXNS.WorkBook {
  const wb = X.utils.book_new();
  const ws = X.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 2 }, { wch: 34 }, { wch: 2 }, { wch: 26 }, { wch: 40 }, { wch: 22 }, { wch: 14 }, { wch: 12 }];
  X.utils.book_append_sheet(wb, ws, sheetName);
  return wb;
}
