/* Spreadsheet-style editable list (Change Point List, New Part List): arrow keys / Enter / Tab move between
   cells, typing or F2 starts editing, Esc cancels, pasting rows copied from Excel (tab-separated) fills the grid
   from the active cell and adds rows as needed. Read-only columns (engine results, Costing figures) are skipped
   when editing. */
import { useRef, useState, type ClipboardEvent, type KeyboardEvent, type ReactNode } from 'react';

export interface ListCol<T> {
  k: string;
  label: string;
  w?: number;
  num?: boolean;
  required?: boolean;
  /** Value shown and edited as text. Omit for display-only columns. */
  get?(row: T): string;
  set?(row: T, v: string): T;
  /** Custom display (badges, costs). */
  render?(row: T): ReactNode;
  readOnly?: boolean | ((row: T) => boolean);
}

export function ListGrid<T extends { id: string }>(p: {
  id: string; label: string; cols: ListCol<T>[]; rows: T[]; editable: boolean; minRows?: number;
  fixed?: ReactNode; newRow(): T; onChange(rows: T[]): void; empty?: string;
}) {
  const { cols, rows, editable } = p;
  const [at, setAt] = useState<{ r: number; c: number }>({ r: 0, c: 0 });
  const [edit, setEdit] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const ro = (c: ListCol<T>, row: T | undefined) => !editable || !c.set || !c.get || (typeof c.readOnly === 'function' ? !!row && c.readOnly(row) : !!c.readOnly);
  const nRows = Math.max(rows.length + (editable ? 1 : 0), p.minRows ?? 0);
  const cellId = (r: number, c: number) => p.id + '-' + r + '-' + c;

  const move = (dr: number, dc: number) => {
    setAt((a) => {
      let r = a.r + dr, c = a.c + dc;
      if (c >= cols.length) { c = 0; r++; }
      if (c < 0) { c = cols.length - 1; r--; }
      return { r: Math.max(0, Math.min(nRows - 1, r)), c };
    });
  };
  const put = (r: number, colIdx: number, v: string, base = rows) => {
    const col = cols[colIdx];
    if (!col?.set) return base;
    const list = base.slice();
    while (list.length <= r) list.push(p.newRow());
    if (ro(col, list[r])) return base;
    list[r] = col.set(list[r], v);
    return list;
  };
  const commit = () => {
    if (edit == null) return;
    p.onChange(put(at.r, at.c, edit));
    setEdit(null);
  };
  const startEdit = (seed?: string) => {
    const row = rows[at.r], col = cols[at.c];
    if (ro(col, row)) return;
    setEdit(seed ?? (row && col.get ? col.get(row) : ''));
  };
  const onKey = (e: KeyboardEvent) => {
    if (edit != null) {
      if (e.key === 'Enter') { e.preventDefault(); commit(); move(1, 0); box.current?.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); commit(); move(0, e.shiftKey ? -1 : 1); box.current?.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); setEdit(null); box.current?.focus(); }
      return;
    }
    const k = e.key;
    if (k === 'ArrowDown') { e.preventDefault(); move(1, 0); }
    else if (k === 'ArrowUp') { e.preventDefault(); move(-1, 0); }
    else if (k === 'ArrowRight') { e.preventDefault(); move(0, 1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); move(0, -1); }
    else if (k === 'Tab') { if ((e.shiftKey && at.r === 0 && at.c === 0) || (!e.shiftKey && at.r === nRows - 1 && at.c === cols.length - 1)) return; e.preventDefault(); move(0, e.shiftKey ? -1 : 1); }
    else if (k === 'Enter' || k === 'F2') { e.preventDefault(); startEdit(); }
    else if ((k === 'Delete' || k === 'Backspace') && editable) { e.preventDefault(); p.onChange(put(at.r, at.c, '')); }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && editable) { e.preventDefault(); startEdit(k); }
  };
  const onPaste = (e: ClipboardEvent) => {
    if (!editable || edit != null) return;
    const txt = e.clipboardData.getData('text/plain');
    if (!txt) return;
    e.preventDefault();
    const lines = txt.replace(/\r/g, '').replace(/\n$/, '').split('\n').slice(0, 60);
    let list = rows;
    lines.forEach((ln, i) => ln.split('\t').forEach((v, j) => { if (at.c + j < cols.length) list = put(at.r + i, at.c + j, v.trim(), list); }));
    p.onChange(list);
  };
  const remove = (i: number) => p.onChange(rows.filter((_, j) => j !== i));

  return (
    <div className="lg-wrap">
      <div ref={box} className="lg" role="grid" aria-label={p.label} tabIndex={0} aria-activedescendant={cellId(at.r, at.c)}
        aria-rowcount={nRows + 1} onKeyDown={(e) => { e.stopPropagation(); onKey(e); }} onPaste={(e) => { e.stopPropagation(); onPaste(e); }}
        style={{ gridTemplateColumns: cols.map((c) => (c.w ? c.w + 'px' : 'minmax(90px,1fr)')).join(' ') + (editable ? ' 30px' : '') }}>
        <div role="row" className="lg-row">
          {cols.map((c) => <div key={c.k} role="columnheader" className="lg-h">{c.label}{c.required ? <span aria-hidden="true" className="req"> *</span> : null}</div>)}
          {editable ? <div role="columnheader" className="lg-h"><span className="sr-only">Remove</span></div> : null}
        </div>
        {p.fixed}
        {Array.from({ length: nRows }, (_, r) => {
          const row = rows[r];
          return (
            <div role="row" className="lg-row" key={row?.id ?? 'blank' + r}>
              {cols.map((c, ci) => {
                const on = at.r === r && at.c === ci;
                const txt = row && c.get ? c.get(row) : '';
                const missing = c.required && row && !txt.trim();
                return (
                  <div key={c.k} id={cellId(r, ci)} role="gridcell" aria-readonly={ro(c, row) || undefined} aria-invalid={missing || undefined}
                    className={'lg-c ' + (on ? 'on ' : '') + (c.num ? 'num r ' : '') + (ro(c, row) ? 'ro ' : '') + (missing ? 'miss' : '')}
                    onMouseDown={() => { if (edit != null && !on) commit(); setAt({ r, c: ci }); }} onDoubleClick={() => startEdit()}>
                    {on && edit != null
                      ? <input className="lg-in" autoFocus value={edit} aria-label={c.label + ', row ' + (r + 1)} onChange={(e) => setEdit(e.target.value)} onBlur={commit} onKeyDown={(e) => { e.stopPropagation(); onKey(e); }} />
                      : c.render && row ? c.render(row) : txt || (r === rows.length && editable && ci === 0 ? <span className="muted small">Type or paste to add…</span> : '')}
                  </div>
                );
              })}
              {editable ? <div role="gridcell" className="lg-c ro">{row ? <button className="lg-x" aria-label={'Remove row ' + (r + 1)} onClick={() => remove(r)}>×</button> : null}</div> : null}
            </div>
          );
        })}
      </div>
      {!rows.length && !editable && p.empty ? <div className="small muted" style={{ padding: '6px 8px' }}>{p.empty}</div> : null}
    </div>
  );
}
