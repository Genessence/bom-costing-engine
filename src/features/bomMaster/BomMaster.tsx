/* BOM Master: the BOM items fetched from SAP, laid out exactly like SAP's Excel export, with search and Excel-style
   filters. SAP's data is not sanitised, so the Costing team (manager and team) corrects cells here over time; every
   correction keeps SAP's value, who and when, and a new fetch from SAP never overwrites it. R&D and Admin read it. */
import { useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { api, type BomFetchResult, type BomMasterView } from '../../api';
import { Avatar, busyLabel, Loaded, person } from '../../components/ui';
import { BOM_COLUMNS, bomStats, cellState, cellValue, colLetter, queryBom, type BomColumn, type BomQuery, type BomRow, type ColFilters } from '../../domain/bomMaster';
import { can } from '../../domain/permissions';
import { useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';
import { useLoad } from '../../state/useLoad';
import { ExcelSheet, type Sel, type SortState } from './ExcelSheet';

type Only = NonNullable<BomQuery['only']>;
const ONLY: [Only, string][] = [['all', 'All rows'], ['fixed', 'Corrected'], ['blank', 'Blanks'], ['conflict', 'SAP changed'], ['gone', 'Not in SAP']];
const focusGrid = () => setTimeout(() => document.querySelector<HTMLElement>('.xl-box')?.focus(), 0);

export function BomMaster() {
  const [view, setView] = useState<BomMasterView | null>(null);
  const state = useLoad(async () => setView(await api.bomMaster()), []);
  return <Loaded state={state} text="Loading the BOM Master">{() => (view ? <Sheet view={view} setView={setView} /> : null)}</Loaded>;
}

function Sheet({ view, setView }: { view: BomMasterView; setView: Dispatch<SetStateAction<BomMasterView | null>> }) {
  const u = useUser();
  const toast = useToast();
  const write = can(u.role, 'bomMaster:write');
  const columns = view.columns.length ? view.columns : BOM_COLUMNS;
  const [q, setQ] = useUiState('bmQ', () => '');
  const [filters, setFilters] = useUiState<ColFilters>('bmFilters', () => ({}));
  const [only, setOnly] = useUiState<Only>('bmOnly', () => 'all');
  const [sort, setSort] = useUiState<SortState | null>('bmSort', () => null);
  const [widths, setWidths] = useUiState<Record<string, number>>('bmWidths', () => ({}));
  const [sel, setSel] = useState<Sel>({ r: 0, c: 1 });
  const [fetching, setFetching] = useState(false);
  const [lastRes, setLastRes] = useState<BomFetchResult | null>(null);
  const [editSignal, setEditSignal] = useState(0);
  // As in Excel, the rows shown stay put while you edit (a filled blank stays on screen under "Blanks") until the
  // filter is changed or reapplied: `frozen` holds the item numbers in view when the first edit was saved.
  const [frozen, setFrozen] = useState<string[] | null>(null);
  const [bar, setBar] = useState<string | null>(null);
  const barTarget = useRef<{ id: string; col: string } | null>(null);
  const roNote = useRef(0);

  const live = useMemo(() => queryBom(view.rows, { q, filters, only, sort }), [view.rows, q, filters, only, sort]);
  const byId = useMemo(() => new Map(view.rows.map((r) => [r.id, r])), [view.rows]);
  const rows = useMemo(() => (frozen ? frozen.map((id) => byId.get(id)).filter((r): r is BomRow => !!r) : live), [frozen, byId, live]);
  const stale = !!frozen && (frozen.length !== live.length || frozen.some((id, i) => live[i]?.id !== id));
  const stats = useMemo(() => bomStats(view.rows), [view.rows]);
  const s = { r: Math.min(sel.r, Math.max(0, rows.length - 1)), c: sel.c };
  const row = rows[s.r] as BomRow | undefined;
  const col = columns[s.c];
  const canEdit = (c: BomColumn) => write && !c.id;
  const filtered = Object.values(filters).some(Array.isArray) || !!q.trim() || only !== 'all';
  const requery = () => { setFrozen(null); setSel({ r: 0, c: s.c }); };

  const save = async (r: BomRow, c: BomColumn, value: string): Promise<string | null> => {
    try {
      const { row: nr, entry } = await api.saveBomCell(r.id, c.key, value);
      if (!frozen) setFrozen(rows.map((x) => x.id));
      setView((prev) => (prev ? { ...prev, rows: prev.rows.map((x) => (x.id === nr.id ? nr : x)), log: entry ? [entry, ...prev.log] : prev.log } : prev));
      return null;
    } catch (e) { const m = (e as Error).message; toast(m, true); return m; }
  };
  const fetchSap = async () => {
    setFetching(true);
    try {
      const res = await api.fetchBomFromSap();
      setView(res.view); setLastRes(res); setFrozen(null);
      toast('Fetched from SAP: ' + fetchSummary(res) + '. Your corrections were kept.');
    } catch (e) { toast((e as Error).message, true); }
    setFetching(false);
  };
  const clearAll = () => { setQ(''); setFilters({}); setOnly('all'); setSort(null); requery(); };
  const onReadOnly = (c: BomColumn) => {
    if (Date.now() - roNote.current < 4000) return;
    roNote.current = Date.now();
    toast(c.id ? c.label + ' is SAP\'s key for the row and cannot be corrected here.' : 'Read-only: only the costing team corrects the BOM Master.');
  };
  /** Select the next cell SAP changed under a correction (after the active one), switching to "SAP changed" if needed. */
  const reviewNext = () => {
    const hits = (list: BomRow[]) => list.flatMap((r, ri) => columns.map((c, ci) => (cellState(r, c.key) === 'conflict' ? { r: ri, c: ci } : null)).filter((x): x is Sel => !!x));
    let h = hits(rows);
    if (!h.length) { setOnly('conflict'); setFilters({}); setQ(''); setFrozen(null); h = hits(queryBom(view.rows, { only: 'conflict', sort })); }
    const next = h.find((x) => x.r > s.r || (x.r === s.r && x.c > s.c)) ?? h[0];
    if (next) { setSel(next); focusGrid(); }
  };

  const ref = row && col ? colLetter(s.c) + (s.r + 2) : '';
  const barValue = bar ?? (row && col ? cellValue(row, col.key) : '');
  /** The formula bar always saves to the cell it was opened on, even if the selection has moved since. */
  const commitBar = async (v = bar) => {
    const t = barTarget.current;
    if (v == null || !t) return;
    const r = byId.get(t.id), c = columns.find((x) => x.key === t.col);
    if (r && c && v !== cellValue(r, c.key)) { const err = await save(r, c, v); if (err) return; }
    setBar(null);
  };
  const select = (x: Sel) => { if (bar != null) void commitBar(); setSel(x); setBar(null); };
  const empty = !view.rows.length
    ? (write ? <>Nothing fetched from SAP yet. <button className="btn sm primary" onClick={fetchSap} disabled={fetching}>Fetch from SAP</button></> : <>The costing team has not fetched the BOM from SAP yet.</>)
    : <>No rows match. <button className="btn sm" onClick={clearAll}>Clear search and filters</button></>;

  return (
    <>
      <div className="page-head">
        <div className="t">
          <h1>BOM Master</h1>
          <p>The BOM items as fetched from SAP, in SAP's own layout. SAP's data is not always clean, so the costing team corrects it here: each corrected cell keeps SAP's value beside it, and fetching from SAP again never overwrites a correction.</p>
        </div>
        <div className="row-x">
          {write ? <button className="btn primary" onClick={fetchSap} disabled={fetching} aria-describedby="bmLast">{busyLabel(fetching, 'Fetch from SAP', 'Fetching from SAP')}</button> : <span className="chip">Read-only for {u.role === 'admin' ? 'Admin' : 'R&D'}</span>}
        </div>
      </div>
      {view.sample ? <div className="note" style={{ marginBottom: 12 }} role="note"><b>Sample data.</b> Amber's SAP rows are not on this machine (or this is a production build), so the sheet shows made-up rows in SAP's exact format.</div> : null}
      {stats.conflicts ? (
        <div className="note warn-note xl-recheck" role="note">
          <span><b className="xl-bang static" aria-hidden="true">!</b> <b>{stats.conflicts} correction{stats.conflicts > 1 ? 's' : ''} to recheck:</b> SAP has changed underneath {stats.conflicts > 1 ? 'them' : 'it'} since {stats.conflicts > 1 ? 'they were' : 'it was'} corrected.</span>
          <button className="btn sm" onClick={reviewNext}>Review next</button>
        </div>
      ) : null}

      <div className="xl-wrap">
        <div className="xl-tools">
          <label className="xl-searchbox"><span aria-hidden="true">⌕</span><span className="sr-only">Search every column</span>
            <input type="search" value={q} placeholder="Search item number, product name, specification…" onChange={(e) => { setQ(e.target.value); requery(); }} /></label>
          <div className="seg" role="group" aria-label="Show">
            {ONLY.map(([k, l]) => {
              const n = k === 'fixed' ? stats.fixedRows : k === 'blank' ? stats.blankRows : k === 'conflict' ? stats.conflictRows : k === 'gone' ? stats.gone : null;
              if ((k === 'conflict' || k === 'gone') && !n && only !== k) return null;
              return <button key={k} className={only === k ? 'on' : ''} aria-pressed={only === k} onClick={() => { setOnly(k); requery(); }}>{l}{n ? <span className="xl-n" aria-label={n + ' rows'}>{n}</span> : null}</button>;
            })}
          </div>
          {stale ? <button className="btn sm" onClick={requery} title="Rows you edited stay on screen until you reapply the filter, as in Excel">Reapply filter</button> : null}
          {filtered || sort ? <button className="btn sm ghost" onClick={clearAll}>Clear search, filters and sort</button> : null}
          <span className="spacer"></span>
          <span id="bmLast" className="small muted">{view.lastFetch ? <>Last fetched from SAP {view.lastFetch}{view.lastFetchBy ? ' by ' + person(view.lastFetchBy).name : ''}{lastRes ? ': ' + fetchSummary(lastRes) : ''}</> : 'Not fetched from SAP yet'}</span>
        </div>

        <div className="xl-fbar">
          <span className="xl-name" title="Active cell">{ref}</span>
          <span className="xl-fx" aria-hidden="true">fx</span>
          <input className="xl-fin" aria-label={col ? (canEdit(col) ? 'Edit ' : '') + col.label + (ref ? ', cell ' + ref : '') : 'Cell value'} value={barValue}
            readOnly={!row || !col || !canEdit(col)} maxLength={200}
            onFocus={() => { barTarget.current = row && col ? { id: row.id, col: col.key } : null; setBar(null); }}
            onChange={(e) => setBar(e.target.value)} onBlur={() => void commitBar()}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commitBar().then(focusGrid); } if (e.key === 'Escape') { setBar(null); barTarget.current = null; focusGrid(); } }} />
          {row && col && canEdit(col) ? <button className="btn sm ghost" onClick={() => setEditSignal((n) => n + 1)} title="Edit in the cell (F2)">Edit cell</button> : null}
        </div>

        <div className="xl-main">
          <ExcelSheet columns={columns} rows={rows} all={view.rows} sel={s} onSel={select} canEdit={canEdit} onReadOnly={onReadOnly} onCommit={save}
            filters={filters} onFilter={(k, v) => { setFilters({ ...filters, [k]: v }); requery(); }} sort={sort} onSort={(x) => { setSort(x); requery(); }}
            widths={widths} onWidth={(k, w) => setWidths({ ...widths, [k]: w })} editSignal={editSignal} empty={empty}
            label={'BOM Master, ' + rows.length + ' of ' + view.rows.length + ' rows. ' + (write ? 'Enter or F2 edits a cell; Item number is SAP\'s key and cannot be edited.' : 'Read-only.')} />
          <CellPane view={view} row={row} col={col} cellRef={ref} canEdit={!!col && canEdit(col)} onSave={save} />
        </div>

        <div className="xl-foot">
          <span className="xl-tab" aria-current="true">BOM Master</span>
          <span className="spacer"></span>
          <span className="xl-status">
            <span>{filtered || frozen ? rows.length + ' of ' + view.rows.length + ' records shown' : view.rows.length + ' rows'}</span>
            <span className="xl-key fixed" aria-hidden="true"></span>{stats.fixedCells} corrected
            <span className="xl-key blank" aria-hidden="true"></span>{stats.blankCells} blank in SAP
            {stats.conflicts ? <><span className="xl-key conflict" aria-hidden="true"></span>{stats.conflicts} to recheck</> : null}
          </span>
        </div>
      </div>
    </>
  );
}

function fetchSummary(r: BomFetchResult): string {
  return [r.added + ' new', r.changed + ' changed in SAP', r.conflicts ? r.conflicts + ' correction' + (r.conflicts > 1 ? 's' : '') + ' to recheck' : '',
    r.caughtUp ? r.caughtUp + ' correction' + (r.caughtUp > 1 ? 's' : '') + ' now in SAP' : '', r.gone ? r.gone + ' no longer in SAP' : '', r.back ? r.back + ' back in SAP' : '',
    r.skippedBlank ? r.skippedBlank + ' SAP row' + (r.skippedBlank > 1 ? 's' : '') + ' without an item number skipped' : '',
    r.duplicates.length ? 'duplicate item number' + (r.duplicates.length > 1 ? 's' : '') + ' in SAP: ' + r.duplicates.slice(0, 5).join(', ') : ''].filter(Boolean).join(', ');
}

/** The selected cell: SAP's value, the correction (who, when), its history, and revert / keep. */
function CellPane({ view, row, col, cellRef, canEdit, onSave }: { view: BomMasterView; row?: BomRow; col?: BomColumn; cellRef: string; canEdit: boolean; onSave(r: BomRow, c: BomColumn, v: string): Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  if (!row || !col) return <aside className="xl-pane"><p className="small muted">Select a cell to see SAP's value and its corrections.</p></aside>;
  const st = cellState(row, col.key), fx = row.fix[col.key];
  const sapV = row.sap[col.key] ?? '';
  const shown = cellValue(row, col.key);
  const hist = view.log.filter((h) => h.id === row.id && h.col === col.key);
  const act = async (v: string) => { setBusy(true); await onSave(row, col, v); setBusy(false); };
  const what = { fix: 'corrected', revert: 'reverted to SAP', keep: 'kept the correction after SAP changed', sap: 'SAP now holds the correction; it was removed' } as const;
  return (
    <aside className="xl-pane" aria-labelledby="xlPaneH">
      <h3 id="xlPaneH" className="xl-pane-t"><span className="num">{cellRef}</span> · {col.label}</h3>
      <div className="small muted">Item number <span className="num">{row.id}</span></div>
      {!row.inSap ? <div className="note warn-note small" style={{ margin: '8px 0' }}>SAP no longer returns this item. It stays here with its corrections.</div> : null}
      {fx ? (
        <dl className="xl-dl">
          <dt>In SAP</dt><dd>{sapV || <i className="muted">blank</i>}</dd>
          <dt>Corrected to</dt><dd><b>{shown || <i className="muted">blank</i>}</b></dd>
          <dt>By</dt><dd><Avatar id={fx.by} size={18} /> {person(fx.by).name}, {fx.t}</dd>
        </dl>
      ) : <dl className="xl-dl"><dt>As in SAP</dt><dd><b>{shown || <i className="muted">blank</i>}</b></dd></dl>}
      {col.id ? <p className="small muted">SAP's key for the row: it is how the next fetch finds this item, so it cannot be corrected here.</p> : null}
      {st === 'blank' && canEdit ? <p className="small">Blank in SAP. Type in the cell to fill it in.</p> : null}
      {st === 'conflict' && fx ? (
        <div className="note warn-note small" style={{ margin: '8px 0' }}>
          <b>SAP has changed since this was corrected.</b> SAP had “{fx.sapAtFix || 'blank'}”, now “{sapV || 'blank'}”.
          {canEdit ? <div className="row-x" style={{ marginTop: 6, flexWrap: 'wrap' }}>
            <button className="btn sm" disabled={busy} onClick={() => void act(fx.value)}>Keep the correction</button>
            <button className="btn sm ghost" disabled={busy} onClick={() => void act(sapV)}>Use SAP's new value</button>
          </div> : null}
        </div>
      ) : null}
      {st === 'fixed' && canEdit ? <button className="btn sm ghost" disabled={busy} onClick={() => void act(sapV)}>Revert to SAP's value</button> : null}
      <h4 className="xl-pane-h">History of this cell</h4>
      {hist.length ? (
        <ul className="xl-hist">{hist.slice(0, 12).map((h, i) => (
          <li key={i}><Avatar id={h.who} size={18} /> <b>{person(h.who).name}</b> {what[h.kind]}
            <div className="small muted">{h.kind === 'sap' ? '“' + h.to + '”' : '“' + (h.from || 'blank') + '” → “' + (h.to || 'blank') + '”'} · {h.t}</div></li>))}</ul>
      ) : <p className="small muted">As fetched from SAP. No corrections yet.</p>}
    </aside>
  );
}
