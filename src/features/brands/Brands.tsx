/* Brands: brand cards → the brand's models → each model's approved specs (newest first) → revisions with compare
   and remarks. Specs open read-only in the spec sheet. Quote totals are Costing only (the API drops them). */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { BrandDot, Loaded, person } from '../../components/ui';
import { fmt } from '../../domain/format';
import { STATUS } from '../../domain/seed';
import { findModel } from '../../domain/modelRegistry';
import { pickedKeys } from '../../domain/similar';
import { SimilarTable } from '../../components/SimilarTable';
import { ActivityPanel } from '../../components/ActivityFeed';
import { useUiState } from '../../state/uiMemory';
import type { ApprovedSpec, BrandSummary, SimilarHit } from '../../domain/types';
import { useSession, useUser } from '../../state/session';
import { canRemark, isCosting } from '../../domain/permissions';
import { useLoad } from '../../state/useLoad';
import { RemarksPanel, RevisionsPanel } from '../spec/SpecSide';

export function Brands() {
  const { brand, modelId } = useParams();
  if (brand && modelId) return <ModelSpecs brand={decodeURIComponent(brand)} modelId={modelId} />;
  return <BrandList brand={brand ? decodeURIComponent(brand) : undefined} />;
}

function BrandList({ brand }: { brand?: string }) {
  const [list, setList] = useState<BrandSummary[]>([]);
  const state = useLoad(async () => setList(await api.brands()), []);
  return (
    <Loaded state={state} text="Loading brands">{() => {
      const b = brand ? list.find((x) => x.brand === brand) : undefined;
      if (brand && !b) return <div className="empty">No brand called {brand}. <Link to="/brands">All brands</Link></div>;
      return (
        <>
          <div className="page-head"><div className="t">
            {b ? <div className="crumbs"><Link to="/brands">Brands</Link> / {b.brand}</div> : null}
            <h1>{b ? b.brand : 'Brands'}</h1>
            <p>{b ? 'Models for ' + b.brand + ' and how many approved specs each has. Open a model for its approved specs, revisions and remarks.' : 'Every customer brand, its models and their approved specs. Open a brand to see its models.'}</p>
          </div>{b ? <span className="chip">{b.approved} approved spec{b.approved === 1 ? '' : 's'}</span> : null}</div>
          {b ? <RecentSimilar brand={b.brand} /> : null}
          {b ? (
            <div className="brand-grid">
              {b.models.map((m) => (
                <Link key={m.id} to={'/brands/' + encodeURIComponent(b.brand) + '/' + m.id} className="brand-card">
                  <b>{m.code}</b><span className="sub small">{m.name}</span>
                  <span className="small muted">{m.series}</span>
                  <span className="row-x small" style={{ marginTop: 'auto' }}><span className={'chip ' + (m.approved ? 'dark' : '')}>{m.approved} approved</span><span className="spacer"></span>{m.latest ? <span className="muted">Latest {m.latest.slice(0, 10)}</span> : <span className="muted">None yet</span>}</span>
                </Link>
              ))}
            </div>
          ) : (
            <div className="brand-grid">
              {list.map((x) => (
                <Link key={x.brand} to={'/brands/' + encodeURIComponent(x.brand)} className="brand-card">
                  <span className="brand-name"><BrandDot b={x.brand} /></span>
                  <span className="small sub">{x.models.length} model{x.models.length === 1 ? '' : 's'}: {x.models.map((m) => m.code).join(', ')}</span>
                  <span className="row-x small" style={{ marginTop: 'auto' }}><span className={'chip ' + (x.approved ? 'dark' : '')}>{x.approved} approved spec{x.approved === 1 ? '' : 's'}</span></span>
                </Link>
              ))}
            </div>
          )}
        </>
      );
    }}</Loaded>
  );
}

/** "Recently costed similar models": other models costed most recently that share this brand model's criteria. */
function RecentSimilar({ brand }: { brand: string }) {
  const { data } = useSession();
  const mine = data.catalog.filter((m) => m.brand === brand);
  const [pick, setPick] = useState(mine[0]?.id ?? '');
  const [hits, setHits] = useState<SimilarHit[]>([]);
  const m = mine.find((x) => x.id === pick);
  const state = useLoad(async () => { setHits(m ? await api.similarModels(m.criteria, { exclude: m.id, costedOnly: true }) : []); }, [pick]);
  if (!mine.length) return null;
  const keys = pickedKeys(m?.criteria ?? {});
  return (
    <div className="panel" style={{ marginBottom: 16 }}><div className="panel-h"><h3>Recently costed similar models</h3>
      <label className="sr-only" htmlFor="rs-pick">Compare with</label>
      <select id="rs-pick" className="sel" style={{ maxWidth: 260 }} value={pick} onChange={(e) => setPick(e.target.value)}>{mine.map((x) => <option key={x.id} value={x.id}>Like {x.code}</option>)}</select></div>
      <div className="panel-b"><p className="small sub" style={{ marginTop: 0 }}>Models of any brand that have a costing, scored on {m?.code}'s criteria (same scoring as "Find similar"), best match first.</p>
        <Loaded state={state} text="Scoring models">{() => hits.length
          ? <SimilarTable hits={hits} keys={keys} caption={'Costed models similar to ' + (m?.code ?? '')} linkTo={(h) => '/brands/' + encodeURIComponent(h.brand) + '/' + h.id} />
          : <div className="empty">No costed model shares these criteria yet.</div>}</Loaded></div></div>
  );
}

function ModelSpecs({ brand, modelId }: { brand: string; modelId: string }) {
  const u = useUser();
  const nav = useNavigate();
  const [specs, setSpecs] = useState<ApprovedSpec[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const state = useLoad(async () => { const s = await api.brandSpecs(modelId); setSpecs(s); setOpen((o) => o ?? s[0]?.rm ?? null); }, [modelId]);
  const m = findModel(modelId);
  const costing = isCosting(u.role);
  const [tab, setTab] = useUiState<'specs' | 'activity'>('brandTab', () => 'specs');
  const latest = specs[0]?.request;
  return (
    <Loaded state={state} text="Loading approved specs">{() => (
      <>
        <div className="page-head"><div className="t">
          <div className="crumbs"><Link to="/brands">Brands</Link> / <Link to={'/brands/' + encodeURIComponent(brand)}>{brand}</Link> / {m?.code ?? modelId}</div>
          <h1>{m?.name ?? modelId}</h1>
          <p>Approved specs for {m?.code}, newest first. Each one opens read-only in the spec sheet; revisions can be compared and remarks added.</p>
        </div><div className="row-x"><span className="chip">{specs.length} approved</span>
          {latest?.final ? <span className="chip final">Customer approved: v{latest.final.v}, {latest.final.t.slice(0, 10)}</span> : null}
          {latest?.shared?.length ? <span className="chip share">Last shared {latest.shared[latest.shared.length - 1].t.slice(0, 10)}</span> : null}</div></div>
        <div className="seg" role="tablist" aria-label="Model sections" style={{ marginBottom: 12 }}>
          <button role="tab" id="bt-specs" aria-selected={tab === 'specs'} aria-controls="bp" className={tab === 'specs' ? 'on' : ''} onClick={() => setTab('specs')}>Approved specs</button>
          <button role="tab" id="bt-act" aria-selected={tab === 'activity'} aria-controls="bp" className={tab === 'activity' ? 'on' : ''} onClick={() => setTab('activity')}>Activity</button>
        </div>
        <div id="bp" role="tabpanel" aria-labelledby={tab === 'specs' ? 'bt-specs' : 'bt-act'}>
        {tab === 'activity' ? <ActivityPanel filter={{ model: modelId }} title={'Activity for ' + (m?.code ?? modelId)} /> : specs.length ? (
          <div className="grid" style={{ gap: 12 }}>
            {specs.map((s, i) => {
              const isOpen = open === s.rm;
              const r = s.request;
              return (
                <div key={s.rm} className="panel">
                  <h3 className="acc-h"><button className="panel-h spec-acc" aria-expanded={isOpen} aria-controls={'acc-' + s.rm} onClick={() => setOpen(isOpen ? null : s.rm)}>
                    <b>{s.group}</b>{i === 0 ? <span className="chip dark">Latest</span> : null}
                    <span className="small muted">Approved {s.approvedOn.slice(0, 10)} by {person(s.approvedBy).name}{s.engineer ? ', spec by ' + person(s.engineer).name : ''}</span>
                    <span className="spacer"></span>
                    <span className="chip">Rev {r.revisions.length}</span>
                    <span className="chip">{STATUS[s.status].label}</span>
                    {costing && s.quote ? <span className="chip warn">v{s.quote.v} {fmt.inr(s.quote.total)}</span> : null}
                    <span aria-hidden="true">{isOpen ? '▾' : '▸'}</span>
                  </button></h3>
                  {isOpen ? (
                    <div className="panel-b" id={'acc-' + s.rm}>
                      <div className="row-x" style={{ marginBottom: 12, flexWrap: 'wrap' }}>
                        <Link className="btn sm primary" to={'/spec/' + s.rm + '?from=brands'}>Open spec sheet</Link>
                        {costing && s.quote ? <span className="small muted">Quoted v{s.quote.v} at {fmt.inr(s.quote.total)} per set for {s.quote.quarter}{s.quote.sentTo ? ', sent to ' + s.quote.sentTo : ''} (Costing only)</span> : null}
                      </div>
                      <div className="grid g2" style={{ alignItems: 'start' }}>
                        <RevisionsPanel x={r} />
                        <RemarksPanel x={r} selKey={undefined} canPost={canRemark(u, r)} costing={costing} onJump={(k) => nav('/spec/' + s.rm + '?from=brands&cell=' + encodeURIComponent(k))}
                          onPosted={(nr) => setSpecs((l) => l.map((q) => (q.rm === nr.id ? { ...q, request: nr } : q)))} />
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        ) : <div className="empty">No approved specs for this model yet.</div>}
        </div>
      </>
    )}</Loaded>
  );
}
