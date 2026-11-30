import { useEffect } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BrandDot, person, Swatch } from '../../components/ui';
import { splitChange } from '../../domain/engine';
import { fmt, fmtIdx } from '../../domain/format';
import { COLORS, SIM_KEYS } from '../../domain/seed';
import { FEATURES, featureKey } from '../../domain/seed';
import type { Version as V } from '../../domain/types';

/** What changed in scope between two versions: features switched, new parts and manual change points added or dropped. */
function scopeDiff(a: V, b: V): { label: string; up: boolean }[] {
  const out: { label: string; up: boolean }[] = [];
  const on = (v: V, k: (typeof FEATURES)[number]['k']) => /^yes/i.test(v.input.spec[featureKey(k)] || '');
  FEATURES.forEach((f) => { if (on(a, f.k) !== on(b, f.k)) out.push({ label: (on(b, f.k) ? 'Added feature: ' : 'Removed feature: ') + f.label, up: on(b, f.k) }); });
  const pk = (p: V['input']['parts'][number]) => p.pc || p.desc;
  b.input.parts.filter((p) => !a.input.parts.some((q) => pk(q) === pk(p))).forEach((p) => out.push({ label: 'Added part: ' + (p.desc || p.pc), up: true }));
  a.input.parts.filter((p) => !b.input.parts.some((q) => pk(q) === pk(p))).forEach((p) => out.push({ label: 'Removed part: ' + (p.desc || p.pc), up: false }));
  b.input.changes.filter((c) => !a.input.changes.some((q) => q.label === c.label)).forEach((c) => out.push({ label: 'Added change point: ' + c.label, up: (c.cost ?? 0) >= 0 }));
  a.input.changes.filter((c) => !b.input.changes.some((q) => q.label === c.label)).forEach((c) => out.push({ label: 'Removed change point: ' + c.label, up: (c.cost ?? 0) < 0 }));
  if (a.input.spec.baseModel !== b.input.spec.baseModel) out.push({ label: 'Base model changed', up: true });
  return out;
}
import type { CommodityCode, Version } from '../../domain/types';
import { useSession } from '../../state/session';
import { useUiState } from '../../state/uiMemory';
import { findModel } from '../../domain/modelRegistry';

interface HistState { sel: string[]; q: string }
const model = findModel;
const tone = (k: CommodityCode) => (k === 'FX' ? '#465650' : COLORS[k]);

export function History() {
  const { verId } = useParams();
  const { data } = useSession();
  const nav = useNavigate();
  const [H, setH] = useUiState<HistState>('hist', () => ({ sel: [], q: '' }));
  const selIds = verId && !H.sel.includes(verId) ? [verId] : H.sel;
  useEffect(() => { if (verId && !H.sel.includes(verId)) setH({ ...H, sel: [verId] }); }, [verId]); // eslint-disable-line react-hooks/exhaustive-deps

  const q = H.q.toLowerCase();
  const list = data.versions.slice().sort((a, b) => b.on.localeCompare(a.on)).filter((v) => {
    const m = model(v.model);
    return !q || (m.name + ' ' + m.code + ' ' + v.quarter + ' ' + v.req + ' ' + v.on).toLowerCase().includes(q);
  });
  const sel = selIds.map((id) => data.versions.find((v) => v.id === id)).filter((v): v is Version => !!v);

  const pick = (id: string) => {
    let s = selIds.slice();
    if (s.includes(id)) s = s.filter((x) => x !== id);
    else { s.push(id); if (s.length > 2) s.shift(); }
    setH({ ...H, sel: s });
    if (verId) nav('/history', { replace: true });
  };

  let detail: JSX.Element;
  if (sel.length === 2) {
    const [a, b] = sel.slice().sort((x, y) => x.on.localeCompare(y.on));
    const same = a.model === b.model;
    const split = same ? splitChange(a, b) : null;
    const scope = same ? scopeDiff(a, b) : [];
    detail = (
      <div className="panel"><div className="panel-h"><h3>Compare v{a.v} ({a.quarter}) with v{b.v} ({b.quarter})</h3></div><div className="panel-b">
        {!same ? <div className="note">These versions are for different models. Totals and rates are compared; the change is not split into causes.</div> : null}
        <div className="grid g3" style={{ margin: '6px 0 14px' }}>
          <div><div className="small sub">{a.quarter}</div><div className="kpi" style={{ padding: 0 }}><div className="v num">{fmt.inr(a.total)}</div></div></div>
          <div><div className="small sub">{b.quarter}</div><div className="kpi" style={{ padding: 0 }}><div className="v num">{fmt.inr(b.total)}</div></div></div>
          <div><div className="small sub">Change</div><div className="kpi" style={{ padding: 0 }}><div className={'v num ' + (b.total > a.total ? 'diff-up' : 'diff-dn')}>{b.total > a.total ? '+' : '−'}{fmt.inr(Math.abs(b.total - a.total))}</div></div></div>
        </div>
        {split ? (
          <div className="formula">
            <div className="row-x"><span>Commodity rates moved</span><span className="spacer"></span><b className={'num ' + (split.rate > 0 ? 'diff-up' : 'diff-dn')}>{split.rate >= 0 ? '+' : '−'}{fmt.inr(Math.abs(split.rate))}</b></div>
            <div className="row-x"><span>Scope changed (features, parts, change points)</span><span className="spacer"></span><b className={'num ' + (split.scope > 0 ? 'diff-up' : split.scope < 0 ? 'diff-dn' : '')}>{split.scope >= 0 ? '+' : '−'}{fmt.inr(Math.abs(split.scope))}</b></div>
          </div>
        ) : null}
        <div style={{ overflowX: 'auto' }}><table className="tbl" style={{ marginTop: 12 }}><thead><tr><th>Rate</th><th className="r">v{a.v}</th><th className="r">v{b.v}</th><th className="r">Change</th></tr></thead><tbody>
          {SIM_KEYS.map(([k, l]) => { const d = (b.snap[k] - a.snap[k]) / a.snap[k]; return (
            <tr key={k}><td><Swatch color={tone(k)}>{l}</Swatch></td><td className="r num">{fmtIdx(a.snap[k])}</td><td className="r num">{fmtIdx(b.snap[k])}</td>
              <td className={'r num ' + (d > 0.0005 ? 'diff-up' : d < -0.0005 ? 'diff-dn' : '')}>{fmt.pct(d)}</td></tr>); })}
        </tbody></table></div>
        {scope.length ? (
          <div className="row-x" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            {scope.map((d) => <span key={d.label} className={'chip ' + (d.up ? 'up' : 'down')}>{d.label}</span>)}
          </div>
        ) : null}
      </div></div>
    );
  } else if (sel.length === 1) {
    const v = sel[0], m = model(v.model);
    detail = (
      <div className="panel"><div className="panel-h"><h3>{m.brand} {m.code}, v{v.v}</h3><span className={'chip ' + (v.status === 'SENT' ? 'dark' : 'warn')}>{v.status === 'SENT' ? 'Sent' : 'Draft'}</span></div><div className="panel-b">
        <div className="kpi" style={{ padding: '0 0 10px' }}><div className="v num">{fmt.inr(v.total)}</div><div className="f">per set, {v.quarter}</div></div>
        <table className="tbl"><tbody>
          <tr><td className="muted">Request</td><td>{v.req}</td></tr>
          <tr><td className="muted">Costed by</td><td>{person(v.by).name} on {v.on}</td></tr>
          <tr><td className="muted">Rate source</td><td>{v.source}, basis {v.basis.replace('-', ' ')}</td></tr>
          <tr><td className="muted">Copper used</td><td className="num">{fmt.n(v.snap.CU, 2)} USD/MT</td></tr>
          <tr><td className="muted">Sent to</td><td>{v.status === 'SENT' ? v.sentTo : 'Not sent yet'}</td></tr>
          {v.note ? <tr><td className="muted">Note</td><td>{v.note}</td></tr> : null}
        </tbody></table>
        <div className="row-x" style={{ marginTop: 12 }}><span className="small muted">Pick a second version to compare.</span><span className="spacer"></span><button className="btn primary" onClick={() => nav('/customer/' + v.id)}>Customer sheet</button></div>
      </div></div>
    );
  } else {
    detail = <div className="lock-note"><div className="ic" aria-hidden="true">⇆</div><div><b>Pick a version to see exactly what was quoted.</b><div className="small">Pick two to compare: the change is split into commodity movement and scope change.</div></div></div>;
  }

  return (
    <>
      <div className="page-head"><div className="t"><h1>Quote history</h1><p>Every costing ever sent, with the rates and parts it used. Answer "what did we give whom, and why" two years later.</p></div></div>
      <div className="grid g-main">
        <div className="panel"><div className="panel-b" style={{ overflowX: 'auto' }}>
          <input className="inp" id="histQ" placeholder="Search: Voltas, Q2 2025, REQ-2603…" value={H.q} style={{ marginBottom: 10 }} aria-label="Search quote history" onChange={(e) => setH({ ...H, sel: selIds, q: e.target.value })} />
          <table className="tbl"><thead><tr><th><span className="sr-only">Selected</span></th><th>Model</th><th>Version</th><th>Quarter</th><th>Source</th><th className="r">Quote / set</th></tr></thead><tbody>
            {list.length ? list.map((v) => { const m = model(v.model), on = selIds.includes(v.id); return (
              <tr key={v.id} className="click" tabIndex={0} aria-selected={on} onClick={() => pick(v.id)} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(v.id); } }} style={on ? { background: 'var(--mint-wash)' } : undefined}>
                <td><input type="checkbox" checked={on} readOnly tabIndex={-1} aria-label={'Select ' + m.code + ' v' + v.v} /></td>
                <td><BrandDot b={m.brand} /> <span className="small muted">{m.code}</span></td>
                <td>v{v.v} {v.status === 'DRAFT' ? <span className="chip warn">Draft</span> : null}</td>
                <td className="small">{v.quarter}<div className="muted">{v.on}</div></td>
                <td><span className={'chip ' + (v.source === 'AICM' ? 'mint' : '')}>{v.source}</span></td>
                <td className="r num"><b>{fmt.inr(v.total)}</b></td>
              </tr>); }) : <tr><td colSpan={6} className="empty">No quotes match. Try a brand, quarter or request ID.</td></tr>}
          </tbody></table>
        </div></div>
        <div>{detail}</div>
      </div>
    </>
  );
}
