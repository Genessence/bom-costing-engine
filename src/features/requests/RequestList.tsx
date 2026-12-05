import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Avatar, BrandDot, Loaded, person, StatusPill } from '../../components/ui';
import { can, needsCostingOwner, queueFor, queueForGroup, seesCosts } from '../../domain/permissions';
import { COSTING_TEAM } from '../../domain/seed';
import { fmt } from '../../domain/format';
import type { Version } from '../../domain/types';
import { groupRequests, quoteOf, type RequestGroup } from '../../domain/requests';
import { isChanged } from '../../domain/revisions';

import { useSession, useUser } from '../../state/session';
import { useUiState } from '../../state/uiMemory';
import { useLoad } from '../../state/useLoad';
import { NewRequestDrawer } from './NewRequestDrawer';
import { findModel } from '../../domain/modelRegistry';

type Filter = 'all' | 'mine' | 'open' | 'sent' | 'alloc';
const model = findModel;

export function RequestList() {
  const u = useUser();
  const { data, refresh } = useSession();
  const nav = useNavigate();
  const [f, setF] = useUiState<Filter>('reqFilter', () => 'all');
  const [drawer, setDrawer] = useState(false);
  const costs = seesCosts(useUser().role);
  const state = useLoad(() => (costs ? refresh('requests', 'groups', 'versions') : refresh('requests', 'groups')), []);
  const canLog = can(u.role, 'request:create');
  const mgr = u.role === 'costmgr';
  // ?coster=<id>: the Costing Manager's view of one person's models (from the workload table on Home).
  const [sp, setSp] = useSearchParams();
  const coster = mgr && COSTING_TEAM.includes(sp.get('coster') ?? '') ? sp.get('coster')! : null;
  const filter: Filter = sp.get('f') === 'alloc' && mgr ? 'alloc' : f === 'alloc' && !mgr ? 'all' : f;

  return (
    <Loaded state={state} text="Fetching requests">{() => {
      const groups = groupRequests(data.requests, data.groups);
      const mineG = (g: (typeof groups)[number]) => (g.info ? queueForGroup(u, g.info) : false) || g.models.some((x) => queueFor(u, x));
      const list = groups.filter((g) => (!coster || g.models.some((x) => x.coster === coster)) && (filter === 'all' || (filter === 'mine' && mineG(g)) || (filter === 'open' && (!g.models.length || g.models.some((x) => x.status !== 'SENT'))) || (filter === 'sent' && g.models.length > 0 && g.models.every((x) => x.status === 'SENT')) || (filter === 'alloc' && g.models.some(needsCostingOwner))));
      return (
        <>
          <div className="page-head">
            <div className="t"><h1>Customer requests</h1><p>Every spec request from a brand, from the moment it is logged to the priced sheet that goes back. The KAM logs what the customer asked for and routes it to an R&amp;D head; the head allocates it to an engineer, who adds the models. Each model has its own spec, approval and costing: R&amp;D fills the spec, the head approves, Costing prices it.</p></div>
            {canLog ? <button className="btn primary" onClick={() => setDrawer(true)}>Log a customer request</button> : null}
          </div>
          <div className="row-x" style={{ marginBottom: 12 }}>
            <div className="seg" role="group" aria-label="Filter requests">
              {([['all', 'All'], ['mine', 'Needs my action'], ...(mgr ? [['alloc', 'To allocate']] : []), ['open', 'Open'], ['sent', 'Sent']] as [Filter, string][]).map(([k, l]) => (
                <button key={k} className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => { setF(k); if (sp.get('f')) setSp((p) => { const n = new URLSearchParams(p); n.delete('f'); return n; }); }}>{l}</button>
              ))}
            </div>
            {coster ? <span className="chip">Costing: {person(coster).name} <button className="icon-btn" style={{ marginLeft: 4 }} aria-label={'Show everyone, not only ' + person(coster).name} onClick={() => setSp((p) => { const n = new URLSearchParams(p); n.delete('coster'); return n; })}>×</button></span> : null}
            <span className="spacer"></span><span className="small muted">{list.length} of {groups.length}</span>
          </div>
          <div className="panel"><div className="panel-b" style={{ paddingTop: 6, overflowX: 'auto' }}>
            <table className="tbl"><thead><tr><th>Request</th><th>Models</th><th>Received</th><th>R&amp;D head</th><th>R&amp;D</th><th>Status</th>{costs ? <th>Costing</th> : null}{costs ? <th className="r">Total price</th> : null}<th className="r">Due</th></tr></thead><tbody>
              {list.map((g) => { const x = g.models[0], gi = g.info, brand = gi?.brand ?? model(x.model).brand;
                const eng = [...new Set([gi?.assignee, ...g.models.map((r) => r.assignee)].filter(Boolean))] as string[];
                const lead = gi?.lead ?? x?.lead, pri = gi?.priority ?? x.priority, due = gi?.due ?? x.due, received = gi?.received ?? x.received; return (
                <tr key={g.id} className="click" tabIndex={0} onClick={() => nav('/requests/' + g.id)} onKeyDown={(e) => { if (e.key === 'Enter') nav('/requests/' + g.id); }}>
                  <td><b className="num">{g.id}</b>{g.models.some(isChanged) ? <span className="chip up" style={{ marginLeft: 6 }}>Changed</span> : null}<div className="small muted">{pri} priority{gi?.attachment ? ' · 📎' : ''}</div></td>
                  <td><BrandDot b={brand} /><div className="small sub">{g.models.length ? g.models.map((r) => model(r.model).code).join(', ') : <span className="muted">No models yet</span>}</div></td>
                  <td className="small">{received}</td>
                  <td>{lead ? <Avatar id={lead} size={24} /> : <span className="muted small">Unrouted</span>}</td>
                  <td>{eng.length ? eng.map((e) => <Avatar key={e} id={e} size={24} />) : <span className="muted small">—</span>}</td>
                  <td>{g.total > 1 ? <><span className={'chip ' + (g.approved === g.total ? 'mint' : '')}>{g.rollup}</span><div style={{ marginTop: 4 }}><StatusPill s={g.status} /></div></> : <StatusPill s={x?.status ?? g.status} />}</td>
                  {costs ? <td><CosterCell g={g} /></td> : null}
                  {costs ? <td className="r"><QuoteCell g={g} versions={data.versions} /></td> : null}
                  <td className="r small">{due}</td>
                </tr>); })}
            </tbody></table>
            {!list.length ? <div className="empty">{filter === 'alloc' ? 'Nothing to allocate: every approved model has someone costing it.' : coster ? 'No requests with ' + person(coster).name + ' for this filter.' : 'No requests for this filter.'}</div> : null}
          </div></div>
          {drawer ? <NewRequestDrawer onClose={() => setDrawer(false)} /> : null}
        </>
      );
    }}</Loaded>
  );
}

/** Total price per set at a glance (Costing only; the API never sends versions to other roles). */
function QuoteCell({ g, versions }: { g: RequestGroup; versions: Version[] }) {
  const qs = g.models.map((r) => ({ r, q: quoteOf(versions, r) })).filter((x) => x.q);
  if (!qs.length) return <span className="muted small">Not costed</span>;
  return <>{qs.map(({ r, q }) => (
    <div key={r.id} className="num" title={(q!.earlier ? 'Last quote for this model, from an earlier request' : 'Saved on this request') + ', ' + q!.on}>
      {g.models.length > 1 ? <span className="small muted">M{r.n} </span> : null}<b>{fmt.inr(q!.total)}</b>
      <div className="small muted">v{q!.v}{q!.final ? ' · final' : ''}{q!.earlier ? ' · earlier quote' : ''}</div></div>))}</>;
}

/** Who in Costing holds each model; "To allocate" while an approved model waits for the Costing Manager. */
function CosterCell({ g }: { g: RequestGroup }) {
  const ids = [...new Set(g.models.map((r) => r.coster).filter(Boolean))] as string[];
  const waiting = g.models.filter(needsCostingOwner).length;
  if (!ids.length && !waiting) return <span className="muted small">—</span>;
  return <>{ids.map((e) => <Avatar key={e} id={e} size={24} />)}{waiting ? <div><span className="chip warn">{waiting > 1 ? waiting + ' to allocate' : 'To allocate'}</span></div> : null}</>;
}
