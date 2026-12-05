import { createContext, useContext, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, ApiError } from '../../api';
import { Donut } from '../../components/charts/Donut';
import { Waterfall, type WaterfallStep } from '../../components/charts/Waterfall';
import { Drawer } from '../../components/Drawer';
import { busyLabel, Loaded, person, Swatch } from '../../components/ui';
import { COIL_NOTE, quote, specLabel } from '../../domain/engine';
import { fmt, fmtIdx } from '../../domain/format';
import { canCost, COSTABLE_STATUSES } from '../../domain/permissions';
import { refModelById, COLORS, COMMODITIES, FEATURES, featureKey, IDU_CHASSIS, MAT_NAME, matColor, ODU_CHASSIS, OVERHEADS, QUARTER_BASIS, STATUS, ZONE_NAME } from '../../domain/seed';
import type { CostLine, FeatureKey, MatCode, PriceMode, QuoteInput, Request, Version, WeightCode } from '../../domain/types';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';
import { useLoad } from '../../state/useLoad';
import { UnitArt } from './UnitArt';
import { historyFor, lastPrice } from '../../domain/cpLibrary';
import { CompressorPrPanel } from './CompressorPr';
import { CostingSpecsCard } from './CostingSpecsCard';
import { findModel } from '../../domain/modelRegistry';

const model = findModel;
/** Read-only workbench: the Costing Manager following a model allocated to someone else. Cells show values only. */
const ReadOnly = createContext(false);
const WEIGHT_KEYS: WeightCode[] = ['CU', 'AL', 'ST', 'PL', 'RF'];

interface WbState {
  reqId: string;
  /** Feature Yes/No toggled on this quote (overrides the spec value). */
  feat: Partial<Record<FeatureKey, boolean>>;
  priceMode: PriceMode;
  zone: string | null;
  unit: 'all' | 'IDU' | 'ODU';
}

/** The spec's chassis, else the model's, else a default (a brand-new model may have neither yet). */
function chassisOf(spec: string | undefined, model: string, list: Record<string, unknown>, dflt: string): string {
  return spec && list[spec] ? spec : list[model] ? model : dflt;
}

export function Workbench() {
  const { id = '' } = useParams();
  const { data, mode, patch } = useSession();
  const user = useUser();
  const x = data.requests.find((r) => r.id === id);
  const ok = !!x && (COSTABLE_STATUSES as readonly string[]).includes(x.status);
  const state = useLoad(async () => {
    if (!x || !ok) return;
    const m = model(x.model);
    // Opening the workbench starts costing, only for whoever may cost it (the Costing Manager takes an unallocated model).
    const [, , com, req] = await Promise.all([
      api.chassis(chassisOf(x.spec.iduCh, m.idu, IDU_CHASSIS, 'i2')), api.chassis(chassisOf(x.spec.oduCh, m.odu, ODU_CHASSIS, 'A24')), api.commodities(mode),
      canCost(user, x) ? api.startCosting(x.id, mode === 'aicm' ? 'AICM' : 'Manual') : Promise.resolve(x),
    ]);
    patch({ com });
    if (req.status !== x.status || req.coster !== x.coster) patch({ requests: data.requests.map((r) => (r.id === req.id ? req : r)) });
  }, [id]);

  if (!x) return <div className="empty">Request not found.</div>;
  const m = model(x.model);
  if (!ok) {
    return (
      <>
        <div className="page-head"><div className="t"><div className="crumbs"><Link to="/costing">Costing</Link> / {x.id}</div><h1>{m.name}</h1></div></div>
        <div className="lock-note"><div className="ic" aria-hidden="true">⏳</div><div><b>The spec isn't approved yet.</b><div className="small">Costing opens after the R&D head approves the spec sheet. Current status: {STATUS[x.status].label}.</div></div></div>
      </>
    );
  }
  const ro = !canCost(user, x);
  return <Loaded state={state} text="Loading chassis masters and rates">{() => <ReadOnly.Provider value={ro}><Bench x={x} /></ReadOnly.Provider>}</Loaded>;
}

function Bench({ x }: { x: Request }) {
  const { data, ctx, snap, mode, basisLabel, refresh, patch, pricePeriod, pricePeriods, setPricePeriod } = useSession();
  const ro = useContext(ReadOnly);
  const toast = useToast();
  const nav = useNavigate();
  const m = model(x.model);
  const fresh = (): WbState => ({ reqId: x.id, feat: {}, priceMode: 'lpp', zone: null, unit: 'all' });
  const [stored, setW] = useUiState<WbState>('wb:' + x.id, fresh);
  const w = stored.reqId === x.id && stored.feat ? stored : fresh();
  const upd = (p: Partial<WbState>) => setW({ ...w, ...p });
  const [drawer, setDrawer] = useState(false);
  const [saving, setSaving] = useState(false);

  const spec = { ...x.spec };
  const input: QuoteInput = { spec, changes: x.changes, parts: x.parts };
  const opts = { priceMode: w.priceMode };
  const c = quote(input, ctx, opts);
  const cAlt = quote(input, ctx, { ...opts, priceMode: w.priceMode === 'lpp' ? 'avg' : 'lpp' });
  const vers = data.versions.filter((v) => v.model === m.id).sort((a, b) => a.v - b.v), last = vers[vers.length - 1];
  const lines = c.lines.filter((l) => (!w.zone || l.unit + ':' + l.zone === w.zone) && (w.unit === 'all' || l.unit === w.unit));
  const R = c.R;
  const base = refModelById(c.baseModel);
  const iduCh = chassisOf(spec.iduCh, m.idu, IDU_CHASSIS, 'i2'), oduCh = chassisOf(spec.oduCh, m.odu, ODU_CHASSIS, 'A24');
  const rateTxt = (l: CostLine) => (l.adj ? baseTxt(l) + ' ' + (l.adj.delta < 0 ? '−' : '+') + ' ' + fmt.inr(Math.abs(l.adj.delta)) + ' (' + l.adj.label + ') = ' + fmt.inr(l.cost) : baseTxt(l));
  const baseTxt = (l: CostLine) => l.type === 'mat' ? `${fmt.n(l.kg, 2)} kg × ${fmt.inr(R[l.m as MatCode], 1)}/kg`
    : l.type === 'cp' ? (l.prRate ? `PR rate ${ctx.prQuarter ?? ''}, ${l.partCode}` : `Landed ${fmt.inr(R.CP)} × ${fmt.n(l.cpFactor ?? 1, 2)}`)
      : (w.priceMode === 'lpp' ? 'LBP ' : 'SAP avg ') + fmt.inr(l.adj ? l.adj.base : w.priceMode === 'lpp' ? l.lpp : l.avg);
  const autoTotal = c.changeRows.filter((r) => r.auto).reduce((a, b) => a + b.effect, 0);
  const manualTotal = c.changeRows.filter((r) => !r.auto).reduce((a, b) => a + b.effect, 0);
  const steps: WaterfallStep[] = [
    { label: base ? 'Base model ' + base.code : 'Chassis cost (no base)', value: c.baseCost, kind: 'add', color: '#22564A' },
    { label: 'Change points from spec', value: autoTotal, kind: 'add', color: autoTotal < 0 ? undefined : COLORS.CU },
    { label: 'Change points by Costing', value: manualTotal, kind: 'add', color: manualTotal < 0 ? undefined : '#9C6B3F' },
    { label: 'New parts', value: c.partsTotal, kind: 'add', color: '#5B7F95' },
    { label: 'Cost-impact features', value: c.featureTotal, kind: 'add', color: '#7B6BA8' },
    { label: 'Overheads & contingency', value: c.assembly + c.freight + c.warranty + c.contingency, kind: 'add', color: '#7A8781' },
    { label: 'Margin', value: c.margin, kind: 'add', color: '#1E9C94' },
    { label: 'Quote per set', value: c.total, kind: 'total' },
  ];
  const wts = c.weights;
  const delta = last ? c.total - last.total : 0;
  const totalW = WEIGHT_KEYS.reduce((a, k) => a + wts[k], 0);
  const estimated = c.lines.filter((l) => l.estimated);
  const adjLines: { name?: string; adj?: CostLine['adj'] }[] = [...c.lines.filter((l) => l.adj), ...c.partRows.filter((p) => p.adj).map((p) => ({ name: p.desc || p.pc, adj: p.adj }))];
  const unpriced = c.changeRows.filter((r) => !r.priced).length + c.partRows.filter((r) => r.source === 'missing').length;
  const cu = c.self.copper;

  const pickZone = (z: string) => upd({ zone: z || null, ...(z ? { unit: 'all' as const } : {}) });
  const money = (raw: string, allowNeg: boolean): number | null | undefined => {
    if (raw.trim() === '') return null; // cleared: back to "to enter" / LPP
    const v = parseFloat(raw.replace(/[₹,\s]/g, '').replace(/^−/, '-'));
    if (!Number.isFinite(v) || (!allowNeg && v < 0) || Math.abs(v) > 1_000_000) return undefined;
    return v;
  };
  // Costing's entries are saved on the request straight away, so every screen prices with them.
  const saveEntry = async (e: { cpCost?: Record<string, number | null>; partPrice?: Record<string, number | null> }): Promise<string | null> => {
    try {
      const r = await api.saveCostEntries(x.id, e);
      patch({ requests: data.requests.map((q) => (q.id === r.id ? r : q)) });
      if (e.cpCost) void refresh('cpLib');
      return null;
    } catch (err) { return (err as Error).message; }
  };
  const setCp = async (id: string, raw: string): Promise<string | null> => {
    const v = money(raw, true);
    if (v === undefined) return 'Enter rupees, negative for a saving';
    return saveEntry({ cpCost: { [id]: v } });
  };
  const setPart = async (id: string, raw: string): Promise<string | null> => {
    const v = money(raw, false);
    if (v === undefined) return 'Enter a price of zero or more';
    return saveEntry({ partPrice: { [id]: v } });
  };
  const [adderEdit, setAdderEdit] = useState<FeatureKey | null>(null);
  const setFeaturePrice = async (k: FeatureKey, raw: string): Promise<string | null> => {
    const v = money(raw, false);
    if (v == null || v > 100000) return 'Enter a price from 0 to 1,00,000';
    try {
      await api.saveFeaturePrices({ [k]: v });
      await refresh('features');
      toast(FEATURES.find((f) => f.k === k)!.label + ' adder saved at ' + fmt.inr(v) + ' for all quotes');
      setAdderEdit(null);
      return null;
    } catch (e) { return (e as Error).message; }
  };
  const saveVersion = async (note: string) => {
    setSaving(true);
    try {
      // The server rebuilds the input from the stored request (plus the feature toggles), re-prices it and freezes
      // the rates, LPP and feature prices it used; the total sent here is only checked against its own.
      const v = await api.saveVersion(x.id, {
        input, snap, lpp: ctx.lpp, features: { ...ctx.features }, priceMode: w.priceMode, total: c.total, material: c.material, prQuarter: ctx.prQuarter, period: pricePeriod,
        source: mode === 'aicm' ? 'AICM' : 'Manual', basis: mode === 'aicm' ? 'Q3-2026' : 'Manual', note,
      });
      await refresh('requests', 'versions', 'audit');
      setDrawer(false);
      toast('Saved v' + v.v + ' at ' + fmt.inr(v.total) + ' per set');
      nav('/customer/' + v.id);
    } catch (e) { toast((e as Error).message, true); setSaving(false); }
  };

  return (
    <>
      <div className="page-head">
        <div className="t"><div className="crumbs"><Link to="/costing">Costing</Link> / <Link to={'/requests/' + x.id}>{x.id}</Link></div><h1>{m.name}</h1>
          <p>{spec.model || m.code}. Chassis {IDU_CHASSIS[iduCh].label} and {ODU_CHASSIS[oduCh].label}, rates basis {QUARTER_BASIS.quoteFor}.</p></div>
        <div className="row-x">
          <label className="small" htmlFor="wb-period">Price for</label>
          <select id="wb-period" className="sel" style={{ width: 'auto' }} value={pricePeriod} onChange={(e) => setPricePeriod(e.target.value)}>
            {pricePeriods.map((p) => <option key={p} value={p}>{p}{p === pricePeriods[1] ? ' (next quarter)' : ''}</option>)}
          </select>
          <button className="btn" onClick={() => nav('/spec/' + x.id)}>View spec</button>
          <button className="btn" onClick={() => nav('/simulation')}>Simulate rates</button>
          {ro ? null : <button className="btn primary" onClick={() => setDrawer(true)}>Save as version {vers.length + 1}</button>}
        </div>
      </div>
      {ro ? <ReadOnlyNote x={x} /> : null}

      <CostingSpecsCard x={x} c={c} />
      {adjLines.length ? <div className="note" style={{ marginBottom: 12 }} role="status"><b>Critical-component adjustments for {pricePeriod}:</b> {adjLines.map((l) => l.name + ' ' + (l.adj!.delta < 0 ? '−' : '+') + fmt.inr(Math.abs(l.adj!.delta)) + ' (' + l.adj!.label + ')').join('; ')}. The LBP stays the base; the adjustment is shown separately and saved with the version.</div> : null}

      {!base ? <div className="note warn-note" style={{ marginBottom: 12 }}><b>No base model on this spec.</b> The whole chassis is priced from the spec rows, so there are no change points. Ask R&amp;D to pick the Amber CBU base model it was derived from.</div> : null}
      {c.self.missing.length ? <div className="note warn-note" style={{ marginBottom: 12 }} role="status"><b>Priced as zero:</b> {c.self.missing.map(specLabel).join(', ')} {c.self.missing.length > 1 ? 'have' : 'has'} no usable value on the spec{base ? ' or the base model' : ' and there is no base model to borrow from'}. The quote is too low until R&amp;D fills {c.self.missing.length > 1 ? 'them' : 'it'}.</div> : null}
      {estimated.length || unpriced ? <div className="note warn-note" style={{ marginBottom: 12 }} role="status">
        {estimated.length ? <span><b>Cost estimated, part code missing:</b> {estimated.map((l) => l.name).join(', ')} priced from the chassis default. </span> : null}
        {unpriced ? <span><b>{unpriced} row{unpriced > 1 ? 's' : ''} without a cost</b> (count as ₹0 until you enter one below).</span> : null}
      </div> : null}

      <section className="cost-hero">
        <div className="l">
          <span className={'pill ' + (mode === 'manual' ? 'manual' : '')}><i></i>{basisLabel}</span>
          <div style={{ marginTop: 14, color: '#9DB8AC', fontSize: 13 }}>Quote price per set (IDU + ODU)</div>
          <div className="big num" id="wbTotal" aria-live="polite">{fmt.inr(c.total)}<small>/set</small></div>
          {last ? <div style={{ marginTop: 8, fontSize: 13, color: delta > 0 ? '#F08A78' : '#6EDDB4' }}>{delta > 0 ? '▲' : '▼'} {fmt.inr(Math.abs(delta))} ({fmt.pct(delta / last.total)}) vs v{last.v} {last.status === 'SENT' ? 'sent' : 'saved'} {last.on}, {last.quarter}</div> : null}
          <div className="meta">
            <div><b className="num">{fmt.inr(c.baseCost)}</b>{base ? 'Base ' + base.code : 'Chassis (no base)'}</div>
            <div><b className="num">{c.changeTotal >= 0 ? '+' : '−'}{fmt.inr(Math.abs(c.changeTotal))}</b>Change points ({c.changeRows.length})</div>
            <div><b className="num">+{fmt.inr(c.partsTotal + c.featureTotal)}</b>New parts + features</div>
            <div><b className="num">{fmt.n(wts.CU, 2)} kg</b>Copper per set</div>
          </div>
        </div>
        <div className="r">
          <UnitArt c={c} focus={w.zone} onPick={pickZone} />
          <div className="art-legend">
            {(['CU', 'AL', 'PL', 'ST', 'CP', 'RF'] as MatCode[]).map((k) => <Swatch key={k} color={COLORS[k]}>{MAT_NAME[k]}</Swatch>)}
            <Swatch color="#9AA8A1">Bought-out</Swatch>
            {w.zone ? <button className="btn sm" onClick={() => pickZone('')} style={{ marginLeft: 'auto', background: 'transparent', color: '#CFE3DA', borderColor: 'rgba(255,255,255,.2)' }}>Clear filter</button>
              : <span style={{ marginLeft: 'auto' }}>Click a part to filter</span>}
          </div>
        </div>
      </section>

      <div className="grid g-main" style={{ marginTop: 16 }}>
        <div className="grid" style={{ alignContent: 'start' }}>
          <div className="panel"><div className="panel-h"><h3>How the price builds up</h3><span className="small muted">Values are listed in the tables below</span></div>
            <div className="panel-b"><Waterfall steps={steps} w={760} h={270} />
              <p className="small sub" style={{ marginBottom: 0 }}>Base model chassis cost + change points + new parts + cost-impact features = material {fmt.inr(c.material)}; overheads and margin go on top.</p></div></div>

          <div className="panel"><div className="panel-h"><h3>Change points vs {base ? base.code : 'base model'}</h3><span className="chip">{c.changeRows.length} rows</span></div>
            <div className="panel-b" style={{ overflowX: 'auto' }}>
              <p className="small sub" style={{ marginTop: 0 }}>Rows from the spec are priced by the engine, one change at a time on top of the base, so they add up to exactly the chassis difference. Enter a cost for the rows R&amp;D added by hand (saved on the request; clear it to unset).</p>
              <table className="tbl"><thead><tr><th>Change</th><th>From</th><th>To</th><th className="r">Cost effect</th></tr></thead><tbody>
                {c.changeRows.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.label || 'Unnamed change'}</b>{r.auto ? <div className="small muted">From the spec</div> : <div className="small muted">Added by R&amp;D</div>}</td>
                    <td className="muted">{r.from}</td><td>{r.to}</td>
                    <td className="r">{r.auto
                      ? <span className={'num ' + (r.effect > 0 ? 'diff-up' : r.effect < 0 ? 'diff-dn' : '')}>{r.effect >= 0 ? '+' : '−'}{fmt.inr(Math.abs(r.effect))}</span>
                      : <CpCell r={r} reqId={x.id} lib={data.cpLib} onCommit={(v) => setCp(r.id, v)} />}</td>
                  </tr>
                ))}
                {!c.changeRows.length ? <tr><td colSpan={4} className="small muted">{base ? 'Same as the base model.' : 'No base model, so no change points.'}</td></tr> : null}
              </tbody><tfoot><tr><td colSpan={3}>Change points net</td><td className="r num">{c.changeTotal >= 0 ? '+' : '−'}{fmt.inr(Math.abs(c.changeTotal))}</td></tr></tfoot></table>
            </div></div>

          <div className="panel"><div className="panel-h"><h3>New parts</h3><span className="chip">{c.partRows.length} items</span></div>
            <div className="panel-b" style={{ overflowX: 'auto' }}>
              <p className="small sub" style={{ marginTop: 0 }}>Price order: the last buying price (LBP) when the part code is in purchase history; otherwise a tentative price you enter (shown in amber with who and when, and replaced automatically once an LBP exists); otherwise an estimate from R&amp;D's weight.</p>
              <table className="tbl"><thead><tr><th>Part</th><th>Make</th><th className="r">Qty</th><th className="r">Unit price</th><th className="r">Cost</th></tr></thead><tbody>
                {c.partRows.map((r) => (
                  <tr key={r.id}>
                    <td><b>{r.desc || 'Unnamed part'}</b><div className="small muted">{r.pc || 'No part code'}</div>{r.source === 'missing' ? <div className="small warn-t">No LBP: enter a tentative price</div>
                      : r.source === 'tentative' ? <div className="small tentative-t"><span className="chip tentative">Tentative</span> {r.priceBy ? person(r.priceBy).name : 'Costing'}{r.priceAt ? ', ' + r.priceAt : ''}</div>
                        : r.source === 'estimate' ? <div className="small warn-t">Estimated from weight</div> : <div className="small muted">LBP from purchase history</div>}</td>
                    <td className="small">{r.make}</td><td className="r num">{r.qty}</td>
                    <td className={'r' + (r.source === 'tentative' ? ' tentative-cell' : '')}>{r.adj ? <div className="small adj-t">{r.source === 'lpp' ? 'LBP' : 'Base'} {fmt.inr(r.adj.base)} {r.adj.delta < 0 ? '−' : '+'} {fmt.inr(Math.abs(r.adj.delta))} ({r.adj.label})</div> : null}{r.source === 'lpp' ? <span className="num">{r.adj ? '= ' : 'LBP '}{fmt.inr(r.unitPrice)}</span>
                      : <MoneyCell key={r.id + ':' + r.unitPrice + r.source} id={'np-' + r.id} label={'Tentative unit price for ' + (r.desc || r.pc)} value={r.source === 'tentative' ? Math.round(r.unitPrice) : null} placeholder={r.source === 'estimate' ? 'Est. ' + fmt.inr(r.unitPrice) : '₹ tentative'} onCommit={(v) => setPart(r.id, v)} />}</td>
                    <td className="r num">{fmt.inr(r.cost)}</td>
                  </tr>
                ))}
                {!c.partRows.length ? <tr><td colSpan={5} className="small muted">No new parts on this spec.</td></tr> : null}
              </tbody><tfoot><tr><td colSpan={4}>New parts total</td><td className="r num">{fmt.inr(c.partsTotal)}</td></tr></tfoot></table>
            </div></div>

          <div className="panel"><div className="panel-h"><h3>Cost-impact features</h3><span className="chip">{c.featureRows.length} on</span></div>
            <div className="panel-b" style={{ overflowX: 'auto' }}>
              <p className="small sub" style={{ marginTop: 0 }}>Features come from R&amp;D's spec (read-only here; use Request change on the spec to ask for a change). The adder price is shared by every quote, so editing it asks first.</p>
              <table className="tbl"><thead><tr><th>Feature</th><th>In the spec</th><th className="r">Adder per set</th></tr></thead><tbody>
                {FEATURES.map((f) => {
                  const on = /^yes/i.test(spec[featureKey(f.k)] || '');
                  return (
                    <tr key={f.k}>
                      <td><b>{f.label}</b></td>
                      <td>{on ? <span className="chip mint">Yes</span> : <span className="chip">No</span>}</td>
                      <td className="r">{adderEdit === f.k
                        ? <span className="adder-edit"><MoneyCell key={f.k + ':' + ctx.features[f.k]} id={'fa-' + f.k} label={'Adder price for ' + f.label + ', applies to all quotes'} value={ctx.features[f.k]} autoFocus onCommit={(v) => setFeaturePrice(f.k, v)} onCancel={() => setAdderEdit(null)} />
                            <span className="small sub">Applies to every quote. Enter saves, Esc cancels.</span></span>
                        : <span className="row-x" style={{ justifyContent: 'flex-end' }}><span className="num">{fmt.inr(ctx.features[f.k])}</span>{ro ? null : <button className="btn sm ghost" onClick={() => setAdderEdit(f.k)}>Edit<span className="sr-only"> adder price for {f.label}</span></button>}</span>}</td>
                    </tr>
                  );
                })}
              </tbody><tfoot><tr><td colSpan={2}>Features total</td><td className="r num">{fmt.inr(c.featureTotal)}</td></tr></tfoot></table>
            </div></div>

          <div className="panel">
            <div className="panel-h"><h3>Chassis parts ({spec.model || m.code})</h3>
              <div className="seg" role="group" aria-label="Unit">
                {([['all', 'Both units'], ['IDU', 'Indoor'], ['ODU', 'Outdoor']] as const).map(([k, l]) => (
                  <button key={k} className={w.unit === k ? 'on' : ''} aria-pressed={w.unit === k} onClick={() => upd({ unit: k, zone: null })}>{l}</button>
                ))}
              </div>
            </div>
            <div className="panel-b" style={{ overflowX: 'auto' }}>
              <p className="small sub" style={{ marginTop: 0 }}>{w.zone ? 'Filtered to ' + w.zone.split(':')[0] + ' ' + ZONE_NAME[w.zone.split(':')[1]] + '. ' : ''}The {iduCh} and {oduCh} chassis masters with this spec's coils, pipes and part codes. Material lines re-price from the commodity master; bought-outs use the part code's purchase price.</p>
              <table className="tbl"><thead><tr><th>Part</th><th>Unit</th><th>Material</th><th>Basis</th><th className="r">Cost</th></tr></thead><tbody>
                {lines.map((l) => (
                  <tr key={l.pc}>
                    <td><b>{l.name}</b><div className="small muted">{l.partCode || l.pc}</div>{l.estimated ? <div className="small warn-t">Cost estimated, part code missing</div> : null}</td>
                    <td><span className="chip">{l.unit}</span></td>
                    <td><Swatch color={l.type === 'bo' ? '#9AA8A1' : matColor(l.type === 'cp' ? 'CP' : l.m!)}>{l.type === 'bo' ? 'Bought-out' : MAT_NAME[l.type === 'cp' ? 'CP' : (l.m as MatCode)]}</Swatch></td>
                    <td className="small sub">{rateTxt(l)}</td>
                    <td className="r num">{fmt.inr(l.cost)}</td>
                  </tr>
                ))}
              </tbody><tfoot><tr><td colSpan={4}>{lines.length === c.lines.length ? 'Chassis material' : 'Filtered subtotal'}</td><td className="r num">{fmt.inr(lines.reduce((a, b) => a + b.cost, 0))}</td></tr></tfoot></table>
              {c.self.borrowed.length ? <p className="small sub" style={{ marginBottom: 0 }}>Blank or TBD on the spec, so taken from the base model: {c.self.borrowed.map(specLabel).join(', ')}.</p> : null}
            </div>
          </div>

          <div className="panel"><div className="panel-h"><h3>Overheads, contingency and margin</h3></div><div className="panel-b" style={{ overflowX: 'auto' }}>
            <table className="tbl"><tbody>
              <tr><td>Assembly &amp; testing</td><td className="small sub">IDU ₹{OVERHEADS.assembly.IDU} + ODU ₹{OVERHEADS.assembly.ODU} per set</td><td className="r num">{fmt.inr(c.assembly)}</td></tr>
              <tr><td>Inbound freight</td><td className="small sub">{(OVERHEADS.freightPct * 100).toFixed(1)}% of material</td><td className="r num">{fmt.inr(c.freight)}</td></tr>
              <tr><td>Warranty provision</td><td className="small sub">{(OVERHEADS.warrantyPct * 100).toFixed(1)}% of material</td><td className="r num">{fmt.inr(c.warranty)}</td></tr>
              <tr><td>Contingency: {OVERHEADS.contingency.label}</td><td className="small sub">₹1,00,000 ÷ {fmt.n(OVERHEADS.contingency.lotQty)} sets = {fmt.inr(c.contRaw)}, capped at {(OVERHEADS.contingency.capPct * 100).toFixed(1)}% of material ({fmt.inr(c.contCap)})</td><td className="r num">{fmt.inr(c.contingency)}</td></tr>
              <tr><td>Margin</td><td className="small sub">{(OVERHEADS.marginPct * 100).toFixed(0)}% on cost</td><td className="r num">{fmt.inr(c.margin)}</td></tr>
            </tbody><tfoot><tr><td colSpan={2}>Quote price per set</td><td className="r num">{fmt.inr(c.total)}</td></tr></tfoot></table>
          </div></div>
        </div>

        <div className="grid" style={{ alignContent: 'start' }}>
          <div className="panel"><div className="panel-h"><h3>Coil copper from the spec</h3></div><div className="panel-b" style={{ overflowX: 'auto' }}>
            <table className="tbl"><thead><tr><th>Coil / pipe</th><th className="r">Geometry</th><th className="r">kg</th></tr></thead><tbody>
              {([['Evaporator', cu.evap], ['Condenser', cu.cond]] as const).map(([l, q]) => (
                <tr key={l}><td>{l}</td><td className="r small sub">{q.hp} HP × 2 × {fmt.n(q.lenMm)} mm, Ø{q.od} × {q.wall} wall ({fmt.n(q.kgPerM, 3)} kg/m)</td><td className="r num">{fmt.n(q.kg, 2)}</td></tr>
              ))}
              <tr><td>Liquid + gas pipes</td><td className="r small sub">Ø{cu.liquid.od} and Ø{cu.gas.od}</td><td className="r num">{fmt.n(cu.liquid.kg + cu.gas.kg, 2)}</td></tr>
            </tbody></table>
            <p className="small muted" style={{ marginBottom: 0 }}>{COIL_NOTE}</p>
          </div></div>

          <CompressorPrPanel pc={c.lines.find((l) => l.type === 'cp')?.partCode} />
          <div className="panel"><div className="panel-h"><h3>Rates used</h3><Link to="/commodities" className="small">Commodity master</Link></div><div className="panel-b"><table className="tbl"><tbody>
            {(['CU', 'AL', 'ST', 'PL', 'RF', 'CP'] as MatCode[]).map((k) => { const cm = COMMODITIES.find((q) => q.code === k)!; return (
              <tr key={k}><td><Swatch color={COLORS[k]}>{cm.name}</Swatch><div className="small muted">{fmtIdx(snap[k])} {cm.unit}</div></td>
                <td className="r num"><b>{fmt.inr(R[k], k === 'CP' ? 0 : 1)}</b><div className="small muted">{k === 'CP' ? 'landed/unit' : 'landed/kg'}</div></td></tr>); })}
            <tr><td>INR per USD</td><td className="r num"><b>{fmt.n(snap.FX, 2)}</b></td></tr>
          </tbody></table></div></div>

          <div className="panel"><div className="panel-h"><h3>Material weight per set</h3></div>
            <div className="panel-b" style={{ display: 'flex', gap: 16, alignItems: 'center', flexWrap: 'wrap' }}>
              <Donut parts={WEIGHT_KEYS.map((k) => ({ label: MAT_NAME[k], value: wts[k], color: COLORS[k] }))} size={170} unit="kg" center={fmt.n(totalW, 1) + ' kg'} centerSub="critical materials" label="Material weights" />
              <div style={{ flex: 1, minWidth: 140 }}>
                {WEIGHT_KEYS.map((k) => <div key={k} className="row-x small" style={{ padding: '3px 0' }}><Swatch color={COLORS[k]}>{MAT_NAME[k]}</Swatch><span className="spacer"></span><b className="num">{fmt.n(wts[k], 2)} kg</b></div>)}
              </div>
            </div></div>

          <div className="panel"><div className="panel-h"><h3>Bought-out price basis</h3></div><div className="panel-b">
            <div className="seg" style={{ marginBottom: 10 }} role="group" aria-label="Bought-out price basis">
              <button className={w.priceMode === 'lpp' ? 'on' : ''} aria-pressed={w.priceMode === 'lpp'} onClick={() => upd({ priceMode: 'lpp' })}>Latest purchase price</button>
              <button className={w.priceMode === 'avg' ? 'on' : ''} aria-pressed={w.priceMode === 'avg'} onClick={() => upd({ priceMode: 'avg' })}>SAP moving average</button>
            </div>
            <p className="small sub" style={{ margin: 0 }}>The SAP BOM carries a moving average that blends old cheap and new expensive buys. Quotes use LPP. Switching changes this quote by <b className={cAlt.total > c.total ? 'diff-up' : 'diff-dn'}>{cAlt.total > c.total ? '+' : '−'}{fmt.inr(Math.abs(cAlt.total - c.total))}</b> per set.</p>
          </div></div>

          <div className="panel"><div className="panel-h"><h3>Previous versions</h3><Link to="/history" className="small">Quote history</Link></div><div className="panel-b">
            {vers.length ? <VersionList vers={vers} onChanged={() => void refresh('versions', 'requests', 'audit')} /> : <div className="empty">First costing for this model.</div>}
          </div></div>
        </div>
      </div>

      {drawer ? (
        <SaveDrawer onClose={() => { if (!saving) setDrawer(false); }} saving={saving} onSave={saveVersion}
          total={c.total} basisLabel={basisLabel} modelName={m.name} reqId={x.id} cu={snap.CU} fx={snap.FX}
          period={pricePeriod} adjs={(ctx.adj ?? []).map((r) => r.label)}
          scope={`${base ? 'Base ' + base.code : 'No base'}, ${c.changeRows.length} change points, ${c.partRows.length} new parts, ${c.featureRows.length} features`} aicm={mode === 'aicm'}
          gaps={[
            ...c.changeRows.filter((r) => !r.priced).map((r) => 'Change point "' + (r.label || 'unnamed') + '" has no cost'),
            ...c.partRows.filter((r) => r.source === 'missing').map((r) => 'New part "' + (r.desc || r.pc) + '" has no price'),
            ...c.partRows.filter((r) => r.source === 'tentative').map((r) => 'New part "' + (r.desc || r.pc) + '" uses a tentative price (' + fmt.inr(r.unitPrice) + ')'),
            ...c.partRows.filter((r) => r.source === 'estimate').map((r) => 'New part "' + (r.desc || r.pc) + '" is estimated from weight'),
            ...estimated.map((l) => l.name + ': part code missing, estimated'),
            ...c.self.missing.map((k) => specLabel(k) + ': no usable value, priced as zero'),
          ]} />
      ) : null}
    </>
  );
}

const sgn = (v: number) => (v < 0 ? '−' : '') + fmt.inr(Math.abs(v));
/* A manual change point's cost, pre-filled from the change point price library with its quarter and history. */
function CpCell({ r, reqId, lib, onCommit }: { reqId: string; r: { id: string; label: string; from: string; to: string; priced: boolean; effect: number }; lib: import('../../domain/cpLibrary').CpPrice[]; onCommit(v: string): Promise<string | null> }) {
  const lp = lastPrice(lib.filter((e) => e.rm !== reqId || e.approved), r);
  const hist = historyFor(lib, r);
  return (
    <span className="cp-cell">
      <MoneyCell key={r.id + ':' + (r.priced ? r.effect : '') + ':' + (lp?.id ?? '')} id={'cp-' + r.id} label={'Cost effect for ' + (r.label || 'change point')}
        value={r.priced ? Math.round(r.effect) : null} suggest={!r.priced && lp ? lp.price : null} onCommit={onCommit} />
      {lp ? <span className={'small ' + (lp.stale ? 'warn-t' : 'muted')}>{r.priced ? 'Last' : 'Suggested from library:'} {sgn(lp.price)}, {lp.quarter}{lp.approved ? '' : ' (not yet sent)'}{lp.stale ? ': more than a quarter old, check it' : ''}</span>
        : <span className="small muted">No price in the library yet</span>}
      {hist.length ? (
        <details className="pop"><summary className="small">History ({hist.length})</summary>
          <div className="pop-b"><table className="tbl"><thead><tr><th>Quarter</th><th>Model</th><th className="r">Price</th><th>By</th></tr></thead><tbody>
            {hist.map((e) => <tr key={e.id}><td className="small">{e.quarter}<div className="muted">{e.date}</div></td><td className="small">{model(e.model)?.code ?? e.model}<div className="muted">{e.rm}</div></td><td className="r num">{sgn(e.price)}</td><td className="small">{person(e.by).name.split(' ')[0]}{e.approved ? '' : <div className="warn-t">draft</div>}</td></tr>)}
          </tbody></table></div></details>
      ) : null}
    </span>
  );
}

/* Editable money cell: commits on blur or Enter (empty clears); Esc cancels. A rejected value stays in the box with an inline error.
   `suggest` pre-fills an empty cell (e.g. the last library price); leaving the cell keeps the suggestion. */
function MoneyCell({ id, label, value, placeholder, autoFocus, suggest, onCommit, onCancel }: {
  id: string; label: string; value: number | null; placeholder?: string; autoFocus?: boolean; suggest?: number | null;
  onCommit(raw: string): Promise<string | null>; onCancel?(): void;
}) {
  const ro = useContext(ReadOnly);
  const saved = value == null ? '' : String(value);
  const init = saved;
  const [v, setV] = useState(init);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const commit = async () => {
    if (v.trim() === saved.trim()) { onCancel?.(); return; }
    setBusy(true);
    const e = await onCommit(v);
    setBusy(false);
    setErr(e);
  };
  if (ro) return <span className="num"><span className="sr-only">{label}: </span>{value == null ? <span className="muted">—</span> : (value < 0 ? '−' : '') + fmt.inr(Math.abs(value))}</span>;
  return (
    <span className="money-cell">
      <input id={id} className={'cell num' + (value == null && suggest != null ? ' suggested' : '')} value={v} inputMode="decimal" aria-label={label}
        placeholder={value == null && suggest != null ? 'Last ' + (suggest < 0 ? '−' : '') + '₹' + Math.abs(Math.round(suggest)).toLocaleString('en-IN') : placeholder ?? '₹ to enter'} autoFocus={autoFocus}
        aria-invalid={err ? true : undefined} aria-describedby={[err ? id + '-err' : '', value == null && suggest != null ? id + '-hint' : ''].filter(Boolean).join(' ') || undefined} aria-busy={busy} readOnly={busy}
        onChange={(e) => { setV(e.target.value); setErr(null); }} onBlur={() => void commit()}
        onKeyDown={(e) => { if (e.key === 'Enter') void commit(); if (e.key === 'Escape') { setV(init); setErr(null); onCancel?.(); } }} />
      {value == null && suggest != null ? <>
        <span id={id + '-hint'} className="sr-only">Last library price shown as a suggestion; nothing is saved until you type a price or choose Use last price</span>
        <button type="button" className="btn sm" onClick={async () => { setBusy(true); setErr(await onCommit(String(Math.round(suggest)))); setBusy(false); }} disabled={busy}>Use last price</button>
      </> : null}
      {err ? <span id={id + '-err'} className="small warn-t" role="alert">{err}</span> : null}
    </span>
  );
}

function SaveDrawer(p: { onClose(): void; onSave(note: string): void; saving: boolean; total: number; basisLabel: string; modelName: string; reqId: string; cu: number; fx: number; scope: string; aicm: boolean; gaps: string[]; period: string; adjs: string[] }) {
  const [ack, setAck] = useState(false);
  const [note, setNote] = useState(p.period + ' quote. ' + (p.aicm ? 'Rates from AICM Q3 average.' : 'Manual rates.'));
  return (
    <Drawer title="Save costing version" onClose={p.onClose}
      footer={<div className="row-x"><span className="spacer"></span><button className="btn" onClick={p.onClose}>Cancel</button><button className="btn primary" disabled={p.saving || (p.gaps.length > 0 && !ack)} onClick={() => p.onSave(note)}>{busyLabel(p.saving, p.gaps.length ? 'Save with ' + p.gaps.length + ' gap' + (p.gaps.length > 1 ? 's' : '') : 'Save version', 'Saving')}</button></div>}>
      <div className="kpi panel"><div className="l">Quote price per set</div><div className="v num">{fmt.inr(p.total)}</div><div className="f">{p.basisLabel}</div></div>
      {p.gaps.length ? (
        <div className="note warn-note" role="status"><b>This quote has {p.gaps.length} gap{p.gaps.length > 1 ? 's' : ''}:</b>
          <ul style={{ margin: '6px 0', paddingLeft: 18 }}>{p.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
          <label className="row-x small"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> I understand these count as ₹0 or estimates in this version</label>
        </div>
      ) : null}
      <div className="note">Saving freezes the rates, spec, change-point costs, part prices and feature adders used, so this exact number can be reproduced years later.</div>
      <table className="tbl"><tbody>
        <tr><td className="muted">Model</td><td>{p.modelName}</td></tr>
        <tr><td className="muted">Request</td><td>{p.reqId}</td></tr>
        <tr><td className="muted">Copper basis</td><td className="num">{fmt.n(p.cu, 2)} USD/MT</td></tr>
        <tr><td className="muted">FX</td><td className="num">{fmt.n(p.fx, 2)}</td></tr>
        <tr><td className="muted">Priced for</td><td>{p.period}</td></tr>
        <tr><td className="muted">Price adjustments</td><td>{p.adjs.length ? p.adjs.join('; ') : 'None for this quarter'}</td></tr>
        <tr><td className="muted">Scope</td><td>{p.scope}</td></tr>
      </tbody></table>
      <div className="field"><label htmlFor="verNote">Note for this version</label><textarea className="inp" id="verNote" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></div>
    </Drawer>
  );
}

/** Versions of this model: shared-with-customer badges (date, Outbox link) and "Customer approved (final)", one per model. */
function VersionList({ vers, onChanged }: { vers: Version[]; onChanged(): void }) {
  const toast = useToast();
  const ro = useContext(ReadOnly);
  const [ask, setAsk] = useState<{ v: Version; msg: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const mark = async (v: Version, replace = false) => {
    setBusy(true);
    try { await api.markFinal(v.id, replace); setAsk(null); onChanged(); toast('v' + v.v + ' marked customer approved (final). The KAM and R&D have been notified.'); }
    catch (e) { const err = e as ApiError; if (err.status === 409 && /Replace it/.test(err.message)) setAsk({ v, msg: err.message }); else toast(err.message, true); }
    setBusy(false);
  };
  return (
    <>
      {ask ? <div className="note warn-note" role="alert" style={{ marginBottom: 10 }}>{ask.msg}
        <div className="row-x" style={{ marginTop: 8 }}><button className="btn sm primary" disabled={busy} onClick={() => void mark(ask.v, true)}>Replace with v{ask.v.v}</button><button className="btn sm ghost" onClick={() => setAsk(null)}>Keep the current one</button></div></div> : null}
      <ul className="tl">{vers.slice().reverse().map((v) => (
        <li key={v.id}><span className="b"></span>
          <div><b>v{v.v}</b>, {v.quarter}{v.period ? ' · for ' + v.period : ''} <span className="num" style={{ float: 'right' }}>{fmt.inr(v.total)}</span></div>
          <div className="w">{v.on}, {person(v.by).name}, {v.source}{v.status === 'DRAFT' ? ', draft' : ''}{v.adj?.length ? ', ' + v.adj.length + ' adjustment' + (v.adj.length > 1 ? 's' : '') : ''}</div>
          <div className="row-x" style={{ flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
            {(v.shares ?? []).map((sh) => <span key={sh.t} className="chip share">Shared with customer {sh.t.slice(0, 10)}{sh.mailId ? <> · <Link to={'/outbox?mail=' + sh.mailId}>Outbox</Link></> : null}</span>)}
            {v.final ? <span className="chip final">Customer approved (final), {v.final.t.slice(0, 10)}</span>
              : v.shares?.length && !ro ? <button className="btn sm ghost" disabled={busy} onClick={() => void mark(v)}>Mark customer approved<span className="sr-only"> v{v.v}</span></button> : null}
          </div>
        </li>
      ))}</ul>
    </>
  );
}

/** Why the workbench is read-only, and (Costing Manager, unallocated model) the explicit way to take it. */
function ReadOnlyNote({ x }: { x: Request }) {
  const user = useUser();
  const { refresh } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const keep = async () => {
    setBusy(true);
    try {
      await api.allocateCosting(x.id, user.id);
      await api.startCosting(x.id, 'AICM');
      await refresh('requests', 'audit');
      toast('You are costing this model.');
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  if (!x.coster && user.role === 'costmgr') {
    return (
      <div className="note warn-note row-x" role="note" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
        <span style={{ flex: 1 }}><b>Not allocated yet.</b> You are looking at it read-only. Allocate it to the costing team, or keep it and cost it yourself.</span>
        <Link className="btn sm" to={'/requests/' + x.id}>Allocate…</Link>
        <button className="btn sm primary" disabled={busy} onClick={keep}>{busyLabel(busy, 'Keep it and start costing', 'Saving')}</button>
      </div>
    );
  }
  return <div className="note" role="note" style={{ marginBottom: 12 }}><b>Read-only.</b> {x.coster ? <>This model is allocated to {person(x.coster).name} for costing. You see their prices and versions as they work; to take it over, reallocate it from <Link to={'/requests/' + x.id}>the request</Link>.</> : 'This model is not allocated to you.'}</div>;
}
