import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar, BrandDot, Loaded, StatusPill } from '../../components/ui';
import { queueFor } from '../../domain/permissions';
import { groupRequests } from '../../domain/requests';
import { isChanged } from '../../domain/revisions';
import { MODELS } from '../../domain/seed';
import { useSession, useUser } from '../../state/session';
import { useUiState } from '../../state/uiMemory';
import { useLoad } from '../../state/useLoad';
import { NewRequestDrawer } from './NewRequestDrawer';

type Filter = 'all' | 'mine' | 'open' | 'sent';
const model = (id: string) => MODELS.find((m) => m.id === id)!;

export function RequestList() {
  const u = useUser();
  const { data, refresh } = useSession();
  const nav = useNavigate();
  const [f, setF] = useUiState<Filter>('reqFilter', () => 'all');
  const [drawer, setDrawer] = useState(false);
  const state = useLoad(() => refresh('requests'), []);
  const canLog = ['kam', 'costing', 'lead'].includes(u.role);

  return (
    <Loaded state={state} text="Fetching requests">{() => {
      const groups = groupRequests(data.requests);
      const list = groups.filter((g) => f === 'all' || (f === 'mine' && g.models.some((x) => queueFor(u, x))) || (f === 'open' && g.models.some((x) => x.status !== 'SENT')) || (f === 'sent' && g.models.every((x) => x.status === 'SENT')));
      return (
        <>
          <div className="page-head">
            <div className="t"><h1>Customer requests</h1><p>Every spec request from a brand, from the moment it is logged to the priced sheet that goes back. A request can carry several models; each one has its own spec, approval and costing. The KAM routes it to an R&amp;D head, the head allocates each model, R&amp;D fills the spec, the head approves, Costing prices it.</p></div>
            {canLog ? <button className="btn primary" onClick={() => setDrawer(true)}>Log a customer request</button> : null}
          </div>
          <div className="row-x" style={{ marginBottom: 12 }}>
            <div className="seg" role="group" aria-label="Filter requests">
              {([['all', 'All'], ['mine', 'Needs my action'], ['open', 'Open'], ['sent', 'Sent']] as [Filter, string][]).map(([k, l]) => (
                <button key={k} className={f === k ? 'on' : ''} aria-pressed={f === k} onClick={() => setF(k)}>{l}</button>
              ))}
            </div>
            <span className="spacer"></span><span className="small muted">{list.length} of {groups.length}</span>
          </div>
          <div className="panel"><div className="panel-b" style={{ paddingTop: 6, overflowX: 'auto' }}>
            <table className="tbl"><thead><tr><th>Request</th><th>Models</th><th>Received</th><th>R&amp;D head</th><th>R&amp;D</th><th>Status</th><th className="r">Due</th></tr></thead><tbody>
              {list.map((g) => { const x = g.models[0], m = model(x.model), eng = [...new Set(g.models.map((r) => r.assignee).filter(Boolean))] as string[]; return (
                <tr key={g.id} className="click" tabIndex={0} onClick={() => nav('/requests/' + g.id)} onKeyDown={(e) => { if (e.key === 'Enter') nav('/requests/' + g.id); }}>
                  <td><b className="num">{g.id}</b>{g.models.some(isChanged) ? <span className="chip up" style={{ marginLeft: 6 }}>Changed</span> : null}<div className="small muted">{x.priority} priority</div></td>
                  <td><BrandDot b={m.brand} /><div className="small sub">{g.models.map((r) => model(r.model).code).join(', ')}</div></td>
                  <td className="small">{x.received}</td>
                  <td>{x.lead ? <Avatar id={x.lead} size={24} /> : <span className="muted small">Unrouted</span>}</td>
                  <td>{eng.length ? eng.map((e) => <Avatar key={e} id={e} size={24} />) : <span className="muted small">—</span>}</td>
                  <td>{g.total > 1 ? <><span className={'chip ' + (g.approved === g.total ? 'mint' : '')}>{g.rollup}</span><div style={{ marginTop: 4 }}><StatusPill s={g.status} /></div></> : <StatusPill s={x.status} />}</td>
                  <td className="r small">{x.due}</td>
                </tr>); })}
            </tbody></table>
          </div></div>
          {drawer ? <NewRequestDrawer onClose={() => setDrawer(false)} /> : null}
        </>
      );
    }}</Loaded>
  );
}
