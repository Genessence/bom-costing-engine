/* An Excel-like sheet for the BOM Master: column letters and row numbers, SAP's headers as row 1 with an AutoFilter
   button on each, gridlines, a green active-cell border, resizable columns, and Excel's keys (arrows, Home/End,
   Ctrl+Home/End, PageUp/PageDown, Enter/F2 or typing to edit, Enter/Tab to commit and move, Esc to cancel, Ctrl+C to
   copy). Rows are windowed so a full SAP export stays fast. Purely presentational: the page owns data and saving. */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent as RMouseEvent } from 'react';
import { cellState, cellValue, colLetter, distinctValues, type BomColumn, type BomRow, type ColFilters } from '../../domain/bomMaster';
import { person } from '../../components/ui';

export const ROW_H = 24;
const HEAD_H = ROW_H * 2; // letters row + SAP header row (row 1)
const NUM_W = 46;
export interface Sel { r: number; c: number }
export interface SortState { col: string; dir: 'asc' | 'desc' }

export function ExcelSheet(p: {
  columns: BomColumn[];
  /** Rows after search, filters and sort (what the sheet shows). */
  rows: BomRow[];
  /** Every row (for the filter dropdown values). */
  all: BomRow[];
  sel: Sel;
  onSel(s: Sel): void;
  canEdit(col: BomColumn): boolean;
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
}) {
  const { columns, rows, sel } = p;
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [height, setHeight] = useState(480);
  const [edit, setEdit] = useState<{ v: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [menu, setMenu] = useState<string | null>(null);
  const w = (c: BomColumn) => p.widths[c.key] ?? c.w;
  const cellId = (r: number, c: number) => 'bm-c-' + r + '-' + c;
  const active = rows[sel.r];
  const activeCol = columns[sel.c];
  const editable = !!active && !!activeCol && p.canEdit(activeCol);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.clientHeight));
    ro.observe(el);
    setHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);
  // Keep the active cell in view (it may not be rendered yet, so scroll by arithmetic).
  useEffect(() => {
    const el = box.current;
    if (!el || !rows.length) return;
    const y = sel.r * ROW_H;
    if (y < el.scrollTop) el.scrollTop = y;
    else if (y + ROW_H > el.scrollTop + el.clientHeight - HEAD_H) el.scrollTop = y + ROW_H - el.clientHeight + HEAD_H;
  }, [sel.r, rows.length]);
  useEffect(() => { if (p.editSignal && editable) setEdit({ v: cellValue(active, activeCol.key) }); }, [p.editSignal]); // eslint-disable-line react-hooks/exhaustive-deps

  const first = Math.max(0, Math.floor(top / ROW_H) - 8);
  const last = Math.min(rows.length, Math.ceil((top + height) / ROW_H) + 8);
  const clamp = (s: Sel): Sel => ({ r: Math.max(0, Math.min(rows.length - 1, s.r)), c: Math.max(0, Math.min(columns.length - 1, s.c)) });
  const go = (s: Sel) => p.onSel(clamp(s));
  const focusGrid = () => setTimeout(() => box.current?.focus(), 0);

  const commit = async (move: Sel | null) => {
    if (!edit || !active || !activeCol) return;
    const v = edit.v;
    if (v === cellValue(active, activeCol.key)) { setEdit(null); if (move) go(move); focusGrid(); return; }
    setBusy(true);
    const err = await p.onCommit(active, activeCol, v);
    setBusy(false);
    if (err) return; // keep the editor open with the text; the page shows the error
    setEdit(null);
    if (move) go(move);
    focusGrid();
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (edit || menu || !rows.length) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const page = Math.max(1, Math.floor((height - HEAD_H) / ROW_H) - 1);
    const moves: Record<string, Sel> = {
      ArrowUp: { r: sel.r - 1, c: sel.c }, ArrowDown: { r: sel.r + 1, c: sel.c }, ArrowLeft: { r: sel.r, c: sel.c - 1 }, ArrowRight: { r: sel.r, c: sel.c + 1 },
      PageUp: { r: sel.r - page, c: sel.c }, PageDown: { r: sel.r + page, c: sel.c },
      Home: ctrl ? { r: 0, c: 0 } : { r: sel.r, c: 0 }, End: ctrl ? { r: rows.length - 1, c: columns.length - 1 } : { r: sel.r, c: columns.length - 1 },
    };
    if (ctrl && e.key === 'ArrowUp') moves.ArrowUp = { r: 0, c: sel.c };
    if (ctrl && e.key === 'ArrowDown') moves.ArrowDown = { r: rows.length - 1, c: sel.c };
    if (moves[e.key]) { e.preventDefault(); go(moves[e.key]); return; }
    if (e.key === 'Tab') { e.preventDefault(); go({ r: sel.r, c: sel.c + (e.shiftKey ? -1 : 1) }); return; }
    if (ctrl && e.key.toLowerCase() === 'c' && active && activeCol) { void navigator.clipboard?.writeText(cellValue(active, activeCol.key)).catch(() => undefined); return; }
    if (!editable) { if (e.key === 'Enter') { e.preventDefault(); go({ r: sel.r + (e.shiftKey ? -1 : 1), c: sel.c }); } return; }
    if (e.key === 'Enter' || e.key === 'F2') { e.preventDefault(); setEdit({ v: cellValue(active, activeCol.key) }); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); setEdit({ v: '' }); return; }
    if (e.key.length === 1 && !ctrl && !e.altKey) { e.preventDefault(); setEdit({ v: e.key }); }
  };
  const onEditKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') { e.preventDefault(); void commit({ r: sel.r + (e.shiftKey ? -1 : 1), c: sel.c }); }
    else if (e.key === 'Tab') { e.preventDefault(); void commit({ r: sel.r, c: sel.c + (e.shiftKey ? -1 : 1) }); }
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
    <div className="xl-box" ref={box} tabIndex={0} role="grid" aria-label={p.label} aria-rowcount={rows.length + 1} aria-colcount={columns.length + 1}
      aria-activedescendant={rows.length && !edit ? cellId(sel.r, sel.c) : undefined} aria-multiselectable="false"
      onKeyDown={onKey} onScroll={(e) => setTop(e.currentTarget.scrollTop)}>
      <div className="xl-sheet" style={{ minWidth: total + 120, height: HEAD_H + rows.length * ROW_H }}>
        <div className="xl-head" style={{ gridTemplateColumns: tmpl }} role="presentation">
          <div className="xl-corner" aria-hidden="true"></div>
          {columns.map((c, ci) => (
            <div key={c.key} className={'xl-letter' + (ci === sel.c ? ' on' : '')} aria-hidden="true">{colLetter(ci)}
              <span className="xl-grip" onMouseDown={(e) => startResize(e, c)} onDoubleClick={() => p.onWidth(c.key, c.w)} title="Drag to resize; double-click to reset"></span></div>
          ))}
          <div className="xl-letter fill" aria-hidden="true">{colLetter(columns.length)}</div>
          <div className="xl-num head" role="rowheader" aria-label="Row 1, headers">1</div>
          {columns.map((c) => {
            const f = p.filters[c.key], filtered = Array.isArray(f), sorted = p.sort?.col === c.key ? p.sort.dir : null;
            return (
              <div key={c.key} className="xl-hcell" role="columnheader" aria-sort={sorted === 'asc' ? 'ascending' : sorted === 'desc' ? 'descending' : 'none'}>
                <span className="xl-htext">{c.label}</span>
                <button className={'xl-filter' + (filtered || sorted ? ' on' : '')} aria-haspopup="dialog" aria-expanded={menu === c.key}
                  aria-label={'Filter and sort ' + c.label + (filtered ? ' (filtered)' : '') + (sorted ? ' (sorted ' + (sorted === 'asc' ? 'A to Z' : 'Z to A') + ')' : '')}
                  onClick={() => setMenu(menu === c.key ? null : c.key)}>{filtered ? <FunnelIcon /> : sorted === 'asc' ? '↑' : sorted === 'desc' ? '↓' : '▾'}</button>
                {menu === c.key ? (
                  <FilterMenu col={c} values={distinctValues(p.all, c.key)} picked={f ?? null} sort={sorted}
                    onClose={() => { setMenu(null); focusGrid(); }}
                    onSort={(dir) => { p.onSort(dir ? { col: c.key, dir } : null); setMenu(null); focusGrid(); }}
                    onApply={(vals) => { p.onFilter(c.key, vals); setMenu(null); focusGrid(); }} />
                ) : null}
              </div>
            );
          })}
          <div className="xl-hcell fill" aria-hidden="true"></div>
        </div>
        <div style={{ height: first * ROW_H }} aria-hidden="true"></div>
        {rows.slice(first, last).map((row, k) => {
          const ri = first + k;
          return (
            <div key={row.id} className={'xl-row' + (row.inSap ? '' : ' gone')} style={{ gridTemplateColumns: tmpl }} role="row" aria-rowindex={ri + 2}>
              <div className={'xl-num' + (ri === sel.r ? ' on' : '')} role="rowheader" title={row.inSap ? undefined : 'No longer returned by SAP'}>{ri + 2}</div>
              {columns.map((c, ci) => {
                const st = cellState(row, c.key), on = ri === sel.r && ci === sel.c, val = cellValue(row, c.key);
                const fx = row.fix[c.key];
                const tip = fx ? (st === 'conflict' ? 'SAP now says “' + (row.sap[c.key] || '(blank)') + '”. ' : '') + 'Corrected by ' + person(fx.by).name + ' on ' + fx.t + '. SAP had: “' + (fx.sapAtFix || '(blank)') + '”' : st === 'blank' ? 'Blank in SAP' : undefined;
                return (
                  <div key={c.key} id={cellId(ri, ci)} role="gridcell" aria-selected={on} aria-readonly={!p.canEdit(c)} aria-colindex={ci + 2}
                    aria-label={c.label + ', row ' + (ri + 2) + ': ' + (val || 'blank') + (st === 'fixed' ? ', corrected' : st === 'conflict' ? ', corrected, SAP has changed since' : '')}
                    className={'xl-cell ' + st + (on ? ' on' : '') + (c.id ? ' key' : '')} title={tip}
                    onMouseDown={(e) => {
                      if (on && edit) return;
                      // Clicking away from a cell being edited saves it first (as Excel does), then moves.
                      if (edit) { e.preventDefault(); void commit({ r: ri, c: ci }); return; }
                      p.onSel({ r: ri, c: ci });
                    }}
                    onDoubleClick={() => { if (p.canEdit(c)) setEdit({ v: val }); }}>
                    {on && edit ? (
                      <input className="xl-in" autoFocus value={edit.v} aria-label={'Edit ' + c.label + ', row ' + (ri + 2)} maxLength={200} disabled={busy}
                        onChange={(e) => setEdit({ v: e.target.value })} onKeyDown={onEditKey} onBlur={() => void commit(null)} />
                    ) : <span className="xl-v">{val}</span>}
                  </div>
                );
              })}
              <div className="xl-cell fill" aria-hidden="true"></div>
            </div>
          );
        })}
        {!rows.length ? <div className="xl-empty">No rows match. Clear the search or filters to see the whole sheet.</div> : null}
      </div>
    </div>
  );
}

function FunnelIcon() {
  return <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M0 0h10L6 5v5L4 9V5z" fill="currentColor" /></svg>;
}

/** Excel's AutoFilter dropdown: sort, a search box and a tick list of the column's values ((Blanks) last). */
function FilterMenu(p: { col: BomColumn; values: string[]; picked: string[] | null; sort: 'asc' | 'desc' | null; onClose(): void; onSort(d: 'asc' | 'desc' | null): void; onApply(v: string[] | null): void }) {
  const [q, setQ] = useState('');
  const [on, setOn] = useState<Set<string>>(() => new Set(p.picked ?? p.values));
  const ref = useRef<HTMLDivElement>(null);
  const shown = p.values.filter((v) => (v || '(blanks)').toLowerCase().includes(q.toLowerCase()));
  const allOn = shown.length > 0 && shown.every((v) => on.has(v));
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
  const id = 'xlf-' + p.col.key;
  return (
    <div className="xl-menu" ref={ref} role="dialog" aria-label={'Filter ' + p.col.label} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') p.onClose(); }}>
      <button className={'xl-mi' + (p.sort === 'asc' ? ' on' : '')} onClick={() => p.onSort(p.sort === 'asc' ? null : 'asc')}><span aria-hidden="true">A↓Z</span> Sort A to Z</button>
      <button className={'xl-mi' + (p.sort === 'desc' ? ' on' : '')} onClick={() => p.onSort(p.sort === 'desc' ? null : 'desc')}><span aria-hidden="true">Z↓A</span> Sort Z to A</button>
      <button className="xl-mi" disabled={!p.picked} onClick={() => p.onApply(null)}><span aria-hidden="true">✕</span> Clear filter from “{p.col.label}”</button>
      <hr />
      <label className="sr-only" htmlFor={id + '-q'}>Search values of {p.col.label}</label>
      <input id={id + '-q'} className="xl-search" placeholder="Search" value={q} autoFocus onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') apply(); }} />
      <div className="xl-list" role="group" aria-label={'Values of ' + p.col.label}>
        <label className="xl-li"><input type="checkbox" checked={allOn} onChange={() => setOn((s) => { const n = new Set(s); shown.forEach((v) => (allOn ? n.delete(v) : n.add(v))); return n; })} /> <b>(Select all{q ? ' search results' : ''})</b></label>
        {shown.map((v) => <label key={v || '∅'} className="xl-li"><input type="checkbox" checked={on.has(v)} onChange={() => toggle(v)} /> {v || <i>(Blanks)</i>}</label>)}
        {!shown.length ? <div className="small muted" style={{ padding: 6 }}>No matches</div> : null}
      </div>
      <div className="xl-mfoot"><button className="btn sm primary" onClick={apply} disabled={!shown.some((v) => on.has(v)) && !!q}>OK</button><button className="btn sm" onClick={p.onClose}>Cancel</button></div>
    </div>
  );
}
