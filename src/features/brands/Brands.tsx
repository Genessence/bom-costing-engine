/* Brands: brand cards → the brand's models → each model's approved specs (newest first) → revisions with compare
   and remarks. Specs open read-only in the Excel or Form view. Quote totals are Costing only (the API drops them). */
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../../api';
import { BrandDot, Loaded, person } from '../../components/ui';
import { fmt } from '../../domain/format';
import { MODELS, STATUS } from '../../domain/seed';
import type { ApprovedSpec, BrandSummary } from '../../domain/types';
import { useUser } from '../../state/session';
import { canRemark } from '../../domain/permissions';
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

function ModelSpecs({ brand, modelId }: { brand: string; modelId: string }) {
  const u = useUser();
  const nav = useNavigate();
  const [specs, setSpecs] = useState<ApprovedSpec[]>([]);
  const [open, setOpen] = useState<string | null>(null);
  const state = useLoad(async () => { const s = await api.brandSpecs(modelId); setSpecs(s); setOpen((o) => o ?? s[0]?.rm ?? null); }, [modelId]);
  const m = MODELS.find((x) => x.id === modelId);
  const costing = u.role === 'costing';
  return (
    <Loaded state={state} text="Loading approved specs">{() => (
      <>
        <div className="page-head"><div className="t">
          <div className="crumbs"><Link to="/brands">Brands</Link> / <Link to={'/brands/' + encodeURIComponent(brand)}>{brand}</Link> / {m?.code ?? modelId}</div>
          <h1>{m?.name ?? modelId}</h1>
          <p>Approved specs for {m?.code}, newest first. Each one opens read-only in the Excel or Form view; revisions can be compared and remarks added.</p>
        </div><span className="chip">{specs.length} approved</span></div>
        {specs.length ? (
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
                        <Link className="btn sm primary" to={'/spec/' + s.rm + '?from=brands&view=excel'}>Open in Excel view</Link>
                        <Link className="btn sm" to={'/spec/' + s.rm + '?from=brands&view=form'}>Open in Form view</Link>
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
      </>
    )}</Loaded>
  );
}
