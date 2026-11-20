/* PR price spikes (Costing only): latest Purchase Requisition rate vs the average of the earlier PR lines for the
   same part code, ≥ +10% red, ≤ −10% green; where-used across every model and open request, with the impact per set
   and the total at forecast volume. Copper (LME) moves are shown alongside as a commodity move. */
import { useState } from 'react';
import { api } from '../../api';
import { busyLabel } from '../../components/ui';
import { landed, quoteModel } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { SPIKE_PCT, spikes, whereUsed, type Spike } from '../../domain/pr';
import { COMMODITIES, MODELS, volumeOf } from '../../domain/seed';
import { usersOf } from '../../domain/whereUsed';
import { useSession } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';

const pctTxt = (p: number) => (p >= 0 ? '+' : '−') + fmt.n(Math.abs(p) * 100, 1) + '%';

export function PrSpikes({ simulatePc }: { simulatePc?: string }) {
  const { data, ctx, snap, refresh } = useSession();
  const toast = useToast();
  const [sel, setSel] = useUiState<string | null>('spikeSel', () => null);
  const [busy, setBusy] = useState(false);
  const all = spikes(data.prLines);
  const flagged = all.filter((s) => s.dir);
  const cur = all.find((s) => s.pc === sel) ?? flagged[0] ?? null;
  const used = (s: Spike) => whereUsed(s, usersOf(s.pc, data.requests));

  // Copper: today's LME vs the quarter average the quotes use, through each model's copper weight.
  const cu = COMMODITIES.find((c) => c.code === 'CU')!;
  const cuNow = landed('CU', { ...snap, CU: cu.cur }).value, cuBase = landed('CU', snap).value;
  const cuPct = (cuNow - cuBase) / cuBase;
  const cuRows = MODELS.filter((m) => m.brand !== 'Amber CBU').map((m) => { const kg = quoteModel(m, ctx).weights.CU; return { m, kg, impact: kg * (cuNow - cuBase), total: kg * (cuNow - cuBase) * volumeOf(m.id) }; });

  const nTest = data.prLines.filter((l) => l.test).length;
  const clearTest = async () => {
    setBusy(true);
    try { const n = await api.removeTestPrLines(); await refresh('prLines', 'audit'); toast(n + ' test PR line' + (n === 1 ? '' : 's') + ' removed'); }
    catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  const simulate = async () => {
    const pc = simulatePc ?? cur?.pc ?? 'OFM-WEL-120';
    const ls = data.prLines.filter((l) => l.pc === pc).sort((a, b) => a.date.localeCompare(b.date));
    const last = ls[ls.length - 1];
    const avg = ls.length ? ls.reduce((a, b) => a + b.rate, 0) / ls.length : data.lpp[pc]?.lpp ?? 1000;
    if (!window.confirm('Demo: add a test PR line for ' + pc + ' at +18% on its average? It is marked as a test line and counts in spikes and where-used until you remove it.')) return;
    setBusy(true);
    try {
      await api.addPrLine({ test: true, pc, vendor: last?.vendor ?? 'Demo vendor', date: '2026-11-11', qty: last?.qty ?? 1000, rate: Math.round(avg * 1.18), note: 'Simulated spike (demo)' });
      await refresh('prLines', 'audit');
      setSel(pc);
      toast(ls.length ? 'PR line added for ' + pc + ' at +18% on its average. It now shows as a spike.' : 'First PR line added for ' + pc + '. A spike needs at least one earlier PR to compare with.');
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };

  const wu = cur ? used(cur) : [];
  return (
    <div className="panel" style={{ marginBottom: 16 }}>
      <div className="panel-h"><h3>Purchase Requisition price spikes</h3>
        <span className="chip up">{flagged.filter((s) => s.dir === 'up').length} up</span>
        <span className="chip down">{flagged.filter((s) => s.dir === 'down').length} down</span>
        <span className="spacer"></span>
        {nTest ? <button className="btn sm ghost" onClick={clearTest} disabled={busy}>Remove {nTest} test line{nTest === 1 ? '' : 's'}</button> : null}
        <button className="btn sm" onClick={simulate} disabled={busy}>{busyLabel(busy, 'Simulate spike (demo)' + (simulatePc ? ' on ' + simulatePc : ''), 'Adding PR line')}</button>
      </div>
      <div className="panel-b">
        <p className="small muted" style={{ marginTop: 0 }}>Read from PR lines only: the latest PR rate against the average of the earlier PRs for the same part code. {Math.round(SPIKE_PCT * 100)}% or more up is red, {Math.round(SPIKE_PCT * 100)}% or more down is green. Select a part to see where it is used.</p>
        <div style={{ overflowX: 'auto' }}>
          <table className="tbl"><thead><tr><th>Part code</th><th>Latest PR</th><th className="r">Latest rate</th><th className="r">Earlier avg</th><th className="r">Move</th><th className="r">Where used</th><th className="r">At forecast volume</th></tr></thead><tbody>
            {all.map((s) => { const u = used(s); const tot = u.reduce((a, b) => a + b.total, 0); return (
              <tr key={s.pc} className={'click ' + (cur?.pc === s.pc ? 'sel-row' : '')} onClick={() => setSel(s.pc)}
                style={s.dir ? { background: s.dir === 'up' ? 'var(--up-wash)' : 'var(--down-wash)' } : undefined}>
                <td><button className="linkish row-btn" aria-pressed={cur?.pc === s.pc} aria-label={s.pc + ': show where used'} onClick={(e) => { e.stopPropagation(); setSel(s.pc); }}><b>{s.pc}</b></button>{s.latest.test ? <div className="small warn-t">Test PR line (demo)</div> : null}</td>
                <td className="small">{s.latest.date}<div className="muted">{s.latest.vendor}, {fmt.n(s.latest.qty, 0)} nos</div></td>
                <td className="r num">{fmt.inr(s.latest.rate)}</td>
                <td className="r num muted">{fmt.inr(s.prevAvg)}</td>
                <td className={'r num ' + (s.dir === 'up' ? 'diff-up' : s.dir === 'down' ? 'diff-dn' : '')}><b>{s.dir === 'up' ? '▲ ' : s.dir === 'down' ? '▼ ' : ''}{pctTxt(s.pct)}</b></td>
                <td className="r num">{u.length}</td>
                <td className={'r num ' + (tot > 0 ? 'diff-up' : tot < 0 ? 'diff-dn' : '')}>{s.dir ? (tot >= 0 ? '+' : '−') + fmt.k(Math.abs(tot)) : <span className="muted small">within ±{Math.round(SPIKE_PCT * 100)}%</span>}</td>
              </tr>); })}
            <tr className={'click ' + (sel === 'CU' ? 'sel-row' : '')} onClick={() => setSel('CU')}
              style={Math.abs(cuPct) >= SPIKE_PCT ? { background: cuPct > 0 ? 'var(--up-wash)' : 'var(--down-wash)' } : undefined}>
              <td><button className="linkish row-btn" aria-pressed={sel === 'CU'} aria-label="Copper (LME): show where used" onClick={(e) => { e.stopPropagation(); setSel('CU'); }}><b>Copper (LME)</b></button><div className="small muted">Commodity, not a PR</div></td><td className="small">LME today<div className="muted">vs the quote basis</div></td>
              <td className="r num">{fmt.inr(cuNow, 0)}/kg</td><td className="r num muted">{fmt.inr(cuBase, 0)}/kg</td>
              <td className={'r num ' + (cuPct > 0 ? 'diff-up' : cuPct < 0 ? 'diff-dn' : '')}><b>{pctTxt(cuPct)}</b></td><td className="r num">{cuRows.length}</td>
              <td className={'r num ' + (cuPct > 0 ? 'diff-up' : 'diff-dn')}>{(cuPct >= 0 ? '+' : '−') + fmt.k(Math.abs(cuRows.reduce((a, b) => a + b.total, 0)))}</td>
            </tr>
          </tbody></table>
        </div>
        {sel === 'CU' ? (
          <WhereTable title="Where copper is used" rows={cuRows.map((r) => ({ key: r.m.id, what: r.m.code, sub: r.m.name, qty: fmt.n(r.kg, 2) + ' kg', impact: r.impact, volume: volumeOf(r.m.id), total: r.total }))} />
        ) : cur ? (
          <WhereTable title={'Where ' + cur.pc + ' is used'} rows={wu.map((w) => ({ key: w.ref, what: w.code, sub: (w.source === 'request' ? 'Open request ' : 'Model BOM ') + w.name, qty: w.qty + ' nos', impact: w.impact, volume: w.volume, total: w.total }))} />
        ) : <p className="small muted">No PR spikes right now. Use “Simulate spike” to add a PR line and see the where-used impact.</p>}
      </div>
    </div>
  );
}

function WhereTable({ title, rows }: { title: string; rows: { key: string; what: string; sub: string; qty: string; impact: number; volume: number; total: number }[] }) {
  const tot = rows.reduce((a, b) => a + b.total, 0);
  return (
    <div style={{ marginTop: 12, overflowX: 'auto' }} aria-live="polite">
      <h4 style={{ margin: '0 0 6px' }}>{title}</h4>
      {rows.length ? (
        <table className="tbl"><thead><tr><th>Model / BOM</th><th className="r">Qty per set</th><th className="r">Impact per set</th><th className="r">Forecast volume</th><th className="r">Total</th></tr></thead><tbody>
          {rows.map((r) => <tr key={r.key}><td><b>{r.what}</b><div className="small muted">{r.sub}</div></td><td className="r num">{r.qty}</td>
            <td className={'r num ' + (r.impact > 0 ? 'diff-up' : r.impact < 0 ? 'diff-dn' : '')}>{(r.impact >= 0 ? '+' : '−') + fmt.inr(Math.abs(r.impact))}</td>
            <td className="r num">{fmt.n(r.volume, 0)} sets</td><td className={'r num ' + (r.total > 0 ? 'diff-up' : r.total < 0 ? 'diff-dn' : '')}>{(r.total >= 0 ? '+' : '−') + fmt.k(Math.abs(r.total))}</td></tr>)}
          <tr><td colSpan={4}><b>Total at forecast volume</b></td><td className={'r num ' + (tot > 0 ? 'diff-up' : 'diff-dn')}><b>{(tot >= 0 ? '+' : '−') + fmt.k(Math.abs(tot))}</b></td></tr>
        </tbody></table>
      ) : <p className="small muted">Not used in any model BOM or open request.</p>}
    </div>
  );
}
