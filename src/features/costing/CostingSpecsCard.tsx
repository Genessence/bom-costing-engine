/* Costing Specifications card at the top of the workbench (Costing only): the shorthand for rows 106–119 as chips,
   overrides with an "Overridden" chip (audit-logged by the API), the wall-thickness / TBD flags, a jump to the
   source rows, and the cost each line drives. Never on the customer sheet, email or export. */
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
import { useSession } from '../../state/session';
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
  const toast = useToast();
  const [edit, setEdit] = useState<CsKey | null>(null);
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const rows = costingSpecRows(x.spec);
  const flags = rows.filter((r) => r.mismatch || r.placeholder);
  const locked = x.status === 'SENT';

  const save = async (k: CsKey, v: string) => {
    setBusy(true);
    try {
      await api.saveInternal(x.id, { [k]: v });
      await refresh('requests', 'audit');
      toast(v ? 'Override saved and logged' : 'Back to the generated shorthand');
      setEdit(null);
      setTimeout(() => document.getElementById('cs-ov-' + k)?.focus(), 0);
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  const drives = (r: CsRow) => { const f = DRIVES[r.k]; if (!f) return null; const ls = c.lines.filter(f); return ls.length ? ls.reduce((a, b) => a + b.cost, 0) : null; };

  return (
    <section className="panel cs-card" aria-labelledby="csTitle" style={{ marginBottom: 16 }}>
      <div className="panel-h"><h3 id="csTitle">Costing Specifications</h3><span className="chip warn">Costing only</span>
        {flags.length ? <span className="chip up">{flags.length} to check</span> : <span className="chip down">All consistent</span>}
        <span className="spacer"></span><span className="small muted">Rows 106–119, generated from the spec. Never on the customer sheet, email or export.</span></div>
      <div className="panel-b">
        <div className="cs-grid" role="list">
          {rows.map((r) => {
            const d = drives(r);
            return (
              <div key={r.k} role="listitem" className={'cs-item ' + (r.mismatch ? 'bad' : r.placeholder ? 'tbd' : '')}>
                <div className="row-x small" style={{ gap: 6 }}>
                  <b>{r.label}</b>
                  {r.overridden ? <span className="chip warn" title={'Generated: ' + r.auto}>Overridden</span> : <span className="chip">Auto</span>}
                  {r.placeholder ? <span className="chip up">TBD</span> : null}
                  <span className="spacer"></span>
                  {d != null ? <span className="num small muted">Drives {fmt.inr(d)}</span> : null}
                </div>
                {edit === r.k ? (
                  <form className="row-x" style={{ gap: 4, marginTop: 4 }} onSubmit={(e) => { e.preventDefault(); void save(r.k, val.trim()); }}>
                    <label className="sr-only" htmlFor={'cs-' + r.k}>{r.label}</label>
                    <input id={'cs-' + r.k} className="inp sm" style={{ flex: 1 }} value={val} maxLength={200} autoFocus onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setEdit(null); setTimeout(() => document.getElementById('cs-ov-' + r.k)?.focus(), 0); } }} />
                    <button className="btn sm primary" disabled={busy}>{busyLabel(busy, 'Save', 'Saving')}</button>
                    <button type="button" className="btn sm ghost" onClick={() => { setEdit(null); setTimeout(() => document.getElementById('cs-ov-' + r.k)?.focus(), 0); }}>Cancel</button>
                  </form>
                ) : <div className="cs-val">{r.value}</div>}
                {r.mismatch ? <div className="small diff-up" role="note">⚠ {r.mismatch}</div> : null}
                {r.overridden ? <div className="small muted">Generated: {r.auto}</div> : null}
                <div className="row-x small" style={{ gap: 8, marginTop: 2 }}>
                  <Link to={'/spec/' + x.id + '?cell=' + encodeURIComponent(r.source[0])} title={'Built from ' + r.source.map(specLabel).join(', ')}>Jump to {specLabel(r.source[0]).split(': ').pop()}</Link>
                  {!locked && edit !== r.k ? <button id={'cs-ov-' + r.k} className="linkish" onClick={() => { setEdit(r.k); setVal(r.value); }}>Override</button> : null}
                  {!locked && r.overridden && edit !== r.k ? <button className="linkish" onClick={() => void save(r.k, '')} disabled={busy}>Use generated</button> : null}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
