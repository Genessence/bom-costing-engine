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
  const toast = useToast();
  const [edit, setEdit] = useState<CsKey | null>(null);
  const [val, setVal] = useState('');
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useUiState('csOpen', () => true);
  const [onlyIssues, setOnlyIssues] = useUiState('csIssues', () => false);
  const rows = costingSpecRows(x.spec);
  const flags = rows.filter((r) => r.mismatch || r.placeholder);
  const edited = rows.filter((r) => r.overridden).length;
  const locked = x.status === 'SENT';
  const shown = onlyIssues && flags.length ? flags : rows;

  const focusEdit = (k: CsKey) => setTimeout(() => document.getElementById('cs-ov-' + k)?.focus(), 0);
  const save = async (k: CsKey, v: string) => {
    setBusy(true);
    try {
      await api.saveInternal(x.id, { [k]: v });
      await refresh('requests', 'audit');
      toast(v ? 'Override saved and logged' : 'Back to the generated value');
      setEdit(null);
      focusEdit(k);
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
                      <form className="cs2-edit" onSubmit={(e) => { e.preventDefault(); void save(r.k, val.trim()); }}>
                        <label className="sr-only" htmlFor={'cs-' + r.k}>{r.label}</label>
                        <input id={'cs-' + r.k} className="inp sm" value={val} maxLength={200} autoFocus onChange={(e) => setVal(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') cancel(r.k); }} />
                        <button className="btn sm primary" disabled={busy}>{busyLabel(busy, 'Save', 'Saving')}</button>
                        <button type="button" className="btn sm ghost" onClick={() => cancel(r.k)}>Cancel</button>
                      </form>
                    ) : (
                      <span className="cs2-val">{r.value}{r.overridden ? <span className="cs2-tag" title={'Generated: ' + r.auto}>Edited</span> : null}</span>
                    )}
                    {r.overridden && edit !== r.k ? <span className="cs2-sub">Generated: {r.auto}</span> : null}
                    {issue ? <span className="cs2-issue" role="note">{issue}</span> : null}
                  </div>
                  <span className="cs2-drive num">{d != null ? fmt.inr(d) : ''}</span>
                  <span className="cs2-act">
                    {!locked && edit !== r.k ? <button id={'cs-ov-' + r.k} className="icon-btn" onClick={() => { setEdit(r.k); setVal(r.value); }} aria-label={'Override ' + r.label} title="Override">✎</button> : null}
                    {!locked && r.overridden && edit !== r.k ? <button className="icon-btn" onClick={() => void save(r.k, '')} disabled={busy} aria-label={'Use the generated ' + r.label} title="Use generated">↺</button> : null}
                    <Link className="icon-btn" to={'/spec/' + x.id + '?cell=' + encodeURIComponent(r.source[0])} aria-label={'Jump to ' + specLabel(r.source[0])} title={'Built from ' + r.source.map(specLabel).join(', ')}>↗</Link>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="cs2-foot small muted">Generated from the spec rows (Amber rows 106–119). Amounts are the cost each line drives in this quote. Overrides are logged.</p>
        </div>
      ) : null}
    </section>
  );
}
