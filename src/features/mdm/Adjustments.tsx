/* Price adjustments on critical components (Costing only): increase or decrease, ₹ per unit or %, effective
   from–to, a reason; history kept (cancel, never edit). Each adjustment has an impact view: models using it, the
   change per set and the total at forecast volume. The last buying price stays the base. */
import { Fragment, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, type AdjustmentImpact } from '../../api';
import { BrandDot, busyLabel, person } from '../../components/ui';
import { activeAdjustments, adjText, covers, nextQuarter, periodMonths } from '../../domain/adjust';
import { fmt } from '../../domain/format';
import { PART_SLOT_NAME, TODAY } from '../../domain/seed';
import type { PriceAdjustment } from '../../domain/types';
import { useSession } from '../../state/session';
import { useToast } from '../../state/toasts';

const next = nextQuarter(TODAY); // "Q1 2027"
const [nextFrom, nextTo] = periodMonths(next)!;
const signed = (v: number) => (v < 0 ? '−' : '+') + fmt.inr(Math.abs(v));

export function Adjustments() {
  const { data, refresh, pricePeriod } = useSession();
  const toast = useToast();
  const crit = (data.mdm?.critical ?? []).filter((c) => c.active);
  const st = data.adj;
  const [f, setF] = useState({ component: crit.find((c) => c.slots.includes('cp'))?.id ?? crit[0]?.id ?? '', pc: '', dir: 'up' as 'up' | 'down', unit: 'pct' as 'inr' | 'pct', amount: '', from: nextFrom, to: nextTo, reason: '' });
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [ask, setAsk] = useState<string | null>(null);
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }));
  const comp = (id: string) => (data.mdm?.critical ?? []).find((c) => c.id === id);
  const impact = (id: string): AdjustmentImpact | undefined => st?.impacts.find((i) => i.id === id);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const a = await api.saveAdjustment({ component: f.component, pc: f.pc.trim() || undefined, dir: f.dir, unit: f.unit, amount: Number(f.amount), from: f.from, to: f.to, reason: f.reason });
      await refresh('adj', 'audit');
      toast('Saved ' + (comp(a.component)?.label ?? '') + ' ' + adjText(a) + '. Its impact is open below.');
      setOpen(a.id);
      set({ amount: '', reason: '', pc: '' });
    } catch (err) { toast((err as Error).message, true); }
    setBusy(false);
  };
  const cancel = async (a: PriceAdjustment) => {
    try { await api.cancelAdjustment(a.id); await refresh('adj', 'audit'); setAsk(null); toast('Withdrawn. Quotes saved from now on leave it out; it stays in the history.'); }
    catch (err) { toast((err as Error).message, true); }
  };
  if (!st) return <div className="empty">Loading adjustments…</div>;
  const inForce = new Set(activeAdjustments(st.list, pricePeriod).map((a) => a.id));
  return (
    <div className="grid" style={{ gap: 16 }}>
      <form className="panel" onSubmit={(e) => void save(e)} aria-labelledby="adj-h">
        <div className="panel-h"><h3 id="adj-h">New price adjustment</h3><span className="chip warn">Costing only</span></div>
        <div className="panel-b">
          <div className="adj-form">
            <div className="field"><label htmlFor="adj-c">Critical component</label>
              <select id="adj-c" className="sel" value={f.component} onChange={(e) => set({ component: e.target.value })}>
                {crit.map((c) => <option key={c.id} value={c.id}>{c.label} ({c.slots.map((s) => PART_SLOT_NAME[s]).join(', ') || c.pc})</option>)}
              </select></div>
            <div className="field"><label htmlFor="adj-pc">Part code <span className="muted small">(optional; blank = whole category)</span></label>
              <input id="adj-pc" className="inp" value={f.pc} maxLength={40} placeholder="e.g. CMP-GMCC-108B" onChange={(e) => set({ pc: e.target.value })} /></div>
            <fieldset className="field adj-seg"><legend className="lbl">Direction</legend><div className="seg">
              {(['up', 'down'] as const).map((d) => <button key={d} type="button" aria-pressed={f.dir === d} className={f.dir === d ? 'on' : ''} onClick={() => set({ dir: d })}>{d === 'up' ? 'Increase' : 'Decrease'}</button>)}</div></fieldset>
            <fieldset className="field adj-seg"><legend className="lbl">Unit</legend><div className="seg">
              {(['pct', 'inr'] as const).map((d) => <button key={d} type="button" aria-pressed={f.unit === d} className={f.unit === d ? 'on' : ''} onClick={() => set({ unit: d })}>{d === 'pct' ? '%' : '₹ per unit'}</button>)}</div></fieldset>
            <div className="field"><label htmlFor="adj-a">Amount {f.unit === 'pct' ? '(%)' : '(₹ per unit)'}</label>
              <input id="adj-a" className="inp" inputMode="decimal" value={f.amount} onChange={(e) => set({ amount: e.target.value })} placeholder={f.unit === 'pct' ? '4' : '150'} /></div>
            <div className="field"><label htmlFor="adj-f">Effective from</label><input id="adj-f" type="month" className="inp" value={f.from} onChange={(e) => set({ from: e.target.value })} /></div>
            <div className="field"><label htmlFor="adj-t">Effective to</label><input id="adj-t" type="month" className="inp" value={f.to} min={f.from} onChange={(e) => set({ to: e.target.value })} /></div>
            <div className="field adj-reason"><label htmlFor="adj-r">Reason</label>
              <input id="adj-r" className="inp" value={f.reason} maxLength={300} placeholder="e.g. GMCC price increase notified for Jan–Mar" onChange={(e) => set({ reason: e.target.value })} /></div>
          </div>
          <div className="row-x" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            <span className="small muted">The window must cover whole quarters: it applies to quotes priced for a quarter it fully covers (quotes are priced for {next} by default). The LBP stays the base.</span><span className="spacer"></span>
            <button className="btn primary" disabled={busy || !f.component || !f.amount || !f.reason.trim()}>{busyLabel(busy, 'Save adjustment', 'Saving')}</button>
          </div>
        </div>
      </form>

      <div className="panel"><div className="panel-h"><h3>Adjustments and history</h3><span className="chip">{st.list.length}</span><span className="spacer"></span><span className="small muted">Workbench is pricing for {pricePeriod}</span></div>
        <div className="panel-b" style={{ overflowX: 'auto' }}>
          {st.list.length ? <table className="tbl"><thead><tr><th>Component</th><th>Change</th><th>Reason</th><th>Entered</th><th className="r">Models</th><th className="r">Per set (material)</th><th className="r">At forecast volume</th><th><span className="sr-only">Actions</span></th></tr></thead><tbody>
            {st.list.map((a) => { const im = impact(a.id), c = comp(a.component), on = open === a.id; return (
              <Fragment key={a.id}>
                <tr className={a.cancelled ? 'inactive-row' : ''}>
                  <td><b>{c?.label ?? a.component}</b>{a.pc ? <div className="small muted">{a.pc}</div> : null}</td>
                  <td><span className={'chip ' + (a.dir === 'up' ? 'up' : 'mint')}>{adjText(a)}</span>
                    {a.cancelled ? <div className="small muted">Cancelled by {person(a.cancelled.by).name}, {a.cancelled.t}</div> : inForce.has(a.id) ? <div className="small cu-t">Applies to {pricePeriod}</div> : covers(a, pricePeriod) ? <div className="small muted">Replaced by a newer adjustment for {pricePeriod}</div> : null}</td>
                  <td className="small">{a.reason}</td>
                  <td className="small">{person(a.by).name}<div className="muted">{a.t}</div></td>
                  <td className="r num">{im ? im.models : '—'}</td>
                  <td className="r num">{im && im.models ? signed(im.perSet) : '—'}{im && im.models > 1 ? <div className="small muted">average</div> : null}</td>
                  <td className="r num">{im ? signed(im.total) : '—'}</td>
                  <td className="r"><span className="row-x" style={{ justifyContent: 'flex-end', gap: 6 }}>
                    {im ? <button className="btn sm ghost" aria-expanded={on} aria-controls={'imp-' + a.id} onClick={() => setOpen(on ? null : a.id)}>Impact<span className="sr-only"> of {c?.label} {adjText(a)}</span></button> : null}
                    {!a.cancelled && ask !== a.id ? <button className="btn sm ghost danger-t" onClick={() => setAsk(a.id)}>Withdraw<span className="sr-only"> {c?.label} {adjText(a)}</span></button> : null}
                    {ask === a.id ? <span className="row-x" role="group" aria-label={'Withdraw ' + (c?.label ?? '') + ' ' + adjText(a) + '?'} style={{ gap: 6 }}><span className="small">Withdraw it?</span>
                      <button className="btn sm danger" autoFocus onClick={() => void cancel(a)}>Withdraw</button><button className="btn sm" onClick={() => setAsk(null)}>Keep</button></span> : null}
                  </span></td>
                </tr>
                {on && im ? <tr id={'imp-' + a.id}><td colSpan={8} style={{ background: 'var(--paper-2)' }}>
                  {im.rows.length ? <table className="tbl"><caption className="sr-only">Impact of {c?.label} {adjText(a)}</caption><thead><tr><th>Model</th><th className="r">Base (LBP)</th><th className="r">Change per set</th><th className="r">Forecast volume</th><th className="r">Total</th></tr></thead><tbody>
                    {im.rows.map((r) => <tr key={r.model}><td><BrandDot b={r.brand} /> <Link to={'/library/' + r.model}>{r.code}</Link></td><td className="r num">{fmt.inr(r.base)}</td><td className="r num">{signed(r.perSet)}</td><td className="r num">{fmt.n(r.volume)}</td><td className="r num">{signed(r.total)}</td></tr>)}
                  </tbody><tfoot><tr><td colSpan={4}>{im.models} model{im.models === 1 ? '' : 's'} use it</td><td className="r num">{signed(im.total)}</td></tr></tfoot></table>
                    : <div className="empty">No brand model uses this component or part code.</div>}
                </td></tr> : null}
              </Fragment>); })}
          </tbody></table> : <div className="empty">No price adjustments yet. Add one above, for example the compressor +4% for Jan–Mar.</div>}
        </div></div>
    </div>
  );
}
