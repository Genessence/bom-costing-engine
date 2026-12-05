/* BOM Master: the BOM items fetched from SAP, laid out exactly like SAP's Excel export, with search and Excel-style
   filters. SAP's data is not sanitised, so the Costing team (manager and team) corrects cells here over time; every
   correction keeps SAP's value, who and when, and a new fetch from SAP never overwrites it. R&D and Admin read it. */
import { useMemo, useState } from 'react';
import { api, type BomMasterView } from '../../api';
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

export function BomMaster() {
  const [view, setView] = useState<BomMasterView | null>(null);
  const state = useLoad(async () => setView(await api.bomMaster()), []);
  return <Loaded state={state} text="Loading the BOM Master">{() => (view ? <Sheet view={view} setView={setView} /> : null)}</Loaded>;
}

function Sheet({ view, setView }: { view: BomMasterView; setView(v: BomMasterView): void }) {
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
  const [editSignal, setEditSignal] = useState(0);
  const [bar, setBar] = useState<string | null>(null);

  const rows = useMemo(() => queryBom(view.rows, { q, filters, only, sort }), [view.rows, q, filters, only, sort]);
  const stats = useMemo(() => bomStats(view.rows), [view.rows]);
  const s = { r: Math.min(sel.r, Math.max(0, rows.length - 1)), c: sel.c };
  const row = rows[s.r] as BomRow | undefined;
  const col = columns[s.c];
  const canEdit = (c: BomColumn) => write && !c.id;
  const filtered = Object.values(filters).some(Array.isArray) || !!q.trim() || only !== 'all';

  const replaceRow = (r: BomRow) => setView({ ...view, rows: view.rows.map((x) => (x.id === r.id ? r : x)) });
  const save = async (r: BomRow, c: BomColumn, value: string): Promise<string | null> => {
    try {
      const nr = await api.saveBomCell(r.id, c.key, value);
      replaceRow(nr);
      // The history lives on the server; refetch it quietly so the details pane stays exact.
      void api.bomMaster().then((v) => setView(v), () => undefined);
      return null;
    } catch (e) { const m = (e as Error).message; toast(m, true); return m; }
  };
  const fetchSap = async () => {
    setFetching(true);
    try {
      const res = await api.fetchBomFromSap();
      setView(res.view);
      const bits = [res.added + ' new', res.changed + ' changed in SAP', res.conflicts ? res.conflicts + ' correction' + (res.conflicts > 1 ? 's' : '') + ' to recheck' : '', res.gone ? res.gone + ' no longer in SAP' : '', res.back ? res.back + ' back in SAP' : ''].filter(Boolean);
      toast('Fetched ' + res.view.rows.filter((x) => x.inSap).length + ' rows from SAP: ' + bits.join(', ') + '. Your corrections were kept.');
    } catch (e) { toast((e as Error).message, true); }
    setFetching(false);
  };
  const clearAll = () => { setQ(''); setFilters({}); setOnly('all'); setSort(null); };
  const ref = row && col ? colLetter(s.c) + (s.r + 2) : '';
  const barValue = bar ?? (row && col ? cellValue(row, col.key) : '');
  const commitBar = async () => {
    if (bar == null || !row || !col) return;
    if (bar !== cellValue(row, col.key)) { const err = await save(row, col, bar); if (err) return; }
    setBar(null);
  };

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
      {view.sample ? <div className="note" style={{ marginBottom: 12 }} role="note"><b>Sample data.</b> Amber's SAP rows are not on this machine, so the sheet shows made-up rows in SAP's exact format.</div> : null}

      <div className="xl-wrap">
        <div className="xl-tools" role="toolbar" aria-label="BOM Master tools">
          <label className="xl-searchbox"><span aria-hidden="true">⌕</span><span className="sr-only">Search every column</span>
            <input type="search" value={q} placeholder="Search item number, product name, specification…" onChange={(e) => { setQ(e.target.value); setSel({ r: 0, c: s.c }); }} /></label>
          <div className="seg" role="group" aria-label="Show">
            {ONLY.map(([k, l]) => {
              const n = k === 'fixed' ? stats.fixedRows : k === 'blank' ? null : k === 'conflict' ? stats.conflicts : k === 'gone' ? stats.gone : null;
              if ((k === 'conflict' || k === 'gone') && !n && only !== k) return null;
              return <button key={k} className={only === k ? 'on' : ''} aria-pressed={only === k} onClick={() => { setOnly(k); setSel({ r: 0, c: s.c }); }}>{l}{n ? <span className="xl-n">{n}</span> : null}</button>;
            })}
          </div>
          {filtered || sort ? <button className="btn sm ghost" onClick={clearAll}>Clear search, filters and sort</button> : null}
          <span className="spacer"></span>
          <span id="bmLast" className="small muted">{view.lastFetch ? <>Last fetched from SAP {view.lastFetch}{view.lastFetchBy ? ' by ' + person(view.lastFetchBy).name : ''}</> : 'Not fetched from SAP yet'}</span>
        </div>

        <div className="xl-fbar">
          <span className="xl-name" aria-label="Active cell">{ref}</span>
          <span className="xl-fx" aria-hidden="true">fx</span>
          <input className="xl-fin" aria-label={col ? (canEdit(col) ? 'Edit ' : '') + col.label + (ref ? ', ' + ref : '') : 'Cell value'} value={barValue}
            readOnly={!row || !col || !canEdit(col)} maxLength={200}
            onChange={(e) => setBar(e.target.value)} onBlur={() => void commitBar()}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void commitBar(); } if (e.key === 'Escape') setBar(null); }}
            onFocus={() => setBar(null)} />
          {row && col && canEdit(col) ? <button className="btn sm ghost" onClick={() => setEditSignal((n) => n + 1)} title="Edit in the cell (F2)">Edit cell</button> : null}
        </div>

        <div className="xl-main">
          <ExcelSheet columns={columns} rows={rows} all={view.rows} sel={s} onSel={(x) => { setSel(x); setBar(null); }} canEdit={canEdit} onCommit={save}
            filters={filters} onFilter={(k, v) => { setFilters({ ...filters, [k]: v }); setSel({ r: 0, c: s.c }); }} sort={sort} onSort={setSort}
            widths={widths} onWidth={(k, w) => setWidths({ ...widths, [k]: w })} editSignal={editSignal}
            label={'BOM Master, ' + rows.length + ' of ' + view.rows.length + ' rows. ' + (write ? 'Enter or F2 edits a cell; Item number is SAP\'s key and cannot be edited.' : 'Read-only.')} />
          <CellPane view={view} row={row} col={col} canEdit={!!col && canEdit(col)} onSave={save} />
        </div>

        <div className="xl-foot">
          <span className="xl-tab" aria-current="true">BOM Master</span>
          <span className="spacer"></span>
          <span className="xl-status" role="status" aria-live="polite">
            {filtered ? rows.length + ' of ' + view.rows.length + ' records found' : view.rows.length + ' rows'}
            <span className="xl-key fixed" aria-hidden="true"></span>{stats.fixedCells} corrected
            <span className="xl-key blank" aria-hidden="true"></span>{stats.blankCells} blank in SAP
            {stats.conflicts ? <><span className="xl-key conflict" aria-hidden="true"></span>{stats.conflicts} SAP changed since corrected</> : null}
          </span>
        </div>
      </div>
    </>
  );
}

/** The selected cell: SAP's value, the correction (who, when), its history, and revert / keep. */
function CellPane({ view, row, col, canEdit, onSave }: { view: BomMasterView; row?: BomRow; col?: BomColumn; canEdit: boolean; onSave(r: BomRow, c: BomColumn, v: string): Promise<string | null> }) {
  const [busy, setBusy] = useState(false);
  if (!row || !col) return <aside className="xl-pane"><p className="small muted">Select a cell to see SAP's value and its corrections.</p></aside>;
  const st = cellState(row, col.key), fx = row.fix[col.key];
  const sapV = row.sap[col.key] ?? '';
  const hist = view.log.filter((h) => h.id === row.id && h.col === col.key);
  const act = async (v: string) => { setBusy(true); await onSave(row, col, v); setBusy(false); };
  return (
    <aside className="xl-pane" aria-label="Selected cell">
      <div className="small muted">{col.label}</div>
      <div className="xl-pane-id num">{row.id}</div>
      {!row.inSap ? <div className="note warn-note small" style={{ margin: '8px 0' }}>SAP no longer returns this item. It stays here with its corrections.</div> : null}
      <dl className="xl-dl">
        <dt>In SAP</dt><dd>{sapV ? sapV : <i className="muted">blank</i>}</dd>
        <dt>In the portal</dt><dd><b>{cellValue(row, col.key) || <i className="muted">blank</i>}</b>{st === 'fixed' || st === 'conflict' ? <span className="chip mint" style={{ marginLeft: 6 }}>Corrected</span> : null}</dd>
        {fx ? <><dt>Corrected by</dt><dd><Avatar id={fx.by} size={18} /> {person(fx.by).name}, {fx.t}</dd></> : null}
      </dl>
      {col.id ? <p className="small muted">SAP's key for the row: it is how the next fetch finds this item, so it cannot be corrected here.</p> : null}
      {st === 'blank' && canEdit ? <p className="small">Blank in SAP. Type in the cell to fill it in.</p> : null}
      {st === 'conflict' && fx ? (
        <div className="note warn-note small" role="status" style={{ margin: '8px 0' }}>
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
          <li key={i}><Avatar id={h.who} size={18} /> <b>{person(h.who).name}</b> {h.kind === 'revert' ? 'reverted to SAP' : h.kind === 'keep' ? 'kept the correction after SAP changed' : 'corrected'}
            <div className="small muted">“{h.from || 'blank'}” → “{h.to || 'blank'}” · {h.t}</div></li>))}</ul>
      ) : <p className="small muted">As fetched from SAP. No corrections yet.</p>}
    </aside>
  );
}
