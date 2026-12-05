import { useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { Avatar, BrandDot, busyLabel, Loaded, person, StatusPill } from '../../components/ui';
import { specLabel, validateSpec } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { canCost, canOpen, isHeadOf, needsCostingOwner } from '../../domain/permissions';
import { quoteOf, groupRequests, requestOfVersion, type RequestGroup } from '../../domain/requests';
import { isChanged } from '../../domain/revisions';
import { COSTING_TEAM, IDU_CHASSIS, ODU_CHASSIS, TEAMS } from '../../domain/seed';
import type { CustomerRequest, Request } from '../../domain/types';
import { downloadAttachment, sizeText } from '../../lib/files';
import { AddModelsDrawer } from './AddModels';
import { ReopenPanel } from './Reopen';
import { seesCosts } from '../../domain/permissions';
import { ActivityPanel } from '../../components/ActivityFeed';
import { useUiState } from '../../state/uiMemory';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useLoad } from '../../state/useLoad';
import { Flow } from './Flow';
import { findModel } from '../../domain/modelRegistry';

const model = findModel;

export function RequestDetail() {
  const { id = '' } = useParams();
  const { data, refresh } = useSession();
  const costing = seesCosts(useUser().role);
  const state = useLoad(() => (costing ? refresh('requests', 'groups', 'catalog', 'versions') : refresh('requests', 'groups', 'catalog')), [id]);
  return (
    <Loaded state={state} text="Opening request">{() => {
      // The route takes a request id (REQ-2611-025) or a request-model id (REQ-2611-025-M2).
      const rm = data.requests.find((r) => r.id === id);
      const g = groupRequests(data.requests, data.groups).find((q) => q.id === (rm ? rm.group : id));
      if (!g) return <div className="empty">Request not found.</div>;
      return <Group g={g} pick={rm?.id} />;
    }}</Loaded>
  );
}

function Group({ g, pick }: { g: RequestGroup; pick?: string }) {
  const u = useUser();
  const { refresh } = useSession();
  const nav = useNavigate();
  const [sp, setSp] = useSearchParams();
  const [adding, setAdding] = useState(false);
  const sel = g.models.find((m) => m.id === (sp.get('m') ?? pick)) ?? g.models[0];
  const first = g.models[0], multi = g.models.length > 1, info = g.info;
  const brand = info?.brand ?? (first ? model(first.model).brand : '');
  const canAdd = !!info && u.role === 'rnd' && info.assignee === u.id && info.status !== 'NEW';
  const choose = (rid: string) => setSp((p) => { const n = new URLSearchParams(p); n.set('m', rid); return n; }, { replace: true });
  const onKey = (e: KeyboardEvent, i: number) => {
    const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!k) return;
    e.preventDefault();
    const nx = g.models[(i + k + g.models.length) % g.models.length];
    choose(nx.id);
    document.getElementById('rmtab-' + nx.id)?.focus();
  };
  const title = !first ? brand + ', new request' : multi ? brand + ', ' + g.models.length + ' models' : model(first.model).name;
  return (
    <>
      <div className="page-head">
        <div className="t"><div className="crumbs"><Link to="/requests">Requests</Link> / {g.id}</div>
          <h1>{title}</h1><p>{info?.summary ?? first?.note}</p></div>
        <div className="row-x">{multi || !first ? <span className={'chip ' + (g.total && g.approved === g.total ? 'mint' : 'warn')}>{g.rollup}</span> : <StatusPill s={first.status} />}
          <span className="chip">{info?.priority ?? first?.priority} priority</span>{g.models.some(isChanged) ? <span className="chip up">Changed</span> : null}
          {canAdd && first ? <button className="btn" onClick={() => setAdding(true)}>Add models</button> : null}</div>
      </div>
      {info ? <GroupPanel g={g} info={info} onAdd={() => setAdding(true)} /> : null}
      {multi ? (
        <div className="rm-tabs" role="tablist" aria-label="Models on this request">
          {g.models.map((r, i) => { const m = model(r.model), on = r.id === sel.id; return (
            <button key={r.id} id={'rmtab-' + r.id} role="tab" aria-selected={on} aria-controls="rm-panel" tabIndex={on ? 0 : -1}
              className={'rm-tab ' + (on ? 'on' : '')} onClick={() => choose(r.id)} onKeyDown={(e) => onKey(e, i)}>
              <span className="rm-n num">M{r.n}</span><span className="rm-t"><b>{m.code}</b><span className="small muted">{[r.spec.ton, r.spec.star].filter(Boolean).join(' ') || (m.k ? m.k + ' ' + m.star + '★' : 'New model')}</span></span>
              <StatusPill s={r.status} />
              {isChanged(r) ? <><span className="rm-dot" aria-hidden="true"></span><span className="sr-only">, changed in Rev {r.revisions[r.revisions.length - 1].n}</span></> : null}
            </button>); })}
        </div>
      ) : null}
      {sel ? (
        <div id="rm-panel" role={multi ? 'tabpanel' : undefined} aria-labelledby={multi ? 'rmtab-' + sel.id : undefined}>
          <Detail key={sel.id} x={sel} multi={multi} />
        </div>
      ) : null}
      {adding && info ? <AddModelsDrawer g={info} onClose={() => setAdding(false)} onAdded={async (made) => { setAdding(false); await refresh('requests', 'groups', 'catalog', 'audit'); nav('/requests/' + g.id + '?m=' + made[0].id); }} /> : null}
    </>
  );
}

/** The customer request as logged: allocation by the head, "Add models" for the engineer, the attachment and its own timeline. */
function GroupPanel({ g, info, onAdd }: { g: RequestGroup; info: CustomerRequest; onAdd(): void }) {
  const u = useUser();
  const { data, refresh } = useSession();
  const toast = useToast();
  const team = TEAMS.find((t) => t.head === info.lead);
  const [eng, setEng] = useState(team?.members[0] ?? '');
  const [busy, setBusy] = useState(false);
  const load = (eid: string) => data.requests.filter((q) => q.assignee === eid && ['RND', 'ALLOCATED', 'RETURNED', 'REOPENED', 'SUBMITTED'].includes(q.status)).length
    + data.groups.filter((q) => q.assignee === eid && q.status === 'AWAITING').length;
  const allocate = async () => {
    setBusy(true);
    try {
      await api.allocateRequest(info.id, eng);
      await refresh('requests', 'groups', 'audit');
      toast('Allocated to ' + person(eng).name + '. They have been notified to add the models.');
    } catch (e) { toast((e as Error).message, true); await refresh('groups'); }
    setBusy(false);
  };
  const open = async () => { try { await downloadAttachment(info.attachment!.id); } catch (e) { toast((e as Error).message, true); } };
  let action: JSX.Element | null = null;
  if (info.status === 'NEW') {
    action = u.role === 'lead' && u.id === info.lead ? (
      <div className="panel"><div className="panel-h"><h3>Allocate {info.id} to an engineer</h3><span className="chip">{team?.name} team</span></div><div className="panel-b">
        <p className="small sub" style={{ marginTop: 0 }}>The engineer adds the models from the customer's request and fills a spec sheet for each. Open load is shown so work stays balanced.</p>
        <div className="grid" style={{ gap: 8 }} role="radiogroup" aria-label="R&D engineer">
          {(team?.members ?? []).map((eid) => { const n = load(eid); return (
            <label key={eid} className="role-card" style={{ gridTemplateColumns: 'auto 34px 1fr auto', cursor: 'pointer' }}>
              <input type="radio" name="eng" value={eid} checked={eng === eid} onChange={() => setEng(eid)} />
              <Avatar id={eid} size={34} />
              <span><b>{person(eid).name}</b><div className="can">{n} open item{n === 1 ? '' : 's'}</div></span>
              <span className="chip">{n < 2 ? 'Available' : 'Busy'}</span>
            </label>); })}
        </div>
        <div className="row-x" style={{ marginTop: 12 }}><span className="spacer"></span>
          <button className="btn primary" onClick={() => void allocate()} disabled={busy || !eng}>{busyLabel(busy, 'Allocate request', 'Allocating')}</button></div>
      </div></div>
    ) : <div className="note">Routed to {person(info.lead).name} ({team?.name} team), who allocates it to an engineer.</div>;
  } else if (info.status === 'AWAITING') {
    action = u.role === 'rnd' && u.id === info.assignee ? (
      <div className="panel"><div className="panel-b row-x"><div style={{ flex: 1 }}><b>Your turn: add the models</b>
        <div className="small sub">Add each model the customer asked for (one or more). Each gets its own spec sheet, revisions and costing.</div></div>
        <button className="btn primary" onClick={onAdd}>Add models</button></div></div>
    ) : <div className="note">Allocated to {person(info.assignee).name}, who is adding the models.</div>;
  }
  return (
    <div className="grid g-main" style={{ marginBottom: g.models.length ? 16 : 0 }}>
      <div className="grid" style={{ alignContent: 'start' }}>
        {action}
        <div className="panel"><div className="panel-h"><h3>Customer request</h3>{g.models.length ? <span className="chip">{g.models.length} model{g.models.length > 1 ? 's' : ''}</span> : null}</div><div className="panel-b" style={{ overflowX: 'auto' }}><table className="tbl"><tbody>
          <tr><td className="muted">Customer / brand</td><td><BrandDot b={info.brand} /></td><td className="muted">Reply by</td><td>{info.due}</td></tr>
          <tr><td className="muted">Logged</td><td>{info.received} by {person(info.kam).name}</td><td className="muted">Priority</td><td>{info.priority}</td></tr>
          <tr><td className="muted">R&amp;D head</td><td><Avatar id={info.lead} size={22} /> {person(info.lead).name}<div className="small muted">{team?.name} team</div></td><td className="muted">R&amp;D engineer</td><td>{info.assignee ? <><Avatar id={info.assignee} size={22} /> {person(info.assignee).name}</> : '—'}</td></tr>
          <tr><td className="muted">Customer's spec sheet</td><td colSpan={3}>{info.attachment
            ? <button className="linkish" onClick={() => void open()}>📎 {info.attachment.name}</button> : <span className="muted small">None attached</span>}
            {info.attachment ? <span className="small muted"> · {sizeText(info.attachment.size)}</span> : null}</td></tr>
        </tbody></table></div></div>
      </div>
      {!g.models.length ? (
        <div className="panel"><div className="panel-h"><h3>Timeline</h3></div><div className="panel-b"><ul className="tl">
          {info.hist.slice().reverse().map((h, i) => (
            <li key={i}><span className="b"></span><div><b>{h.a}</b></div><div className="small"><Avatar id={h.who} size={18} /> {person(h.who).name}{h.n ? ', ' + h.n : ''}</div><div className="w">{h.t}</div></li>
          ))}
        </ul></div></div>
      ) : null}
    </div>
  );
}

function Detail({ x, multi }: { x: Request; multi: boolean }) {
  const u = useUser();
  const { data, refresh } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const m = model(x.model), role = u.role, me = u.id;
  const [tab, setTab] = useUiState<'overview' | 'activity'>('rmTab', () => 'overview');
  const team = TEAMS.find((t) => t.head === x.lead);
  const mine = isHeadOf(u, x);
  const [eng, setEng] = useState(team?.members[0] ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const check = validateSpec(x.spec, x.tbd, x.ref);
  const load = (eid: string) => data.requests.filter((q) => q.assignee === eid && ['RND', 'ALLOCATED', 'RETURNED', 'REOPENED', 'SUBMITTED'].includes(q.status)).length;

  const allocate = async () => {
    setBusy('allocate');
    try {
      await api.allocate(x.id, eng);
      await refresh('requests', 'groups', 'audit');
      toast('Allocated to ' + person(eng).name + '. They have been notified.');
    } catch (e) { toast((e as Error).message, true); await refresh('requests'); }
    setBusy(null);
  };
  const decide = async (ok: boolean) => {
    if (!ok && !note) { toast('Add a note so R&D knows what to change', true); noteRef.current?.focus(); return; }
    setBusy(ok ? 'approve' : 'return');
    try {
      await api.decide(x.id, ok, note);
      await refresh('requests', 'audit');
      toast(ok ? 'Spec approved and locked for costing' : 'Returned to R&D with your note');
      setNote('');
    } catch (e) { toast((e as Error).message, true); }
    setBusy(null);
  };

  let action: JSX.Element | null = null;
  if (x.status === 'NEW') {
    action = mine && !data.groups.some((q) => q.id === x.group) ? (
      <div className="panel"><div className="panel-h"><h3>Allocate {m.code} to an engineer</h3><span className="chip">{team?.name} team</span></div><div className="panel-b">
        <div className="grid" style={{ gap: 8 }} role="radiogroup" aria-label="R&D engineer">
          {(team?.members ?? []).map((eid) => { const n = load(eid); return (
            <label key={eid} className="role-card" style={{ gridTemplateColumns: 'auto 34px 1fr auto', cursor: 'pointer' }}>
              <input type="radio" name="eng" value={eid} checked={eng === eid} onChange={() => setEng(eid)} />
              <Avatar id={eid} size={34} />
              <span><b>{person(eid).name}</b><div className="can">{n} open spec{n === 1 ? '' : 's'}</div></span>
              <span className="chip">{n < 2 ? 'Available' : 'Busy'}</span>
            </label>); })}
        </div>
        <div className="row-x" style={{ marginTop: 12 }}><span className="spacer"></span>
          <button className="btn primary" onClick={allocate} disabled={!!busy}>{busyLabel(busy === 'allocate', 'Allocate model', 'Allocating')}</button></div>
      </div></div>
    ) : <div className="note">Waiting for {person(x.lead).name} to allocate the request{role === 'lead' && mine ? ' (use Allocate request above)' : ''}.</div>;
  } else if (['RND', 'ALLOCATED', 'RETURNED', 'REOPENED'].includes(x.status)) {
    action = role === 'rnd' && x.assignee === me ? (
      <div className="panel"><div className="panel-b row-x"><div style={{ flex: 1 }}><b>Your turn: fill the spec sheet</b>
        <div className="small sub">{x.status === 'RETURNED' ? 'The lead returned this spec with comments. Update and resubmit.' : 'Enter the model specification, then submit it for approval.'}</div></div>
        <button className="btn primary" onClick={() => nav('/spec/' + x.id)}>Open spec sheet</button></div></div>
    ) : <div className="note">With {person(x.assignee).name} (R&amp;D) to fill the spec sheet.</div>;
  } else if (x.status === 'SUBMITTED') {
    action = mine ? (
      <div className="panel"><div className="panel-h"><h3>Review the {m.code} spec</h3></div><div className="panel-b">
        <p className="small sub" style={{ marginTop: 0 }}>Approving locks the spec for costing. Returning sends it back to {person(x.assignee).name} with your note.</p>
        <div className="row-x small" style={{ marginBottom: 8 }}>
          <span className="chip mint">{check.counts.filled} filled</span><span className="chip warn">{check.counts.tbd} TBD</span><span className="chip warn">{check.counts.tbc} TBC</span><span className="chip">{check.counts.blank} blank</span>
          {check.warnings.length ? <span className="chip up">{check.warnings.length} warning{check.warnings.length > 1 ? 's' : ''}</span> : null}
        </div>
        {!check.canApprove ? <div className="note warn-note" role="status"><b>Approval is blocked.</b> {check.blockers.join('. ')}. Return it to R&amp;D, or open the spec sheet to see each field.</div> : null}
        <textarea className="inp" id="dec-note" ref={noteRef} rows={2} placeholder="Note for R&D (optional when approving)" aria-label="Note for R&D" value={note} onChange={(e) => setNote(e.target.value)} />
        <div className="row-x" style={{ marginTop: 10 }}>
          <button className="btn" onClick={() => nav('/spec/' + x.id)}>Open spec sheet</button><span className="spacer"></span>
          <button className="btn danger" onClick={() => decide(false)} disabled={!!busy}>{busyLabel(busy === 'return', 'Return to R&D', 'Saving')}</button>
          <button className="btn primary" onClick={() => { if (check.canApprove) void decide(true); }} disabled={!!busy} aria-disabled={!check.canApprove || undefined} aria-describedby={check.canApprove ? undefined : 'approveBlocked'}>{busyLabel(busy === 'approve', 'Approve spec', 'Saving')}</button>
          {!check.canApprove ? <span id="approveBlocked" className="sr-only">Approval is blocked until the spec is complete</span> : null}
        </div>
      </div></div>
    ) : <div className="note">Spec submitted. Waiting for {person(x.lead).name} (R&amp;D head) to approve.</div>;
  } else if (['APPROVED', 'COSTING'].includes(x.status)) {
    const own = canCost(u, x);
    action = own ? (
      <div className="panel"><div className="panel-b row-x"><div style={{ flex: 1 }}><b>Spec approved and locked</b>
        <div className="small sub">Open the costing workbench. The base model's chassis cost is pulled automatically, then the change points, new parts and features are added.</div></div>
        <button className="btn primary" onClick={() => nav('/costing/' + x.id)}>Open costing workbench</button></div></div>
    ) : role === 'costmgr' && !x.coster ? (
      <CostingOwnerPanel x={x} primary />
    ) : role === 'costmgr' ? (
      <div className="note">With {person(x.coster).name} for costing. You can follow it here and in the workbench (read-only), or reallocate it below.</div>
    ) : <div className="note">Spec approved. {x.coster ? person(x.coster).name + ' (Costing) is pricing this model.' : 'Waiting for the Costing Manager to allocate it.'}</div>;
  } else if (x.status === 'COSTED') {
    const v = data.versions.filter((q) => requestOfVersion(data.requests, q)?.id === x.id).slice(-1)[0];
    action = canCost(u, x) && v ? (
      <div className="panel"><div className="panel-b row-x"><div style={{ flex: 1 }}><b>Costed: {fmt.inr(v.total)} per set (v{v.v})</b>
        <div className="small sub">Review the customer sheet and send it from the system.</div></div>
        <button className="btn" onClick={() => nav('/costing/' + x.id)}>Re-open costing</button>
        <button className="btn primary" onClick={() => nav('/customer/' + v.id)}>Review &amp; send</button></div></div>
    ) : <div className="note">Costed. Waiting to be sent to the customer.</div>;
  } else if (x.status === 'SENT') {
    const v = data.versions.filter((q) => q.model === x.model && q.status === 'SENT').slice(-1)[0];
    action = (
      <div className="panel"><div className="panel-b row-x"><div style={{ flex: 1 }}><b>Sent to the customer</b>
        <div className="small sub">{v ? 'v' + v.v + ' went to ' + v.sentTo : ''}</div></div>
        {v && canOpen(role, 'history') ? <button className="btn" onClick={() => nav('/customer/' + v.id)}>View what was sent</button> : null}</div></div>
    );
  }

  return (
    <>
      {multi ? <h2 className="rm-h">{m.name} <span className="small muted num">{x.id}</span></h2> : null}
      <Flow st={x.status} />
      <div className="seg" role="tablist" aria-label={'Sections for ' + m.code} style={{ margin: '0 0 12px' }}>
        <button role="tab" id={'dt-ov-' + x.id} aria-selected={tab === 'overview'} aria-controls={'dp-' + x.id} className={tab === 'overview' ? 'on' : ''} onClick={() => setTab('overview')}>Overview</button>
        <button role="tab" id={'dt-act-' + x.id} aria-selected={tab === 'activity'} aria-controls={'dp-' + x.id} className={tab === 'activity' ? 'on' : ''} onClick={() => setTab('activity')}>Activity</button>
      </div>
      <div id={'dp-' + x.id} role="tabpanel" aria-labelledby={(tab === 'overview' ? 'dt-ov-' : 'dt-act-') + x.id}>
      {tab === 'activity' ? <ActivityPanel filter={{ model: x.model, group: x.group }} title={'Activity for ' + m.code} /> : (
      <div className="grid g-main">
        <div className="grid" style={{ alignContent: 'start' }}>
          {action}
          {role === 'costmgr' && ['APPROVED', 'COSTING', 'COSTED'].includes(x.status) && x.coster ? <CostingOwnerPanel x={x} /> : null}
          <ReopenPanel x={x} />
          <div className="panel"><div className="panel-h"><h3>Request details</h3></div><div className="panel-b" style={{ overflowX: 'auto' }}><table className="tbl"><tbody>
            <tr><td className="muted">Customer / brand</td><td><BrandDot b={m.brand} /></td><td className="muted">Model code</td><td><b>{m.code}</b></td></tr>
            <tr><td className="muted">Chassis</td><td>{IDU_CHASSIS[x.spec.iduCh]?.label ?? x.spec.iduCh}<br />{ODU_CHASSIS[x.spec.oduCh]?.label ?? x.spec.oduCh}</td><td className="muted">Capacity</td><td>{x.spec.model || m.k} · {x.spec.ton} · {x.spec.star} · ISEER {x.spec.iseer || '—'}</td></tr>
            <tr><td className="muted">Received</td><td>{x.received}, {x.via}</td><td className="muted">Reply due</td><td>{x.due}</td></tr>
            <tr><td className="muted">R&amp;D head</td><td>{x.lead ? <><Avatar id={x.lead} size={22} /> {person(x.lead).name}<div className="small muted">{team?.name} team</div></> : 'Not routed'}</td><td className="muted">R&amp;D engineer</td><td>{x.assignee ? <><Avatar id={x.assignee} size={22} /> {person(x.assignee).name}</> : '—'}</td></tr>
            {seesCosts(role) && (x.coster || needsCostingOwner(x)) ? <tr><td className="muted">Costing</td><td colSpan={3}>{x.coster ? <><Avatar id={x.coster} size={22} /> {person(x.coster).name}{x.coster === me ? <span className="chip" style={{ marginLeft: 6 }}>You</span> : null}</> : <span className="chip warn">Waiting for the Costing Manager to allocate</span>}</td></tr> : null}
            {seesCosts(role) ? (() => { const q = quoteOf(data.versions, x); return <tr><td className="muted">Total price <span className="chip warn">Costing only</span></td><td colSpan={3}>{q
              ? <><b className="num">{fmt.inr(q.total)}</b> per set · v{q.v}, {q.on}{q.final ? ' · customer approved' : ''}{q.earlier ? <span className="small muted"> (last quote for this model, from an earlier request)</span> : null} <Link className="small" to={'/costing/' + x.id}>Open costing</Link></>
              : <span className="muted small">Not costed yet</span>}</td></tr>; })() : null}
            {x.shared?.length || x.final ? <tr><td className="muted">Shared with customer</td><td>{x.shared?.length ? x.shared.slice().reverse().map((sh) => (
              <div key={sh.t + sh.v}><span className="chip share">v{sh.v} shared {sh.t.slice(0, 10)}</span> {sh.mailId ? <Link className="small" to={'/outbox?mail=' + sh.mailId}>Outbox</Link> : null}</div>)) : '—'}</td>
              <td className="muted">Customer approved</td><td>{x.final ? <span className="chip final">v{x.final.v} final, {x.final.t.slice(0, 10)}</span> : <span className="muted small">Not yet</span>}</td></tr> : null}
          </tbody></table></div></div>
          {x.specLog.length ? (
            <div className="panel"><div className="panel-h"><h3>Spec change log</h3><span className="chip">{x.specLog.length} edits</span></div><div className="panel-b" style={{ overflowX: 'auto' }}>
              <table className="tbl"><thead><tr><th>When</th><th>Who</th><th>Field</th><th>From</th><th>To</th></tr></thead><tbody>
                {x.specLog.slice().reverse().map((l, i) => (
                  <tr key={i}><td className="small">{l.t}</td><td><Avatar id={l.who} size={22} /></td><td>{specLabel(l.k)}</td><td className="muted">{String(l.from)}</td><td><b>{String(l.to)}</b></td></tr>
                ))}
              </tbody></table></div></div>
          ) : null}
        </div>
        <div className="panel"><div className="panel-h"><h3>Timeline</h3></div><div className="panel-b"><ul className="tl">
          {x.hist.slice().reverse().map((h, i) => (
            <li key={i}><span className="b"></span><div><b>{h.a}</b></div><div className="small"><Avatar id={h.who} size={18} /> {person(h.who).name}{h.n ? ', ' + h.n : ''}</div><div className="w">{h.t}</div></li>
          ))}
        </ul></div></div>
      </div>)}
      </div>
    </>
  );
}

/** Costing Manager: allocate an approved model to someone in the costing team, reallocate it, or keep it himself.
 *  Nobody is preselected; people are listed by open load; the button names who it goes to. */
function CostingOwnerPanel({ x, primary }: { x: Request; primary?: boolean }) {
  const u = useUser();
  const { data, refresh } = useSession();
  const nav = useNavigate();
  const toast = useToast();
  const [pick, setPick] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const load = (id: string) => data.requests.filter((q) => q.coster === id && ['APPROVED', 'COSTING', 'COSTED'].includes(q.status)).length;
  const team = COSTING_TEAM.slice().sort((a, b) => load(a) - load(b) || COSTING_TEAM.indexOf(a) - COSTING_TEAM.indexOf(b));
  const working = x.coster && x.status !== 'APPROVED';
  const save = async () => {
    if (!pick) return;
    if (working && !sure) { setSure(true); return; } // asks once, inline (below)
    setBusy(true);
    try {
      await api.allocateCosting(x.id, pick);
      if (pick === u.id && x.status === 'APPROVED') await api.startCosting(x.id, 'AICM');
      await refresh('requests', 'audit');
      toast(pick === u.id ? 'You are costing this model.' : 'Allocated to ' + person(pick).name + '. They have been notified.');
      setPick(null); setSure(false);
      if (pick === u.id) nav('/costing/' + x.id);
    } catch (e) { toast((e as Error).message, true); await refresh('requests'); }
    setBusy(false);
  };
  const name = 'coster-' + x.id;
  const label = !pick ? (x.coster ? 'Choose someone to reallocate to' : 'Choose who costs it') : pick === u.id ? 'Keep it and start costing' : (x.coster ? 'Reallocate to ' : 'Allocate to ') + person(pick).name;
  return (
    <div className="panel"><div className="panel-b">
      <fieldset className="plain-fs">
        <legend><b>{x.coster ? 'Costing allocation' : primary ? 'Spec approved: allocate it for costing' : 'Allocate for costing'}</b>{' '}{x.coster ? <span className="chip">With {x.coster === u.id ? 'you' : person(x.coster).name}</span> : <span className="chip warn">Not allocated</span>}</legend>
        <div className="grid" style={{ gap: 8, marginTop: 8 }}>
          {team.map((id) => { const n = load(id); return (
            <label key={id} className="role-card" style={{ gridTemplateColumns: 'auto 34px 1fr auto', cursor: 'pointer' }}>
              <input type="radio" name={name} value={id} checked={pick === id} onChange={() => { setPick(id); setSure(false); }} />
              <Avatar id={id} size={34} />
              <span><b>{person(id).name}{id === u.id ? ' (keep it myself)' : ''}</b><div className="can">{person(id).title} · {n} open model{n === 1 ? '' : 's'}</div></span>
              {x.coster === id ? <span className="chip mint">Current</span> : <span></span>}
            </label>); })}
        </div>
      </fieldset>
      {sure && pick ? <div className="note warn-note small" role="alert" style={{ marginTop: 12 }}>{person(x.coster).name} has already started costing this model{x.status === 'COSTED' ? ' and saved a version' : ''}. Saved versions stay; {person(x.coster).name} will no longer see it. Press the button again to move it to {pick === u.id ? 'you' : person(pick).name}.</div> : null}
      <div className="row-x" style={{ marginTop: 12 }}><span className="small sub">Only the person it is allocated to can price, save and send it. You keep seeing every model.</span><span className="spacer"></span>
        <button className="btn primary" onClick={save} disabled={busy || !pick || pick === x.coster}>{busyLabel(busy, sure ? 'Yes, ' + label.charAt(0).toLowerCase() + label.slice(1) : label, 'Saving')}</button></div>
    </div></div>
  );
}
