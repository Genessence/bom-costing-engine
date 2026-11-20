/* Amber's spec sheet drawn as a CSS grid from the extracted layout: Amber's column widths and row heights,
   merges, fonts, fills, borders and alignment, the in-cell pictures in column C and the values in column E.
   Behaves like Excel: click or arrow to a cell, type to overwrite, F2/Enter/double-click to edit, Enter moves
   down, Tab moves right, Esc cancels, Delete clears, and pasting a column of values fills down. */
import { forwardRef, useImperativeHandle, useMemo, useRef, useState, type ClipboardEvent, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react';
import { cellText } from '../../domain/amber/layout';
import { cellEditable, displayValue, keyRows, listBlocks, parseMerge, rowMap, type Layout, type Merge, type XlStyle } from '../../domain/amber/layout';
import { isTbc, isTbd, rowDef } from '../../domain/engine';
import { BASE_MODELS } from '../../domain/seed';
import type { ApprovedPart, PicSlot, Spec } from '../../domain/types';

export interface CellMark { from?: string; to?: string; who?: string; t?: string; remarks?: number; overridden?: boolean }
export interface ExcelGridHandle { focusKey(k: string): boolean }

interface Props {
  layout: Layout;
  spec: Spec;
  pics: Partial<Record<PicSlot, string>>;
  /** R&D may type into the customer-facing cells. */
  editable: boolean;
  /** Costing only: shows (and lets Costing edit) the Costing Specifications rows. */
  showInternal: boolean;
  internalEditable: boolean;
  parts: ApprovedPart[];
  changed: Set<string>;
  marks?: Record<string, CellMark>;
  warn?: Record<string, string>;
  onEdit(keys: string[], text: string): void;
  /** The active cell's fields (for pinning a remark). */
  onSelect?(keys: string[], row: number): void;
  changes: ReactNode;
  newParts: ReactNode;
  label: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const BW: Record<string, string> = { thin: '1px solid', hair: '1px solid', medium: '2px solid', thick: '3px solid', dashed: '1px dashed', dotted: '1px dotted', double: '3px double', mediumDashed: '2px dashed' };
const side = (b?: { style: string; color?: string }) => (b ? (BW[b.style] ?? '1px solid') + ' ' + (b.color ?? '#000') : undefined);
const SLOT_OF: Record<string, PicSlot> = { 'idu.png': 'idu', 'odu.png': 'odu', 'remote.png': 'remote' };

function css(st: XlStyle | undefined): CSSProperties {
  if (!st) return {};
  const a = st.align;
  return {
    fontFamily: `"${st.font.name}", Carlito, Calibri, Arial, sans-serif`,
    fontSize: (st.font.size * 4) / 3 + 'px',
    fontWeight: st.font.bold ? 700 : 400,
    fontStyle: st.font.italic ? 'italic' : undefined,
    textDecoration: st.font.underline ? 'underline' : undefined,
    color: st.font.color,
    background: st.fill,
    borderLeft: side(st.border.l), borderRight: side(st.border.r), borderTop: side(st.border.t), borderBottom: side(st.border.b),
    justifyContent: a.h === 'center' || a.h === 'centerContinuous' ? 'center' : a.h === 'right' ? 'flex-end' : 'flex-start',
    textAlign: a.h === 'center' ? 'center' : a.h === 'right' ? 'right' : 'left',
    alignItems: a.v === 'top' ? 'flex-start' : a.v === 'center' ? 'center' : 'flex-end',
    whiteSpace: a.wrap ? 'normal' : 'nowrap',
    paddingLeft: a.indent ? a.indent * 9 : undefined,
  };
}

export const ExcelGrid = forwardRef<ExcelGridHandle, Props>(function ExcelGrid(p, fwd) {
  const L = p.layout;
  const [at, setAt] = useState<{ r: number; c: number }>({ r: 2, c: 5 });
  const [edit, setEdit] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  const model = useMemo(() => {
    const byRow = new Map(rowMap(L).map((x) => [x.r, x]));
    const cells = new Map(L.cells.map((c) => [c.r + ':' + c.c, c]));
    const merges = L.merges.map(parseMerge);
    const heights = new Map(L.rows.map((r) => [r.r, r.px]));
    const blocks = listBlocks(L);
    // Costing Specifications: from its header row to the last internal row.
    const head = L.cells.find((c) => c.c === 2 && /^costing specifications/i.test(String(c.v ?? '')));
    const intRows = rowMap(L).filter((x) => x.mode === 'internal').map((x) => x.r);
    const internal = head && intRows.length ? { r1: head.r, r2: Math.max(...intRows) } : null;
    return { byRow, cells, merges, heights, blocks, internal, keyRow: keyRows(L) };
  }, [L]);

  const hidden = (r: number) => !p.showInternal && !!model.internal && r >= model.internal.r1 && r <= model.internal.r2;
  const inBlock = (r: number): 'changes' | 'parts' | null => {
    const b = model.blocks;
    if (b.changes && r >= b.changes.r1 && r <= b.changes.r2) return 'changes';
    if (b.parts && r >= b.parts.r1 && r <= b.parts.r2) return 'parts';
    return null;
  };
  const mergeAt = (r: number, c: number): Merge | undefined => model.merges.find((m) => r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2);
  const keysAt = (r: number, c: number): string[] => (c === 5 ? model.byRow.get(r)?.keys ?? [] : []);
  const canEdit = (r: number, c: number) => {
    const ks = keysAt(r, c);
    if (!ks.length) return false;
    const ri = model.byRow.get(r)!;
    if (ri.mode === 'internal') return p.internalEditable;
    if (ri.mode === 'base') return p.editable;
    return p.editable && cellEditable(ks);
  };
  const valueOf = (r: number): string => {
    const ri = model.byRow.get(r)!;
    if (ri.mode === 'base') { const b = BASE_MODELS.find((x) => x.id === p.spec.baseModel); return b ? b.code : ''; }
    return displayValue(ri.keys, p.spec, cellText);
  };

  useImperativeHandle(fwd, () => ({
    focusKey: (k: string) => {
      const r = model.keyRow.get(k);
      if (!r || hidden(r)) return false;
      setAt({ r, c: 5 });
      setEdit(null);
      requestAnimationFrame(() => {
        const el = document.getElementById('xl-E' + r);
        el?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
        box.current?.focus({ preventScroll: true });
      });
      return true;
    },
  }));

  const visibleRows = useMemo(() => Array.from({ length: L.maxRow }, (_, i) => i + 1).filter((r) => !hidden(r)), [L, p.showInternal]); // eslint-disable-line react-hooks/exhaustive-deps
  const select = (r: number, c: number) => { setAt({ r, c }); p.onSelect?.(keysAt(r, c), r); };
  const step = (dr: number, dc: number) => {
    let { r, c } = at;
    const start = mergeAt(r, c);
    for (let i = 0; i < 200; i++) {
      r += dr; c += dc;
      if (c > 5) { c = 2; r++; } if (c < 2) { c = 5; r--; }
      if (r < 1 || r > L.maxRow) return;
      if (hidden(r) || inBlock(r)) continue;
      const m = mergeAt(r, c);
      if (start && m === start) continue;
      if (m) { r = dr || dc ? (dr > 0 ? m.r1 : dr < 0 ? m.r1 : r) : r; c = m.c1; }
      select(r, c);
      return;
    }
  };
  const commit = (text = edit) => {
    if (text == null) return;
    const ks = keysAt(at.r, at.c);
    if (ks.length && text !== valueOf(at.r)) p.onEdit(ks, text);
    setEdit(null);
  };
  const begin = (seed?: string) => { if (canEdit(at.r, at.c)) setEdit(seed ?? valueOf(at.r)); };

  const onKey = (e: KeyboardEvent) => {
    if (edit != null) {
      if (e.key === 'Enter') { e.preventDefault(); commit(); step(1, 0); box.current?.focus(); }
      else if (e.key === 'Tab') { e.preventDefault(); commit(); step(0, e.shiftKey ? -1 : 1); box.current?.focus(); }
      else if (e.key === 'Escape') { e.preventDefault(); setEdit(null); box.current?.focus(); }
      return;
    }
    const k = e.key;
    if (k === 'ArrowDown') { e.preventDefault(); step(1, 0); }
    else if (k === 'ArrowUp') { e.preventDefault(); step(-1, 0); }
    else if (k === 'ArrowRight') { e.preventDefault(); step(0, 1); }
    else if (k === 'ArrowLeft') { e.preventDefault(); step(0, -1); }
    else if (k === 'Tab') { e.preventDefault(); step(0, e.shiftKey ? -1 : 1); }
    else if (k === 'Enter') { e.preventDefault(); if (canEdit(at.r, at.c)) begin(); else step(1, 0); }
    else if (k === 'F2') { e.preventDefault(); begin(); }
    else if ((k === 'Delete' || k === 'Backspace') && canEdit(at.r, at.c)) { e.preventDefault(); p.onEdit(keysAt(at.r, at.c), ''); }
    else if (k.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && canEdit(at.r, at.c)) {
      const d = rowDef(keysAt(at.r, at.c)[0]);
      e.preventDefault();
      begin(d && (d.kind === 'choice' || d.kind === 'yn' || d.kind === 'yno' || d.kind === 'part') ? undefined : k);
    }
  };
  const onPaste = (e: ClipboardEvent) => {
    if (edit != null) return;
    const lines = e.clipboardData.getData('text/plain').replace(/\r/g, '').replace(/\n$/, '').split('\n');
    if (!lines.length || at.c !== 5) return;
    e.preventDefault();
    let r = at.r;
    lines.forEach((ln) => {
      while (r <= L.maxRow && (hidden(r) || inBlock(r) || !keysAt(r, 5).length)) r++;
      if (r > L.maxRow) return;
      if (canEdit(r, 5)) p.onEdit(keysAt(r, 5), ln.split('\t')[0].trim());
      r++;
    });
  };

  /* ----- drawing ----- */
  const colPx = [34, ...Array.from({ length: L.maxCol }, (_, i) => L.cols.find((c) => c.c === i + 1)?.px ?? L.defaultColPx)];
  const segs: (number[] | { block: 'changes' | 'parts'; m: Merge })[] = [];
  let cur: number[] = [];
  for (let i = 0; i < visibleRows.length; i++) {
    const r = visibleRows[i];
    const b = inBlock(r);
    if (b) {
      if (cur.length) { segs.push(cur); cur = []; }
      const m = model.blocks[b]!;
      segs.push({ block: b, m });
      while (i + 1 < visibleRows.length && visibleRows[i + 1] <= m.r2) i++;
      continue;
    }
    cur.push(r);
  }
  if (cur.length) segs.push(cur);

  const renderSeg = (rows: number[], si: number) => {
    const idx = new Map(rows.map((r, i) => [r, i + 2]));
    const items: ReactNode[] = [];
    rows.forEach((r) => {
      items.push(<div key={'g' + r} className="xl-rn" style={{ gridRow: idx.get(r), gridColumn: 1 }} aria-hidden="true">{r}</div>);
      for (let c = 1; c <= L.maxCol; c++) {
        const m = mergeAt(r, c);
        if (m && (m.c1 !== c || (m.r1 !== r && idx.has(m.r1)))) continue;
        const last = m ? Math.max(...rows.filter((x) => x >= r && x <= m.r2)) : r;
        const cell = model.cells.get(r + ':' + c);
        const st = cell ? L.styles[cell.s] : undefined;
        const ks = keysAt(r, c);
        const on = at.r === r && at.c === c;
        const mapped = ks.length > 0;
        let txt = mapped ? valueOf(r) : String(cell?.v ?? '');
        if (!mapped && typeof cell?.v === 'string') txt = cell.v.replace(/\r?\n/g, ' ');
        const def = mapped ? rowDef(ks[0]) : undefined;
        const mark = mapped ? ks.map((k) => p.marks?.[k]).find(Boolean) : undefined;
        const warn = mapped ? ks.map((k) => p.warn?.[k]).find(Boolean) : undefined;
        const chg = mapped && ks.some((k) => p.changed.has(k));
        const cond = L.cond.find((cf) => mapped && txt === cf.text && inRange(cf.sqref, r, c));
        const style: CSSProperties = { ...css(st), gridRow: `${idx.get(r)} / ${idx.get(last)! + 1}`, gridColumn: `${c + 1} / ${(m ? m.c2 : c) + 2}` };
        if (cond) { style.background = cond.style.fill; style.color = cond.style.fontColor; }
        const tips = [mark?.from != null || mark?.to != null ? `<b>Changed</b><br>${esc(mark?.from || '(blank)')} → ${esc(mark?.to || '(blank)')}${mark?.who ? '<br>' + esc(mark.who) + ', ' + esc(mark.t ?? '') : ''}` : '',
          mark?.overridden ? 'Overridden by Costing' : '', warn ? esc(warn) : '', mark?.remarks ? mark.remarks + ' remark' + (mark.remarks > 1 ? 's' : '') : ''].filter(Boolean).join('<hr>');
        const cls = ['xl-c', on ? 'on' : '', mapped ? 'val' : '', canEdit(r, c) ? 'ed' : '', chg ? 'chg' : '', mark && (mark.from != null || mark.to != null) ? 'mk' : '',
          warn ? 'wrn' : '', mapped && (isTbd(txt) || isTbc(txt)) ? 'tbd' : '', model.byRow.get(r)?.mode === 'internal' ? 'int' : ''].filter(Boolean).join(' ');
        items.push(
          <div key={r + ':' + c} id={'xl-' + String.fromCharCode(64 + c) + r} role="gridcell" className={cls} style={style}
            aria-label={mapped ? (def?.label ?? 'Value') + ': ' + (txt || 'blank') + (chg ? ', changed' : '') + (warn ? ', ' + warn : '') : undefined}
            aria-readonly={mapped && !canEdit(r, c) ? true : undefined}
            data-tip={tips || undefined}
            onMouseDown={(e) => { if (edit != null && !on) commit(); if (c >= 2) { e.preventDefault(); select(r, c); box.current?.focus({ preventScroll: true }); } }}
            onDoubleClick={() => begin()}>
            {on && edit != null ? <Editor keys={ks} value={edit} parts={p.parts} base={model.byRow.get(r)?.mode === 'base'} onChange={setEdit} onCommit={(v) => { commit(v); box.current?.focus(); }} onKey={onKey} />
              : <span className="xl-t">{txt}</span>}
            {mark?.remarks ? <i className="xl-rm" aria-hidden="true"></i> : null}
            {mark?.overridden ? <i className="xl-ov" aria-hidden="true"></i> : null}
          </div>,
        );
      }
    });
    L.pictures.forEach((pic) => {
      if (!idx.has(pic.r)) return;
      const m = model.merges.find((x) => x.r1 === pic.r && (x.c1 === 2 || x.c1 === 3));
      const last = m ? Math.max(...rows.filter((x) => x >= pic.r && x <= m.r2)) : pic.r;
      const slot = SLOT_OF[pic.file];
      const src = (slot && p.pics[slot]) || '/amber-spec/' + pic.file;
      items.push(<img key={'p' + pic.cell} className="xl-pic" src={src} alt={pic.label} loading="lazy"
        style={{ gridRow: `${idx.get(pic.r)} / ${idx.get(last)! + 1}`, gridColumn: 4 }}
        onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = 'hidden'; }} />);
    });
    return (
      <div key={'s' + si} className="xl-grid" role="presentation"
        style={{ gridTemplateColumns: colPx.map((x) => x + 'px').join(' '), gridTemplateRows: (si === 0 ? '22px ' : '0px ') + rows.map((r) => (model.heights.get(r) ?? L.defaultRowPx) + 'px').join(' ') }}>
        {si === 0 ? colPx.map((_, i) => <div key={'h' + i} className="xl-ch" style={{ gridRow: 1, gridColumn: i + 1 }} aria-hidden="true">{i ? String.fromCharCode(64 + i) : ''}</div>) : null}
        {items}
      </div>
    );
  };

  const activeId = 'xl-' + String.fromCharCode(64 + at.c) + at.r;
  return (
    <div className="xl-scroll">
      <div ref={box} className="xl" role="grid" aria-label={p.label} tabIndex={0} aria-activedescendant={document.getElementById(activeId) ? activeId : undefined}
        onKeyDown={onKey} onPaste={onPaste}>
        {segs.map((s, i) => Array.isArray(s) ? renderSeg(s, i) : (
          <div key={s.block} className="xl-block" style={{ gridTemplateColumns: colPx.slice(0, 3).map((x) => x + 'px').join(' ') + ' 1fr', minWidth: colPx.reduce((a, b) => a + b, 0) }}>
            <div className="xl-rn" aria-hidden="true">{s.m.r1}</div>
            <div className="xl-c xl-bl" style={css(L.styles[model.cells.get(s.m.r1 + ':2')?.s ?? 0])}><span className="xl-t">{String(model.cells.get(s.m.r1 + ':2')?.v ?? (s.block === 'changes' ? 'Change Point List' : 'New Part List'))}</span></div>
            <div className="xl-bg">{s.block === 'changes' ? p.changes : p.newParts}</div>
          </div>
        ))}
      </div>
    </div>
  );
});

function inRange(sqref: string, r: number, c: number) {
  return sqref.split(' ').some((a) => { const m = parseMerge(a.includes(':') ? a : a + ':' + a); return r >= m.r1 && r <= m.r2 && c >= m.c1 && c <= m.c2; });
}

function Editor({ keys, value, parts, base, onChange, onCommit, onKey }: {
  keys: string[]; value: string; parts: ApprovedPart[]; base: boolean; onChange(v: string): void; onCommit(v: string): void; onKey(e: KeyboardEvent): void;
}) {
  const d = rowDef(keys[0]);
  const stop = (e: KeyboardEvent) => { e.stopPropagation(); onKey(e); };
  if (base) {
    const cur = BASE_MODELS.find((b) => b.code === value)?.id ?? '';
    return <select className="xl-in" autoFocus value={cur} aria-label="Base model" onChange={(e) => onCommit(e.target.value)} onKeyDown={stop} onBlur={() => onCommit(cur)}>
      <option value="">Pick an Amber CBU base model</option>{BASE_MODELS.map((b) => <option key={b.id} value={b.id}>{b.code}</option>)}</select>;
  }
  if (d && d.kind === 'part') {
    const list = parts.filter((q) => q.slot === d.slot);
    return <select className="xl-in" autoFocus value={value} aria-label={d.label} onChange={(e) => onCommit(e.target.value)} onKeyDown={stop} onBlur={() => onCommit(value)}>
      <option value="">Part code missing</option>{list.map((q) => <option key={q.pc} value={q.pc}>{q.pc} · {q.make} {q.model}</option>)}
      {value && !list.some((q) => q.pc === value) ? <option value={value}>{value}</option> : null}</select>;
  }
  if (d && (d.kind === 'choice' || d.kind === 'yn' || d.kind === 'yno') && d.options) {
    return <select className="xl-in" autoFocus value={value} aria-label={d.label} onChange={(e) => onCommit(e.target.value)} onKeyDown={stop} onBlur={() => onCommit(value)}>
      <option value="">—</option>{d.options.map((o) => <option key={o} value={o}>{o}</option>)}{value && !d.options.includes(value) ? <option value={value}>{value}</option> : null}</select>;
  }
  return <input className="xl-in" autoFocus value={value} aria-label={d?.label ?? 'Value'} onChange={(e) => onChange(e.target.value)} onKeyDown={stop} onBlur={() => onCommit(value)} />;
}
