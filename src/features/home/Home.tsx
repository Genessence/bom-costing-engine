import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, BrandDot, Loaded, person, StatusPill } from '../../components/ui';
import { LineChart } from '../../components/charts/LineChart';
import { quoteModel } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { can, isCosting, needsCostingOwner, queueFor, queueForGroup } from '../../domain/permissions';
import { COSTING_TEAM } from '../../domain/seed';
import type { Request } from '../../domain/types';
import { COLORS, COMMODITIES, MODELS } from '../../domain/seed';
import type { RoleId, Status } from '../../domain/types';
import { useSession, useUser } from '../../state/session';
import { useLoad } from '../../state/useLoad';
import { NewRequestDrawer } from '../requests/NewRequestDrawer';
import { findModel } from '../../domain/modelRegistry';

const GREET: Record<RoleId, string> = {
  kam: 'Requests you logged and what has gone back to brands.',
  lead: 'Allocate new requests and clear specs waiting for your approval.',
  rnd: 'Spec sheets assigned to you.',
  costmgr: 'Approved specs to allocate to the costing team, the team\'s workload, and the models you keep yourself.',
  costing: 'Models the Costing Manager allocated to you, and commodity moves that change your quotes.',
  admin: 'Users, access and the audit trail.',
};
const STAGES: [string, Status[]][] = [['Logged', ['NEW']], ['With R&D', ['AWAITING', 'ALLOCATED', 'RND', 'RETURNED', 'REOPENED']], ['Awaiting approval', ['SUBMITTED']], ['Approved', ['APPROVED']], ['Costing', ['COSTING']], ['Ready to send', ['COSTED']], ['Sent', ['SENT']]];
const model = findModel;

export function Home() {
  const u = useUser();
  const { data, ctx, mode, refresh } = useSession();
  const nav = useNavigate();
  const [drawer, setDrawer] = useState(false);
  const state = useLoad(() => refresh('requests', 'groups', 'audit'), []);
  const canLog = can(u.role, 'request:create');

  return (
    <Loaded state={state} text="Loading your workspace">{() => {
      const reqs = data.requests;
      const mine = reqs.filter((r) => queueFor(u, r));
      // Customer requests with no models yet: the head allocates them, the engineer adds the models.
      const empty = data.groups.filter((g) => !reqs.some((r) => r.group === g.id));
      const mineG = empty.filter((g) => queueForGroup(u, g));
      const stageOf = (st: Status[]) => reqs.filter((x) => st.includes(x.status)).length + empty.filter((g) => st.includes(g.status === 'AWAITING' ? 'AWAITING' : 'NEW')).length;
      const cu = COMMODITIES.find((c) => c.code === 'CU')!;
      const rows = isCosting(u.role)
        ? MODELS.map((m) => { const c = quoteModel(m, ctx); return { m, total: c.total, cuShare: c.byMat.CU / c.material }; }).sort((a, b) => b.cuShare - a.cuShare)
        : [];
      return (
        <>
          <div className="page-head">
            <div className="t"><div className="crumbs">Wednesday, 11 November 2026</div><h1>Good morning, {u.name.split(' ')[0]}</h1><p>{GREET[u.role]}</p></div>
            {canLog ? <button className="btn primary" onClick={() => setDrawer(true)}>Log a customer request</button> : null}
          </div>
          <div className="panel" style={{ padding: 4, marginBottom: 16 }}>
            <div className="pipe">
              {STAGES.map(([l, s]) => (
                <div key={l} className={'stg ' + (s.some((x) => mine.find((m) => m.status === x) || mineG.find((g) => (g.status === 'AWAITING' ? 'AWAITING' : 'NEW') === x)) ? 'hot' : '')}>
                  <b className="num">{stageOf(s)}</b><span>{l}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="grid g-main">
            <div className="grid" style={{ alignContent: 'start' }}>
              <div className="panel">
                <div className="panel-h"><h3>Needs your action</h3><span className={'chip ' + (mine.length + mineG.length ? 'warn' : 'mint')}>{mine.length + mineG.length} open</span></div>
                <div className="panel-b">
                  {mine.length + mineG.length ? (
                    <table className="tbl"><tbody>
                      {mineG.map((g) => (
                        <tr key={g.id} className="click" tabIndex={0} onClick={() => nav('/requests/' + g.id)} onKeyDown={(e) => { if (e.key === 'Enter') nav('/requests/' + g.id); }}>
                          <td style={{ width: 120 }}><b className="num">{g.id}</b></td>
                          <td>{g.brand}<div className="small muted">{g.status === 'NEW' ? 'Allocate to an engineer' : 'Add the models'}{g.attachment ? ' · 📎 spec attached' : ''}</div></td>
                          <td><StatusPill s={g.status === 'AWAITING' ? 'AWAITING' : 'NEW'} /></td>
                          <td className="r small muted">Due {g.due}</td>
                        </tr>))}
                      {mine.map((x) => { const m = model(x.model); return (
                        <tr key={x.id} className="click" tabIndex={0} onClick={() => nav('/requests/' + x.id)} onKeyDown={(e) => { if (e.key === 'Enter') nav('/requests/' + x.id); }}>
                          <td style={{ width: 120 }}><b className="num">{x.id}</b></td>
                          <td>{m.name}<div className="small muted">{u.role === 'costmgr' && !x.coster ? 'Allocate to the costing team, or keep it' : x.via}</div></td>
                          <td><StatusPill s={x.status} /></td>
                          <td className="r small muted">Due {x.due}</td>
                        </tr>); })}
                    </tbody></table>
                  ) : <div className="empty">Nothing waiting on you. New requests appear here as soon as they are logged.</div>}
                </div>
              </div>
              {u.role === 'costmgr' ? <CostingWorkload reqs={reqs} /> : null}
              {isCosting(u.role) ? (
                <div className="panel">
                  <div className="panel-h"><h3>Copper exposure by model</h3><span className="chip">{mode === 'aicm' ? 'AICM, Q3 avg' : 'Manual rates'}</span></div>
                  <div className="panel-b">
                    <table className="tbl"><thead><tr><th>Model</th><th className="r">Cost per set</th><th>Copper share of material</th></tr></thead><tbody>
                      {rows.map((x) => (
                        <tr key={x.m.id} className="click" tabIndex={0} onClick={() => nav('/library/' + x.m.id)} onKeyDown={(e) => { if (e.key === 'Enter') nav('/library/' + x.m.id); }}>
                          <td><BrandDot b={x.m.brand} /> <span className="muted small">{x.m.tr} TR, {x.m.star}★</span></td>
                          <td className="r num">{fmt.inr(x.total)}</td>
                          <td style={{ width: '42%' }}><div className="row-x"><div className="bar-track" style={{ flex: 1 }}><i style={{ width: (x.cuShare * 100 * 2.2).toFixed(0) + '%', background: 'var(--cu)' }}></i></div><span className="num small" style={{ width: 44, textAlign: 'right' }}>{(x.cuShare * 100).toFixed(1)}%</span></div></td>
                        </tr>
                      ))}
                    </tbody></table>
                  </div>
                </div>
              ) : null}
            </div>
            <div className="grid" style={{ alignContent: 'start' }}>
              <div className="panel">
                <div className="panel-h"><h3>LME copper, quarterly average</h3><span className="chip mint"><span className="d"></span>AICM</span></div>
                <div className="panel-b">
                  <LineChart series={[{ name: 'Copper USD/MT', values: [cu.q1, cu.q2, cu.q3, cu.cur], color: COLORS.CU }]} labels={['Q1 avg', 'Q2 avg', 'Q3 avg', 'Spot 06 Nov']} h={190} label="LME copper quarterly average" mark={[2]} />
                  <p className="small sub" style={{ margin: '8px 0 0' }}>Next-quarter quotes use the last quarter's average: <b className="num">{fmt.n(cu.q3, 2)}</b> USD/MT, {fmt.pct((cu.q3 - cu.q2) / cu.q2)} on Q2.</p>
                </div>
              </div>
              <div className="panel">
                <div className="panel-h"><h3>Recent activity</h3></div>
                <div className="panel-b"><ul className="tl">
                  {data.audit.slice(0, 6).map((a, i) => (
                    <li key={i}><span className="b"></span><div><Avatar id={a.who} size={20} /> <b>{person(a.who).name}</b> {a.a.charAt(0).toLowerCase() + a.a.slice(1)}</div><div className="w">{a.obj}, {a.t}</div></li>
                  ))}
                </ul></div>
              </div>
            </div>
          </div>
          {drawer ? <NewRequestDrawer onClose={() => setDrawer(false)} /> : null}
        </>
      );
    }}</Loaded>
  );
}

/** Costing Manager: who in the costing team holds what (open models only), and what is still to allocate. */
function CostingWorkload({ reqs }: { reqs: Request[] }) {
  const nav = useNavigate();
  const open = reqs.filter((r) => ['APPROVED', 'COSTING', 'COSTED'].includes(r.status));
  const toAllocate = open.filter(needsCostingOwner).length;
  const of = (id: string, st: Status) => open.filter((r) => r.coster === id && r.status === st).length;
  return (
    <div className="panel">
      <div className="panel-h"><h3>Costing team workload</h3>{toAllocate ? <Link className="chip warn" to="/requests?f=alloc">{toAllocate} to allocate</Link> : <span className="chip mint">0 to allocate</span>}</div>
      <div className="panel-b" style={{ overflowX: 'auto' }}>
        <table className="tbl"><thead><tr><th>Person</th><th className="r">Not started</th><th className="r">Costing</th><th className="r">Ready to send</th><th className="r">Sent</th></tr></thead><tbody>
          {COSTING_TEAM.map((id) => (
            <tr key={id} className="click" tabIndex={0} onClick={() => nav('/requests?coster=' + id)} onKeyDown={(e) => { if (e.key === 'Enter') nav('/requests?coster=' + id); }}>
              <td><Avatar id={id} size={22} /> {person(id).name}<div className="small muted">{person(id).title}</div></td>
              <td className="r num">{of(id, 'APPROVED')}</td><td className="r num">{of(id, 'COSTING')}</td><td className="r num">{of(id, 'COSTED')}</td>
              <td className="r num muted">{reqs.filter((r) => r.coster === id && r.status === 'SENT').length}</td>
            </tr>))}
        </tbody></table>
        <p className="small sub" style={{ margin: '8px 0 0' }}>You see every request. Models allocated to someone else are read-only for you; reallocate one from its request page to take it over.</p>
      </div>
    </div>
  );
}
