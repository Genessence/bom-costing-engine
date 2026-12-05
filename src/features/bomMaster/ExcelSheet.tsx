/* An Excel-like sheet for the BOM Master: column letters and row numbers, SAP's headers as row 1 with an AutoFilter
   button on each, gridlines, a green active-cell border, resizable columns, and Excel's keys: arrows, Home/End,
   Ctrl+Home/End, Ctrl+Up/Down, PageUp/PageDown, Tab/Shift+Tab (leaving the sheet at its edges), Enter/F2 or typing to
   edit, Enter/Tab to commit and move, Esc to cancel, Delete to clear, Ctrl+C to copy, Alt+Down to open the column's
   AutoFilter. The cell being edited is tracked by item number, so filtering or sorting never moves an edit to another
   row. Rows are windowed so a full SAP export stays fast. Presentational: the page owns data and saving. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent as RMouseEvent, type ReactNode } from 'react';
import { cellState, cellValue, colLetter, distinctValues, MAX_CELL, type BomColumn, type BomRow, type ColFilters } from '../../domain/bomMaster';
import { person } from '../../components/ui';

export const ROW_H = 24;
const HEAD_H = ROW_H * 2; // letters row + SAP header row (row 1)
const NUM_W = 46;
export interface Sel { r: number; c: number }
export interface SortState { col: string; dir: 'asc' | 'desc' }
interface Edit { id: string; col: string; v: string; err?: string }
type Move = 'down' | 'up' | 'right' | 'left' | { id: string; c: number } | null;

export function ExcelSheet(p: {
  columns: BomColumn[];
  /** Rows after search, filters and sort (what the sheet shows). */
  rows: BomRow[];
  /** Every row (for the filter dropdown values). */
  all: BomRow[];
  sel: Sel;
  onSel(s: Sel): void;
  canEdit(col: BomColumn): boolean;
  /** Typing in a cell that can't be edited: the page says why. */
  onReadOnly(col: BomColumn): void;
  /** Save a cell; resolves to an error message, or null when saved. */
  onCommit(row: BomRow, col: BomColumn, value: string): Promise<string | null>;
  filters: ColFilters;
  onFilter(col: string, vals: string[] | null): void;
  sort: SortState | null;
  onSort(s: SortState | null): void;
  widths: Record<string, number>;
  onWidth(col: string, w: number): void;
  /** Starts editing the active cell from outside (formula bar). */
  editSignal?: number;
  label: string;
  /** Shown instead of rows when there are none. */
  empty: ReactNode;
}) {
  const { columns, rows, sel } = p;
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(480);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);
  const pending = useRef<{ id: string; c: number } | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const w = (c: BomColumn) => p.widths[c.key] ?? c.w;
  const cellId = (r: number, c: number) => 'bm-c-' + r + '-' + c;
  const active = rows[sel.r];
  const activeCol = columns[sel.c];
  const editable = !!active && !!activeCol && p.canEdit(activeCol);
  const editRow = edit ? p.all.find((r) => r.id === edit.id) : undefined;
  const editCol = edit ? columns.find((c) => c.key === edit.col) : undefined;

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  // Keep the active cell in view, both ways (it may not be rendered yet, so scroll by arithmetic).
  useEffect(() => {
    const el = box.current;
    if (!el || !rows.length) return;
    const y = sel.r * ROW_H;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_H > el.scrollTop + el.clientHeight - HEAD_H) el.scrollTop = y + ROW_H - el.clientHeight + HEAD_H;
    const left = NUM_W + columns.slice(0, sel.c).reduce((a, c) => a + w(c), 0), right = left + (activeCol ? w(activeCol) : 0);
    if (left - NUM_W < el.scrollLeft) el.scrollLeft = left - NUM_W;
    else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth;
  }, [sel.r, sel.c, rows.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // After a commit-and-move, find the next row by its item number in the (possibly re-filtered) list.
  useEffect(() => {
    const m = pending.current;
    if (!m) return;
    pending.current = null;
    const i = rows.findIndex((r) => r.id === m.id);
    if (i >= 0) p.onSel({ r: i, c: m.c });
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps
  // An edit whose row is no longer shown (a filter changed under it) is dropped, never moved to another row.
  useEffect(() => { if (edit && !rows.some((r) => r.id === edit.id)) setEdit(null); }, [rows, edit]);
  useEffect(() => { if (p.editSignal && editable) setEdit({ id: active.id, col: activeCol.key, v: cellValue(active, activeCol.key) }); }, [p.editSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = Math.max(0, Math.floor(top / ROW_H) - 8);
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW_H) + 8);
  const clamp = (s: Sel): Sel => ({ r: Math.max(0, Math.min(rows.length - 1, s.r)), c: Math.max(0, Math.min(columns.length - 1, s.c)) });
  const go = (s: Sel) => p.onSel(clamp(s));
  const focusGrid = () => setTimeout(() => box.current?.focus(), 0);
  const startEdit = (v?: string) => { if (editable) setEdit({ id: active.id, col: activeCol.key, v: v ?? cellValue(active, activeCol.key) }); };

  const commit = async (move: Move) => {
    if (!edit || !editRow || !editCol || inFlight.current) return;
    const at = rows.findIndex((r) => r.id === edit.id), ci = columns.indexOf(editCol);
    // Resolve the target before saving, by item number: the save may re-filter or re-sort the list.
    const target = move === 'down' ? { id: rows[Math.min(rows.length - 1, at + 1)]?.id, c: ci } : move === 'up' ? { id: rows[Math.max(0, at - 1)]?.id, c: ci }
      : move === 'right' ? { id: edit.id, c: Math.min(columns.length - 1, ci + 1) } : move === 'left' ? { id: edit.id, c: Math.max(0, ci - 1) } : move;
    if (edit.v !== cellValue(editRow, editCol.key)) {
      inFlight.current = true; setBusy(true);
      const err = await p.onCommit(editRow, editCol, edit.v);
      inFlight.current = false; setBusy(false);
      if (err) { setEdit((e) => (e ? { ...e, err } : e)); return; } // stay in the editor, error shown at the cell
    }
    setEdit(null);
    if (target?.id) { pending.current = { id: target.id, c: target.c }; const i = rows.findIndex((r) => r.id === target.id); if (i >= 0) p.onSel({ r: i, c: target.c }); }
    focusGrid();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || edit || menu || !rows.length) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (e.altKey && e.key === 'ArrowDown' && activeCol) { e.preventDefault(); setMenu(activeCol.key); return; }
    const page = Math.max(1, Math.floor((height - HEAD_H) / ROW_H) - 1);
    const moves: Record<string, Sel> = {
      ArrowUp: ctrl ? { r: 0, c: sel.c } : { r: sel.r - 1, c: sel.c }, ArrowDown: ctrl ? { r: rows.length - 1, c: sel.c } : { r: sel.r + 1, c: sel.c },
      ArrowLeft: { r: sel.r, c: sel.c - 1 }, ArrowRight: { r: sel.r, c: sel.c + 1 },
      PageUp: { r: sel.r - page, c: sel.c }, PageDown: { r: sel.r + page, c: sel.c },
      Home: ctrl ? { r: 0, c: 0 } : { r: sel.r, c: 0 }, End: ctrl ? { r: rows.length - 1, c: columns.length - 1 } : { r: sel.r, c: columns.length - 1 },
    };
    if (moves[e.key]) { e.preventDefault(); go(moves[e.key]); return; }
    // Tab moves across the row and leaves the sheet at its first / last column (no keyboard trap).
    if (e.key === 'Tab') { const c = sel.c + (e.shiftKey ? -1 : 1); if (c >= 0 && c < columns.length) { e.preventDefault(); go({ r: sel.r, c }); } return; }
    if (ctrl && e.key.toLowerCase() === 'c' && active && activeCol) { void navigator.clipboard?.writeText(cellValue(active, activeCol.key)).catch(() => undefined); return; }
    const typing = e.key.length === 1 && !ctrl && !e.altKey;
    if (!editable) {
      if (e.key === 'Enter') { e.preventDefault(); go({ r: sel.r + (e.shiftKey ? -1 : 1), c: sel.c }); }
      else if ((typing || e.key === 'F2' || e.key === 'Delete') && activeCol) { e.preventDefault(); p.onReadOnly(activeCol); }
      return;
    }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); startEdit(); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); startEdit(''); return; }
    if (typing) { e.preventDefault(); startEdit(e.key); }
  };
  const onEditKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void commit(e.shiftKey ? 'up' : 'down'); }
    else if (e.key === 'Tab') { e.preventDefault(); void commit(e.shiftKey ? 'left' : 'right'); }
    else if (e.key === 'Escape') { e.preventDefault(); setEdit(null); focusGrid(); }
  };

  // Column resize by dragging the right edge of a column letter, as in Excel. Double-click resets.
  const startResize = (e: RMouseEvent, c: BomColumn) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX, w0 = w(c);
    const mv = (ev: MouseEvent) => p.onWidth(c.key, Math.max(60, Math.min(900, w0 + ev.clientX - x0)));
    const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up);
  };
  // A trailing filler column keeps Excel's empty gridlines to the right of the data.
  const tmpl = NUM_W + 'px ' + columns.map((c) => w(c) + 'px').join(' ') + ' minmax(0,1fr)';
  const total = NUM_W + columns.reduce((a, c) => a + w(c), 0);

  return (
    <div className="xl-gridwrap">
      <div className="xl-box" ref={box} tabIndex={0} role="grid" aria-label={p.label + ' Alt+Down opens the column filter.'} aria-rowcount={rows.length + 1} aria-colcount={columns.length + 1}
        aria-activedescendant={rows.length && !edit ? cellId(sel.r, sel.c) : undefined} aria-multiselectable="false"
        onKeyDown={onKey} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
        <div className="xl-sheet" style={{ minWidth: total + 120, height: HEAD_H + rows.length * ROW_H }}>
          <div className="xl-head" role="rowgroup">
            <div className="xl-letters" style={{ gridTemplateColumns: tmpl }} aria-hidden="true">
              <div className="xl-corner"></div>
              {columns.map((c, ci) => (
                <div key={c.key} className={'xl-letter' + (ci === sel.c ? ' on' : '')}>{colLetter(ci)}
                  <span className="xl-grip" onMouseDown={(e) => startResize(e, c)} onDoubleClick={() => p.onWidth(c.key, c.w)} title="Drag to resize; double-click to reset"></span></div>
              ))}
              <div className="xl-letter fill">{colLetter(columns.length)}</div>
            </div>
            <div className="xl-hrow" role="row" aria-rowindex={1} style={{ gridTemplateColumns: tmpl }}>
              <div className="xl-num head" role="rowheader">1</div>
              {columns.map((c, ci) => {
                const f = p.filters[c.key], filtered = Array.isArray(f), sorted = p.sort?.col === c.key ? p.sort.dir : null;
                return (
                  <div key={c.key} className="xl-hcell" role="columnheader" aria-colindex={ci + 2} aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}>
                    <span className="xl-htext">{c.label}</span>
                    <button className={'xl-filter' + (filtered || sorted ? ' on' : '')} tabIndex={-1} aria-haspopup="dialog" aria-expanded={menu === c.key}
                      aria-label={'Filter and sort ' + c.label + (filtered ? ' (filtered)' : '') + (sorted ? ' (sorted ' + (sorted === 'asc' ? 'A to Z' : 'Z to A') + ')' : '')}
                      onClick={() => setMenu(menu === c.key ? null : c.key)}>{filtered ? <FunnelIcon /> : sorted === 'asc' ? '↑' : sorted === 'desc' ? '↓' : '▾'}</button>
                    {menu === c.key ? (
                      <FilterMenu col={c} first={ci === 0} values={distinctValues(p.all, c.key)} picked={f ?? null} sort={sorted}
                        onClose={() => { setMenu(null); focusGrid(); }}
                        onSort={(dir) => { p.onSort(dir ? { col: c.key, dir } : null); setMenu(null); focusGrid(); }}
                        onApply={(vals) => { p.onFilter(c.key, vals); setMenu(null); focusGrid(); }} />
                    ) : null}
                  </div>
                );
              })}
              <div className="xl-hcell fill" aria-hidden="true"></div>
            </div>
          </div>
          <div role="rowgroup">
            <div style={{ height: first * ROW_H }} aria-hidden="true"></div>
            {rows.slice(first, last).map((row, k) => {
              const ri = first + k;
              return (
                <div key={row.id} className={'xl-row' + (row.inSap ? '' : ' gone')} style={{ gridTemplateColumns: tmpl }} role="row" aria-rowindex={ri + 2}>
                  <div className={'xl-num' + (ri === sel.r ? ' on' : '')} role="rowheader" title={row.inSap ? undefined : 'No longer returned by SAP'}>{ri + 2}</div>
                  {columns.map((c, ci) => {
                    const st = cellState(row, c.key), on = ri === sel.r && ci === sel.c, val = cellValue(row, c.key);
                    const editing = !!edit && edit.id === row.id && edit.col === c.key;
                    const fx = row.fix[c.key];
                    const tip = fx ? (st === 'conflict' ? 'SAP now says “' + (row.sap[c.key] || '(blank)') + '”. ' : '') + 'Corrected by ' + person(fx.by).name + ' on ' + fx.t + '. SAP had: “' + (fx.sapAtFix || '(blank)') + '”' : st === 'blank' ? 'Blank in SAP' : undefined;
                    return (
                      <div key={c.key} id={cellId(ri, ci)} role="gridcell" aria-selected={on} aria-readonly={!p.canEdit(c)} aria-colindex={ci + 2}
                        aria-label={c.label + ', row ' + (ri + 2) + ': ' + (val || 'blank') + (st === 'fixed' ? ', corrected' : st === 'conflict' ? ', corrected, SAP has changed since: recheck' : st === 'blank' ? ', blank in SAP' : '')}
                        className={'xl-cell ' + st + (on ? ' on' : '') + (c.id ? ' key' : '')} title={tip}
                        onMouseDown={(e) => {
                          if (editing) return;
                          // Clicking away from a cell being edited saves it first (as Excel does), then moves there.
                          if (edit) { e.preventDefault(); void commit({ id: row.id, c: ci }); return; }
                          p.onSel({ r: ri, c: ci });
                        }}
                        onDoubleClick={() => { if (p.canEdit(c)) setEdit({ id: row.id, col: c.key, v: val }); else p.onReadOnly(c); }}>
                        {editing ? (
                          <>
                            <input className="xl-in" autoFocus value={edit.v} aria-label={'Edit ' + c.label + ', row ' + (ri + 2)} maxLength={MAX_CELL}
                              readOnly={busy} aria-busy={busy} aria-invalid={edit.err ? true : undefined} aria-describedby={edit.err ? 'xl-err' : undefined}
                              onChange={(e) => setEdit({ ...edit, v: e.target.value, err: undefined })} onKeyDown={onEditKey} onBlur={() => void commit(null)} />
                            {edit.err ? <span id="xl-err" className="xl-err" role="alert">{edit.err}</span> : null}
                          </>
                        ) : <>{st === 'conflict' ? <span className="xl-bang" aria-hidden="true">!</span> : null}<span className="xl-v">{val}</span></>}
                      </div>
                    );
                  })}
                  <div className="xl-cell fill" aria-hidden="true"></div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
      {!rows.length ? <div className="xl-empty">{p.empty}</div> : null}
    </div>
  );
}

function FunnelIcon() {
  return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0h10L6 5v5L4 9V5z" fill="currentColor" /></svg>;
}

/** Excel's AutoFilter dropdown: sort, a search box and a tick list of the column's values ((Blanks) last). */
function FilterMenu(p: { col: BomColumn; first: boolean; values: string[]; picked: string[] | null; sort: 'asc' | 'desc' | null; onClose(): void; onSort(d: 'asc' | 'desc' | null): void; onApply(v: string[] | null): void }) {
  const [q, setQ] = useState('');
  const [on, setOn] = useState<Set<string>>(() => new Set(p.picked ?? p.values));
  const ref = useRef<HTMLDivElement>(null);
  const allRef = useRef<HTMLInputElement>(null);
  const shown = p.values.filter((v) => (v || '(blanks)').toLowerCase().includes(q.toLowerCase()));
  const nOn = shown.filter((v) => on.has(v)).length;
  const allOn = shown.length > 0 && nOn === shown.length;
  useEffect(() => { if (allRef.current) allRef.current.indeterminate = nOn > 0 && !allOn; }, [nOn, allOn]);
  useEffect(() => {
    const out = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest?.('.xl-filter')) p.onClose(); };
    document.addEventListener('mousedown', out);
    return () => document.removeEventListener('mousedown', out);
  }, [p]);
  const toggle = (v: string) => setOn((s) => { const n = new Set(s); if (n.has(v)) n.delete(v); else n.add(v); return n; });
  const apply = () => {
    // With a search, Excel keeps only the ticked values that match it.
    const keep = q ? shown.filter((v) => on.has(v)) : p.values.filter((v) => on.has(v));
    p.onApply(keep.length === p.values.length ? null : keep);
  };
  // Tab stays inside the dialog (Esc closes it).
  const trap = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') { p.onClose(); return; }
    if (e.key !== 'Tab' || !ref.current) return;
    const f = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled),input')];
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
  };
  const id = 'xlf-' + p.col.key;
  return (
    <div className={'xl-menu' + (p.first ? ' left' : '')} ref={ref} role="dialog" aria-modal="true" aria-label={'Filter ' + p.col.label} onKeyDown={trap}>
      <button className={'xl-mi' + (p.sort === 'asc' ? ' on' : '')} aria-pressed={p.sort === 'asc'} onClick={() => p.onSort(p.sort === 'asc' ? null : 'asc')}><span aria-hidden="true">A↓Z</span> Sort A to Z</button>
      <button className={'xl-mi' + (p.sort === 'desc' ? ' on' : '')} aria-pressed={p.sort === 'desc'} onClick={() => p.onSort(p.sort === 'desc' ? null : 'desc')}><span aria-hidden="true">Z↓A</span> Sort Z to A</button>
      <button className="xl-mi" disabled={!p.picked} onClick={() => p.onApply(null)}><span aria-hidden="true">✕</span> Clear filter from “{p.col.label}”</button>
      <hr />
      <label className="sr-only" htmlFor={id + '-q'}>Search values of {p.col.label}</label>
      <input id={id + '-q'} className="xl-search" placeholder="Search" value={q} autoFocus onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') apply(); }} />
      <div className="xl-list" role="group" aria-label={'Values of ' + p.col.label}>
        <label className="xl-li"><input ref={allRef} type="checkbox" checked={allOn} onChange={() => setOn((s) => { const n = new Set(s); shown.forEach((v) => (allOn ? n.delete(v) : n.add(v))); return n; })} /> <b>(Select all{q ? ' search results' : ''})</b></label>
        {shown.slice(0, 500).map((v) => <label key={v || '∅'} className="xl-li"><input type="checkbox" checked={on.has(v)} onChange={() => toggle(v)} /> {v || <i>(Blanks)</i>}</label>)}
        {shown.length > 500 ? <div className="small muted" style={{ padding: 6 }}>{shown.length - 500} more: type in Search to narrow the list</div> : null}
        {!shown.length ? <div className="small muted" style={{ padding: 6 }}>No matches</div> : null}
      </div>
      <div className="xl-mfoot"><button className="btn sm primary" onClick={apply} disabled={!nOn && !!q}>OK</button><button className="btn sm" onClick={p.onClose}>Cancel</button></div>
    </div>
  );
}
