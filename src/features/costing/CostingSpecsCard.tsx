/* Costing Specifications card at the top of the workbench (Costing only): the shorthand for rows 106–119, generated
   from the spec only, the wall-thickness / TBD flags, a read-only jump to the source rows, the cost each line drives,
   and "Request change from R&D" (Costing can't edit a spec). Never on the customer sheet, email or export. */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { busyLabel } from '../../components/ui';
import { costingSpecRows, type CsKey, type CsRow } from '../../domain/costingSpecs';
import type { quote } from '../../domain/engine';
import { specLabel } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { IDU_LINES, ODU_LINES } from '../../domain/seed';
import type { CostLine, PartSlot, Request } from '../../domain/types';
import { useSession, useUser } from '../../state/session';
import { canCost } from '../../domain/permissions';
import { useUiState } from '../../state/uiMemory';
import { useToast } from '../../state/toasts';

type Q = ReturnType<typeof quote>;
const SLOT_PREFIX = new Map<string, PartSlot>([...IDU_LINES, ...ODU_LINES].flatMap((l) => (l.type === 'bo' && l.slot ? [[l.pc, l.slot] as [string, PartSlot]] : [])));
const slotOf = (l: CostLine) => { for (const [pre, s] of SLOT_PREFIX) if (l.pc.startsWith(pre + '-')) return s; return undefined; };
const DRIVES: Partial<Record<CsKey, (l: CostLine) => boolean>> = {
  iIdu: (l) => l.unit === 'IDU', iOdu: (l) => l.unit === 'ODU',
  iEva: (l) => l.from === 'evap', iCond: (l) => l.from === 'cond', iComp: (l) => l.type === 'cp', iRf: (l) => l.from === 'charge',
  iIfm: (l) => slotOf(l) === 'ifm', iOfm: (l) => slotOf(l) === 'ofm', iCtl: (l) => slotOf(l) === 'ctlIdu' || slotOf(l) === 'ctlOdu',
  iSvc: (l) => slotOf(l) === 'svc', iEev: (l) => slotOf(l) === 'eev',
};

export function CostingSpecsCard({ x, c }: { x: Request; c: Q }) {
  const { refresh } = useSession();
  const user = useUser();
  const mayAsk = canCost(user, x);
  const toast = useToast();
  const [edit, setEdit] = useState<CsKey | null>(null);
  const [val, setVal] = useState('');
  const asked = new Set(x.remarks.filter((m) => m.change).map((m) => m.key));
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useUiState('csOpen', () => true);
  const [onlyIssues, setOnlyIssues] = useUiState('csIssues', () => false);
  const rows = costingSpecRows(x.spec);
  const flags = rows.filter((r) => r.mismatch || r.placeholder);
  const edited = rows.filter((r) => r.overridden).length;
  const shown = onlyIssues && flags.length ? flags : rows;

  const focusEdit = (k: CsKey) => setTimeout(() => document.getElementById('cs-rq-' + k)?.focus(), 0);
  const ask = async (r: CsRow, text: string) => {
    setBusy(true);
    try {
      await api.requestSpecChange(x.id, { key: r.source[0], text: r.label + ': ' + text });
      await refresh('requests', 'audit');
      toast('Change requested. The engineer and the R&D head have been notified; it is pinned to ' + specLabel(r.source[0]) + '.');
      setEdit(null);
      focusEdit(r.k);
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  const drives = (r: CsRow) => { const f = DRIVES[r.k]; if (!f) return null; const ls = c.lines.filter(f); return ls.length ? ls.reduce((a, b) => a + b.cost, 0) : null; };
  const cancel = (k: CsKey) => { setEdit(null); focusEdit(k); };

  return (
    <section className="panel cs2" aria-labelledby="csTitle" style={{ marginBottom: 16 }}>
      <header className="cs2-h">
        <button className="cs2-toggle" aria-expanded={open} aria-controls="csBody" onClick={() => setOpen(!open)}>
          <span className="cs2-caret" aria-hidden="true">{open ? '▾' : '▸'}</span>
          <h3 id="csTitle">Costing Specifications</h3>
        </button>
        <span className="cs2-lock" title="Never on the customer sheet, email or export"><span aria-hidden="true">🔒</span> Costing only</span>
        <span className="spacer"></span>
        <span className="cs2-sum small">
          {flags.length ? <span className="cs2-dot bad" aria-hidden="true"></span> : <span className="cs2-dot ok" aria-hidden="true"></span>}
          {flags.length ? flags.length + ' to check' : 'All consistent'}{edited ? ' · ' + edited + ' edited' : ''}
        </span>
        {open && flags.length ? (
          <label className="cs2-switch small"><input type="checkbox" checked={onlyIssues} onChange={(e) => setOnlyIssues(e.target.checked)} /> Only issues</label>
        ) : null}
      </header>
      {open ? (
        <div id="csBody" className="cs2-body">
          <ul className="cs2-list">
            {shown.map((r) => {
              const d = drives(r);
              const issue = r.mismatch ?? (r.placeholder ? 'Has a TBD placeholder' : null);
              return (
                <li key={r.k} className={'cs2-row' + (r.mismatch ? ' bad' : r.placeholder ? ' tbd' : '')}>
                  <span className="cs2-label">{r.label}</span>
                  <div className="cs2-main">
                    {edit === r.k ? (
                      <form className="cs2-edit" onSubmit={(e) => { e.preventDefault(); if (val.trim()) void ask(r, val.trim()); }}>
                        <span className="cs2-val">{r.value}</span>
                        <label className="sr-only" htmlFor={'cs-' + r.k}>What should R&amp;D change in {specLabel(r.source[0])}?</label>
                        <input id={'cs-' + r.k} className="inp sm" value={val} maxLength={300} autoFocus placeholder={'What should R&D change in ' + specLabel(r.source[0]) + '? (no prices)'} onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') cancel(r.k); }} />
                        <button className="btn sm primary" disabled={busy || !val.trim()}>{busyLabel(busy, 'Send to R&D', 'Sending')}</button>
                        <button type="button" className="btn sm ghost" onClick={() => cancel(r.k)}>Cancel</button>
                      </form>
                    ) : (
                      <span className="cs2-val">{r.value}{r.overridden ? <span className="cs2-tag" title={'Generated from the spec: ' + r.auto}>From the sheet</span> : null}{asked.has(r.source[0]) ? <span className="cs2-tag">Change requested</span> : null}</span>
                    )}
                    {r.overridden && edit !== r.k ? <span className="cs2-sub">Spec rows give: {r.auto}</span> : null}
                    {issue ? <span className="cs2-issue" role="note">{issue}</span> : null}
                  </div>
                  <span className="cs2-drive num">{d != null ? fmt.inr(d) : ''}</span>
                  <span className="cs2-act">
                    {edit !== r.k && mayAsk ? <button id={'cs-rq-' + r.k} className="btn sm ghost cs2-rq" onClick={() => { setEdit(r.k); setVal(''); }}>Request change<span className="sr-only"> from R&amp;D: {r.label}</span></button> : null}
                    <Link className="icon-btn" to={'/spec/' + x.id + '?cell=' + encodeURIComponent(r.source[0])} aria-label={'Open ' + specLabel(r.source[0]) + ' in the spec (read-only)'} title={'Built from ' + r.source.map(specLabel).join(', ') + ' (read-only)'}>↗</Link>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="cs2-foot small muted">Generated from the spec rows (Amber rows 106–119); Costing can't edit them or the spec. To change a line, use Request change: it is pinned to the cell and R&D is notified. Amounts are the cost each line drives in this quote.</p>
        </div>
      ) : null}
    </section>
  );
}
