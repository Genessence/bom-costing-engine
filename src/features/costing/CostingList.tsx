import { useNavigate } from 'react-router-dom';
import { Avatar, Loaded, person, StatusPill } from '../../components/ui';
import { quote } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { canCost, COSTABLE_STATUSES } from '../../domain/permissions';

import { useSession, useUser } from '../../state/session';
import { useLoad } from '../../state/useLoad';
import { findModel } from '../../domain/modelRegistry';

const model = findModel;
const costable = (s: string) => (COSTABLE_STATUSES as readonly string[]).includes(s);

export function CostingList() {
  const { data, refresh, ctx, mode, basisLabel } = useSession();
  const u = useUser();
  const nav = useNavigate();
  const state = useLoad(() => refresh('requests'), []);
  return (
    <Loaded state={state} text="Fetching costing queue">{() => {
      // Yours first (and, for the Costing Manager, the ones still to allocate), then the rest he follows read-only.
      const rank = (x: (typeof data.requests)[number]) => (x.coster === u.id ? 0 : !x.coster ? 1 : 2);
      const ready = data.requests.filter((x) => costable(x.status)).sort((a, b) => rank(a) - rank(b));
      // An unallocated model takes the Costing Manager to its request to allocate it, never into costing it.
      const dest = (x: (typeof data.requests)[number]) => (!x.coster && u.role === 'costmgr' && x.status !== 'SENT' ? '/requests/' + x.id : '/costing/' + x.id);
      const waiting = data.requests.filter((x) => !costable(x.status));
      return (
        <>
          <div className="page-head">
            <div className="t"><h1>Costing</h1><p>Costing opens once the R&D head approves the spec. Each quote starts from the base model's chassis cost, then adds the change points, new parts and cost-impact features on the spec.</p></div>
            <span className={'chip ' + (mode === 'aicm' ? 'mint' : 'warn')}><span className="d"></span>{basisLabel}</span>
          </div>
          <div className="panel" style={{ marginBottom: 16 }}><div className="panel-h"><h3>Ready for costing</h3></div><div className="panel-b" style={{ overflowX: 'auto' }}>
            <table className="tbl"><thead><tr><th>Request</th><th>Model</th><th>Chassis</th><th className="r">Estimate at current rates</th><th>Costing</th><th>Status</th><th></th></tr></thead><tbody>
              {ready.map((x) => { const m = model(x.model); return (
                <tr key={x.id} className="click" tabIndex={0} onClick={() => nav(dest(x))} onKeyDown={(e) => { if (e.key === 'Enter') nav(dest(x)); }}>
                  <td><b>{x.id}</b></td><td>{m.name}</td><td><span className="chip">{m.idu}</span> <span className="chip">{m.odu}</span></td>
                  <td className="r num">{fmt.inr(quote(x, ctx).total)}</td>
                  <td>{x.coster ? <><Avatar id={x.coster} size={22} /> <span className="small">{x.coster === u.id ? 'You' : person(x.coster).name}</span></> : x.status === 'SENT' ? <span className="muted small">—</span> : <span className="chip warn">To allocate</span>}</td>
                  <td><StatusPill s={x.status} /></td>
                  <td className="r"><span className={'btn sm ' + (canCost(u, x) || (!x.coster && u.role === 'costmgr') ? 'primary' : 'ghost')}>{canCost(u, x) ? 'Open workbench' : !x.coster && u.role === 'costmgr' && x.status !== 'SENT' ? 'Allocate' : 'View (read-only)'}</span></td>
                </tr>); })}
            </tbody></table>
          </div></div>
          <div className="panel"><div className="panel-h"><h3>Not yet approved</h3><span className="chip">{waiting.length}</span></div><div className="panel-b" style={{ overflowX: 'auto' }}>
            <table className="tbl"><tbody>
              {waiting.map((x) => (
                <tr key={x.id}><td><b>{x.id}</b></td><td>{model(x.model).name}</td><td><StatusPill s={x.status} /></td><td className="r small muted">Opens after lead approval</td></tr>
              ))}
            </tbody></table>
          </div></div>
        </>
      );
    }}</Loaded>
  );
}
