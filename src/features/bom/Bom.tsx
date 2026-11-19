import { useState } from 'react';
import { api } from '../../api';
import { Donut } from '../../components/charts/Donut';
import { Swatch } from '../../components/ui';
import { COIL_NOTE, quoteModel, SLOT_KEY, specFor } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { COLORS, MAT_NAME, matColor, MODELS, OVERHEADS } from '../../domain/seed';
import type { MatCode, WeightCode } from '../../domain/types';
import { useSession } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';

interface BomState { code: string; state: 'idle' | 'loading' | 'done'; step: number; scen?: Scen }
/* Demo-only "what if" view: moves the latest purchase price of each bought-out part so the screen can show
   what Costing sees when prices jump or fall. Nothing is saved and SAP data is not changed. */
type Scen = 'today' | 'up' | 'down';
const SCENS: [Scen, string][] = [['today', 'Today'], ['up', 'Prices spike'], ['down', 'Prices drop']];
const SPIKE = [0.31, 0.24, 0.18, 0.12, 0.06, 0.04], DROP = [0.22, 0.18, 0.12, 0.09, 0.05, 0.03];
const scenFactor = (scen: Scen, i: number) => scen === 'up' ? 1 + SPIKE[Math.min(i, SPIKE.length - 1)] : scen === 'down' ? 1 - DROP[Math.min(i, DROP.length - 1)] : 1;
const ALERT_PCT = 0.1; // a part 10% or more away from its SAP average gets flagged
const STEPS = ['Connecting to SAP (plant 1100)', 'Reading material BOM, IDU + ODU', 'Exploding multi-level BOM', 'Fetching last purchase prices', 'Mapping parts to commodities'];
const WEIGHT_KEYS: WeightCode[] = ['CU', 'AL', 'ST', 'PL', 'RF'];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function Bom() {
  const { ctx } = useSession();
  const toast = useToast();
  const [b, setB] = useUiState<BomState>('bom', () => ({ code: MODELS[0].code, state: 'idle', step: 0 }));
  const [input, setInput] = useState(b.code);

  const fetchBom = async (raw: string) => {
    const code = raw.trim().toUpperCase();
    const m = MODELS.find((x) => x.code === code);
    if (!m) { toast('No BOM for ' + (code || 'that code') + ' in SAP. Check the model code.', true); return; }
    setInput(code);
    try {
      for (let i = 0; i < 5; i++) {
        setB({ code, state: 'loading', step: i, scen: b.scen });
        if (i === 1) await api.sapBom(code);
        else if (i === 3) { const sp = specFor(m); await api.sapLpp([...Object.values(SLOT_KEY).map((k) => sp[k]).filter(Boolean), ...m.parts.map((p) => p.pc)]); }
        else await sleep(380);
      }
      setB({ code, state: 'done', step: 5, scen: b.scen });
      toast('BOM for ' + code + ' loaded from SAP');
    } catch (e) {
      setB({ code, state: 'idle', step: 0, scen: b.scen });
      toast((e as Error).message, true);
    }
  };

  const m = MODELS.find((x) => x.code === b.code);
  let body: JSX.Element | null = null;
  if (b.state === 'idle' || !m) {
    body = <div className="lock-note"><div className="ic" aria-hidden="true">⇅</div><div><b>Enter a model code and fetch its BOM from SAP.</b><div className="small">The BOM stays in SAP where the model is developed. This pulls the breakup, latest purchase prices and commodity weights.</div></div></div>;
  } else if (b.state === 'loading') {
    body = (
      <div className="panel"><div className="panel-b"><b>Fetching {b.code} from SAP S/4HANA</b>
        <ul className="sap-steps" id="sapSteps" aria-live="polite">
          {STEPS.map((s, i) => <li key={s} className={i < b.step ? 'ok' : i === b.step ? 'run' : ''}><span className="k" aria-hidden="true">{i < b.step ? '✓' : ''}</span>{s}<span className="sr-only">{i < b.step ? ' (done)' : i === b.step ? ' (in progress)' : ''}</span></li>)}
        </ul></div></div>
    );
  } else {
    const cL = quoteModel(m, ctx, { priceMode: 'lpp' }), cA = quoteModel(m, ctx, { priceMode: 'avg' }), w = cL.weights;
    const scen: Scen = b.scen ?? 'today';
    // The dearest parts get the biggest moves, so the alert names a part that matters (controller, fan motor).
    const rank = new Map(cL.lines.filter((l) => l.type === 'bo').sort((x, y) => y.lpp - x.lpp).map((l, i) => [l.pc, i]));
    const rows = cL.lines.map((l) => {
      if (l.type !== 'bo') return { l, lpp: l.lpp, gap: 0, pct: 0 };
      const lpp = Math.round(l.lpp * scenFactor(scen, rank.get(l.pc) ?? 0));
      return { l, lpp, gap: lpp - l.avg, pct: l.avg ? (lpp - l.avg) / l.avg : 0 };
    });
    const bo = rows.filter((r) => r.l.type === 'bo');
    const shift = bo.reduce((a, r) => a + (r.lpp - r.l.lpp), 0);
    const matLpp = cL.material + shift;
    // Freight and warranty are % of material, margin is % of cost (contingency is capped and left as it is).
    const quoteShift = shift * (1 + OVERHEADS.freightPct + OVERHEADS.warrantyPct) * (1 + OVERHEADS.marginPct);
    const flagged = bo.filter((r) => Math.abs(r.pct) >= ALERT_PCT);
    const up = flagged.filter((r) => r.pct > 0), dn = flagged.filter((r) => r.pct < 0);
    const totalW = WEIGHT_KEYS.reduce((a, k) => a + w[k], 0);
    body = (
      <>
        {up.length ? (
          <div className="note" role="alert" style={{ marginBottom: 16, background: 'var(--up-wash)', borderColor: '#F0C9C1', color: 'var(--ink)' }}>
            <b className="diff-up">▲ {up.length} part{up.length > 1 ? 's' : ''} now cost {Math.round(ALERT_PCT * 100)}% or more above the SAP average.</b>{' '}
            Biggest jump: {up.slice().sort((x, y) => y.pct - x.pct)[0].l.name} (+{Math.round(up.slice().sort((x, y) => y.pct - x.pct)[0].pct * 100)}%).
            {' '}Quotes priced at LPP rise by about <b>{fmt.inr(Math.max(0, quoteShift))} per set</b>{scen !== 'today' ? ' compared with today' : ''}. Re-price open quotes that use these parts, and check with purchase before sending.
          </div>
        ) : dn.length ? (
          <div className="note" role="status" style={{ marginBottom: 16, background: 'var(--down-wash)', borderColor: '#BFE5D1', color: 'var(--ink)' }}>
            <b className="diff-dn">▼ {dn.length} part{dn.length > 1 ? 's' : ''} now cost {Math.round(ALERT_PCT * 100)}% or more below the SAP average.</b>{' '}
            Quotes priced at LPP fall by about <b>{fmt.inr(Math.abs(Math.min(0, quoteShift)))} per set</b>{scen !== 'today' ? ' compared with today' : ''}. Room to sharpen the price, or a reason to ask why the brand's target is still higher.
          </div>
        ) : null}
        <div className="grid g4" style={{ marginBottom: 16 }}>
          <div className="panel kpi"><div className="l">BOM lines</div><div className="v num">{cL.lines.length + cL.partRows.length}</div><div className="f">{cL.lines.length} chassis, {cL.partRows.length} new parts</div></div>
          <div className="panel kpi"><div className="l">Copper in this model</div><div className="v num">{fmt.n(w.CU, 2)} kg</div><div className="f">Calculated from coil hairpins, length and wall</div></div>
          <div className="panel kpi"><div className="l">Material at SAP average</div><div className="v num">{fmt.inr(cA.material)}</div><div className="f">What the BOM shows</div></div>
          <div className="panel kpi"><div className="l">Material at LPP</div><div className="v num">{fmt.inr(matLpp)}</div><div className={'f ' + (matLpp > cA.material ? 'diff-up' : 'diff-dn')}>{matLpp > cA.material ? '+' : '−'}{fmt.inr(Math.abs(matLpp - cA.material))} vs average</div></div>
        </div>
        <div className="grid g-main">
          <div className="panel"><div className="panel-h"><h3>BOM breakup</h3><span className="small muted">{m.code}, plant 1100</span></div><div className="panel-b" style={{ overflowX: 'auto' }}>
            <table className="tbl"><thead><tr><th>Part</th><th>Unit</th><th>Commodity</th><th className="r">Qty / weight</th><th className="r">SAP moving avg</th><th className="r">LPP</th><th className="r">Gap</th></tr></thead><tbody>
              {rows.map(({ l, lpp, gap, pct }) => { const big = l.type === 'bo' && Math.abs(pct) >= ALERT_PCT; return (
                <tr key={l.pc} style={big ? { background: pct > 0 ? 'var(--up-wash)' : 'var(--down-wash)' } : undefined}>
                  <td><b>{l.name}</b><div className="small muted">{l.pc}</div></td>
                  <td><span className="chip">{l.unit}</span></td>
                  <td><Swatch color={l.type === 'bo' ? '#9AA8A1' : matColor(l.type === 'cp' ? 'CP' : l.m!)}>{l.type === 'bo' ? 'Bought-out' : MAT_NAME[l.type === 'cp' ? 'CP' : (l.m as MatCode)]}</Swatch></td>
                  <td className="r num">{l.type === 'mat' ? fmt.n(l.kg, 2) + ' kg' : '1 no'}{l.estimated ? <div className="small warn-t">Part code missing</div> : l.partCode ? <div className="small muted">{l.partCode}</div> : null}</td>
                  <td className="r num">{l.type === 'bo' ? fmt.inr(l.avg) : <span className="muted small">Rate linked</span>}</td>
                  <td className="r num">{l.type === 'bo' ? fmt.inr(lpp) : <span className="muted small">Rate linked</span>}</td>
                  <td className={'r num ' + (gap > 0 ? 'diff-up' : gap < 0 ? 'diff-dn' : '')}>{l.type === 'bo' ? <>{(gap >= 0 ? '+' : '−') + fmt.inr(Math.abs(gap))}{big ? <div className="small">{pct > 0 ? '▲ +' : '▼ −'}{Math.round(Math.abs(pct) * 100)}%</div> : null}</> : ''}</td>
                </tr>); })}
            </tbody></table></div></div>
          <div className="grid" style={{ alignContent: 'start' }}>
            <div className="panel"><div className="panel-h"><h3>Critical material roll-up</h3></div>
              <div className="panel-b" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
                <Donut parts={WEIGHT_KEYS.map((k) => ({ label: MAT_NAME[k], value: w[k], color: COLORS[k] }))} size={160} unit="kg" center={fmt.n(totalW, 1) + ' kg'} centerSub="per set" label="Material roll-up" />
                <div style={{ flex: 1, minWidth: 130 }}>{WEIGHT_KEYS.map((k) => <div key={k} className="row-x small" style={{ padding: '3px 0' }}><Swatch color={COLORS[k]}>{MAT_NAME[k]}</Swatch><span className="spacer"></span><b className="num">{fmt.n(w[k], 2)} kg</b></div>)}</div>
              </div></div>
            <div className="panel"><div className="panel-h"><h3>Why LPP, not the BOM price</h3></div><div className="panel-b small sub">SAP values the BOM at a moving average: a compressor bought at ₹3,000 last year and ₹5,000 now shows somewhere in between. Quotes for next quarter need today's price, so each part code is looked up in the LPP report. {bo.filter((r) => r.lpp > r.l.avg).length} of {bo.length} bought-outs are dearer at LPP.<p className="small muted" style={{ marginBottom: 0 }}>Coil copper: {COIL_NOTE}</p></div></div>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="page-head"><div className="t"><h1>SAP BOM explorer</h1><p>Type a model code to pull its BOM from SAP: no digging through hundreds of lines. Weights roll up by commodity and every part is priced at its latest purchase price.</p></div></div>
      <div className="panel" style={{ marginBottom: 16 }}>
        <form className="panel-b row-x" onSubmit={(e) => { e.preventDefault(); if (b.state !== 'loading') void fetchBom(input); }}>
          <div className="field" style={{ flex: 1, maxWidth: 420 }}><label htmlFor="bomCode">Model code</label>
            <input className="inp" id="bomCode" list="bomCodes" value={input} onChange={(e) => setInput(e.target.value)} />
            <datalist id="bomCodes">{MODELS.map((mm) => <option key={mm.code} value={mm.code}>{mm.name}</option>)}</datalist></div>
          <button type="submit" className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={b.state === 'loading'}>Fetch from SAP</button>
          <span className="small muted" style={{ alignSelf: 'flex-end' }}>Try {MODELS.slice(1, 4).map((mm, i) => (
            <span key={mm.code}>{i ? ', ' : ''}<a href="#" onClick={(e) => { e.preventDefault(); if (b.state !== 'loading') { setInput(mm.code); void fetchBom(mm.code); } }}>{mm.code}</a></span>
          ))}</span>
          <div className="field" style={{ marginLeft: 'auto' }}><span className="small muted" id="scenL">Price scenario (demo)</span>
            <div className="seg" role="group" aria-labelledby="scenL">
              {SCENS.map(([k, l]) => <button type="button" key={k} className={(b.scen ?? 'today') === k ? 'on' : ''} aria-pressed={(b.scen ?? 'today') === k} onClick={() => setB({ ...b, scen: k })}>{l}</button>)}
            </div></div>
        </form>
        {(b.scen ?? 'today') !== 'today' ? <div className="panel-b small muted" style={{ paddingTop: 0 }}>Demo view: latest purchase prices are moved {b.scen === 'up' ? 'up 4–31%' : 'down 3–22%'} to show what Costing sees. Nothing is saved and quotes are not changed.</div> : null}
      </div>
      {body}
    </>
  );
}
