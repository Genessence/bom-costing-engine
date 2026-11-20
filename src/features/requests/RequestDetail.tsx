import { useRef, useState, type KeyboardEvent } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { Avatar, BrandDot, busyLabel, Loaded, person, StatusPill } from '../../components/ui';
import { specLabel, validateSpec } from '../../domain/engine';
import { fmt } from '../../domain/format';
import { canOpen, isHeadOf } from '../../domain/permissions';
import { groupRequests, type RequestGroup } from '../../domain/requests';
import { isChanged } from '../../domain/revisions';
import { IDU_CHASSIS, MODELS, ODU_CHASSIS, TEAMS } from '../../domain/seed';
import type { Request } from '../../domain/types';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useLoad } from '../../state/useLoad';
import { Flow } from './Flow';

const model = (id: string) => MODELS.find((m) => m.id === id)!;

export function RequestDetail() {
  const { id = '' } = useParams();
  const { data, refresh } = useSession();
  const state = useLoad(() => refresh('requests'), [id]);
  return (
    <Loaded state={state} text="Opening request">{() => {
      // The route takes a request id (REQ-2611-025) or a request-model id (REQ-2611-025-M2).
      const rm = data.requests.find((r) => r.id === id);
      const g = groupRequests(data.requests).find((q) => q.id === (rm ? rm.group : id));
      if (!g) return <div className="empty">Request not found.</div>;
      return <Group g={g} pick={rm?.id} />;
    }}</Loaded>
  );
}

function Group({ g, pick }: { g: RequestGroup; pick?: string }) {
  const [sp, setSp] = useSearchParams();
  const sel = g.models.find((m) => m.id === (sp.get('m') ?? pick)) ?? g.models[0];
  const first = g.models[0], multi = g.models.length > 1;
  const choose = (rid: string) => setSp((p) => { const n = new URLSearchParams(p); n.set('m', rid); return n; }, { replace: true });
  const onKey = (e: KeyboardEvent, i: number) => {
    const k = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
    if (!k) return;
    e.preventDefault();
    const nx = g.models[(i + k + g.models.length) % g.models.length];
    choose(nx.id);
    document.getElementById('rmtab-' + nx.id)?.focus();
  };
  return (
    <>
      <div className="page-head">
        <div className="t"><div className="crumbs"><Link to="/requests">Requests</Link> / {g.id}</div>
          <h1>{multi ? model(first.model).brand + ', ' + g.models.length + ' models' : model(first.model).name}</h1><p>{first.note}</p></div>
        <div className="row-x">{multi ? <span className={'chip ' + (g.approved === g.total ? 'mint' : 'warn')}>{g.rollup}</span> : <StatusPill s={first.status} />}<span className="chip">{first.priority} priority</span>{g.models.some(isChanged) ? <span className="chip up">Changed</span> : null}</div>
      </div>
      {multi ? (
        <div className="rm-tabs" role="tablist" aria-label="Models on this request">
          {g.models.map((r, i) => { const m = model(r.model), on = r.id === sel.id; return (
            <button key={r.id} id={'rmtab-' + r.id} role="tab" aria-selected={on} aria-controls="rm-panel" tabIndex={on ? 0 : -1}
              className={'rm-tab ' + (on ? 'on' : '')} onClick={() => choose(r.id)} onKeyDown={(e) => onKey(e, i)}>
              <span className="rm-n num">M{r.n}</span><span className="rm-t"><b>{m.code}</b><span className="small muted">{m.k} {m.star}★</span></span>
              <StatusPill s={r.status} />
              {isChanged(r) ? <><span className="rm-dot" aria-hidden="true"></span><span className="sr-only">, changed in Rev {r.revisions[r.revisions.length - 1].n}</span></> : null}
            </button>); })}
        </div>
      ) : null}
      <div id="rm-panel" role={multi ? 'tabpanel' : undefined} aria-labelledby={multi ? 'rmtab-' + sel.id : undefined}>
        <Detail key={sel.id} x={sel} multi={multi} />
      </div>
    </>
  );
}

function Detail({ x, multi }: { x: Request; multi: boolean }) {
  const u = useUser();
  const { data, refresh } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const m = model(x.model), role = u.role, me = u.id;
  const team = TEAMS.find((t) => t.head === x.lead);
  const mine = isHeadOf(u, x);
  const [eng, setEng] = useState(team?.members[0] ?? '');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const check = validateSpec(x.spec, x.tbd, x.ref);
  const load = (eid: string) => data.requests.filter((q) => q.assignee === eid && ['RND', 'ALLOCATED', 'RETURNED', 'SUBMITTED'].includes(q.status)).length;

  const allocate = async () => {
    setBusy('allocate');
    try {
      await api.allocate(x.id, eng);
      await refresh('requests', 'audit');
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
    action = mine ? (
      <div className="panel"><div className="panel-h"><h3>Allocate {m.code} to an engineer</h3><span className="chip">{team?.name} team</span></div><div className="panel-b">
        <p className="small sub" style={{ marginTop: 0 }}>Pick the engineer in your team who will fill this model's spec sheet. Each model on the request is allocated on its own. Open load is shown so work stays balanced.</p>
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
          <button className="btn primary" onClick={allocate} disabled={!!busy}>{busyLabel(busy === 'allocate', 'Allocate request', 'Allocating')}</button></div>
      </div></div>
    ) : <div className="note">Routed to {person(x.lead).name} ({team?.name} team), who allocates it to an engineer.{role === 'lead' ? ' Only ' + person(x.lead).name + ' can act on it.' : ''}</div>;
  } else if (['RND', 'ALLOCATED', 'RETURNED'].includes(x.status)) {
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
    action = role === 'costing' ? (
      <div className="panel"><div className="panel-b row-x"><div style={{ flex: 1 }}><b>Spec approved and locked</b>
        <div className="small sub">Open the costing workbench. The base model's chassis cost is pulled automatically, then the change points, new parts and features are added.</div></div>
        <button className="btn primary" onClick={() => nav('/costing/' + x.id)}>Open costing workbench</button></div></div>
    ) : <div className="note">Spec approved. The costing team is pricing this model.</div>;
  } else if (x.status === 'COSTED') {
    const v = data.versions.filter((q) => q.req === x.id).slice(-1)[0];
    action = role === 'costing' && v ? (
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
      <div className="grid g-main">
        <div className="grid" style={{ alignContent: 'start' }}>
          {action}
          <div className="panel"><div className="panel-h"><h3>Request details</h3></div><div className="panel-b" style={{ overflowX: 'auto' }}><table className="tbl"><tbody>
            <tr><td className="muted">Customer / brand</td><td><BrandDot b={m.brand} /></td><td className="muted">Model code</td><td><b>{m.code}</b></td></tr>
            <tr><td className="muted">Chassis</td><td>{IDU_CHASSIS[x.spec.iduCh]?.label ?? x.spec.iduCh}<br />{ODU_CHASSIS[x.spec.oduCh]?.label ?? x.spec.oduCh}</td><td className="muted">Capacity</td><td>{x.spec.model || m.k} · {x.spec.ton} · {x.spec.star} · ISEER {x.spec.iseer || '—'}</td></tr>
            <tr><td className="muted">Received</td><td>{x.received}, {x.via}</td><td className="muted">Reply due</td><td>{x.due}</td></tr>
            <tr><td className="muted">R&amp;D head</td><td>{x.lead ? <><Avatar id={x.lead} size={22} /> {person(x.lead).name}<div className="small muted">{team?.name} team</div></> : 'Not routed'}</td><td className="muted">R&amp;D engineer</td><td>{x.assignee ? <><Avatar id={x.assignee} size={22} /> {person(x.assignee).name}</> : '—'}</td></tr>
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
      </div>
    </>
  );
}
