/* "Reopen for customer changes": R&D (the engineer or the head) and Costing reopen a model whose version was shared.
   Reason, the customer's target cost (Costing only), notes, an optional customer mail. The model goes back to R&D;
   previous versions stay frozen. Everyone on the request sees that it happened (the KAM can't reopen). */
import { useRef, useState } from 'react';
import { api } from '../../api';
import { Avatar, busyLabel, person } from '../../components/ui';
import { downloadAttachment, MAIL_ACCEPT, readUpload, sizeText } from '../../lib/files';
import { canCost, isHeadOf, seesCosts, COSTABLE_STATUSES } from '../../domain/permissions';
import { fmt } from '../../domain/format';
import type { Person, ReopenReason, Request } from '../../domain/types';
import type { UploadFile } from '../../api';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';

const REASONS: [ReopenReason, string][] = [['cost', 'Cost improvement'], ['spec', 'Spec change'], ['other', 'Other']];

export function canReopen(u: Person, x: Request): boolean {
  if (!(COSTABLE_STATUSES as readonly string[]).includes(x.status) || !x.shared?.length) return false;
  return canCost(u, x) || (u.role === 'rnd' && x.assignee === u.id) || (u.role === 'lead' && isHeadOf(u, x));
}

export function ReopenPanel({ x }: { x: Request }) {
  const u = useUser();
  const { refresh } = useSession();
  const toast = useToast();
  const costs = seesCosts(u.role);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReopenReason>('spec');
  const [notes, setNotes] = useState('');
  const [target, setTarget] = useState('');
  const [file, setFile] = useState<UploadFile | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const can = canReopen(u, x);
  const pick = async (f: File | undefined) => { if (!f) return; try { setFile(await readUpload(f, MAIL_ACCEPT)); } catch (e) { toast((e as Error).message, true); } if (fileRef.current) fileRef.current.value = ''; };
  const send = async () => {
    setBusy(true);
    try {
      await api.reopen(x.id, { reason, notes, targetCost: costs && target.trim() ? Number(target.replace(/[₹,\s]/g, '')) : null, attachment: file });
      await refresh('requests', 'versions', 'audit', 'notifs');
      toast('Reopened. ' + (x.assignee ? person(x.assignee).name : 'R&D') + ', the head, the KAM and Costing have been notified. Previous versions stay frozen.');
      setOpen(false); setNotes(''); setTarget(''); setFile(null); setReason('spec');
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  const history = x.reopens ?? [];
  if (!can && !history.length) return null;
  return (
    <div className="panel"><div className="panel-h"><h3>Customer changes</h3>{x.status === 'REOPENED' ? <span className="chip st-REOPENED">Reopened</span> : null}<span className="spacer"></span>
      {can && !open ? <button className="btn sm" onClick={() => setOpen(true)}>Reopen for customer changes</button> : null}</div>
      <div className="panel-b">
        {open ? (
          <form onSubmit={(e) => { e.preventDefault(); void send(); }} className="grid" style={{ gap: 10 }}>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}><legend className="lbl">Reason</legend>
              <div className="seg">{REASONS.map(([k, l]) => <button key={k} type="button" aria-pressed={reason === k} className={reason === k ? 'on' : ''} onClick={() => setReason(k)}>{l}</button>)}</div></fieldset>
            {costs ? <div className="field"><label htmlFor="ro-t">Customer's target cost per set <span className="chip warn">Costing only</span></label>
              <input id="ro-t" className="inp" inputMode="decimal" placeholder="₹ e.g. 30,500 (optional)" value={target} onChange={(e) => setTarget(e.target.value)} />
              <span className="small muted">Never shown to R&amp;D or the KAM. A customer mail attached with a target cost is Costing only too.</span></div> : null}
            <div className="field"><label htmlFor="ro-n">Notes {reason === 'other' ? <span className="small">(required for “Other”)</span> : <span className="muted small">(optional)</span>}</label>
              <textarea id="ro-n" className="inp" rows={3} maxLength={1000} value={notes} placeholder="What the customer asked for" onChange={(e) => setNotes(e.target.value)} /></div>
            <div className="field"><span className="lbl">Customer's mail <span className="muted small">(optional: PDF, image, .eml or .msg up to 1.5 MB)</span></span>
              <input ref={fileRef} id="ro-f" type="file" className="sr-only" accept={MAIL_ACCEPT} onChange={(e) => void pick(e.target.files?.[0])} />
              <div className="row-x">{file ? <><span className="small">📎 {file.name}</span><button type="button" className="btn sm ghost" onClick={() => setFile(null)}>Remove</button></> : null}
                <label htmlFor="ro-f" className="btn sm" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileRef.current?.click(); } }}>{file ? 'Replace' : 'Attach mail'}</label></div></div>
            <p className="small sub" style={{ margin: 0 }}>The model goes back to {x.assignee ? person(x.assignee).name : 'R&D'} to revise the spec (a new revision), then the head approves and Costing re-costs into a new version. Versions already saved stay frozen.</p>
            <div className="row-x"><span className="spacer"></span><button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
              <button className="btn primary" disabled={busy || (reason === 'other' && !notes.trim())}>{busyLabel(busy, 'Reopen', 'Reopening')}</button></div>
          </form>
        ) : null}
        {history.length ? <ul className="tl">{history.slice().reverse().map((o) => (
          <li key={o.id}><span className="b"></span><div><b>Reopened: {REASONS.find(([k]) => k === o.reason)?.[1]}</b>{o.targetCost != null ? <span className="chip warn" style={{ marginLeft: 6 }}>Target {fmt.inr(o.targetCost)} per set</span> : null}</div>
            <div className="small"><Avatar id={o.by} size={18} /> {person(o.by).name}, {o.t}</div>
            {o.notes ? <div className="small sub">{o.notes}</div> : null}
            {o.attachment ? <button className="linkish small" onClick={() => void downloadAttachment(o.attachment!.id).catch((e: Error) => toast(e.message, true))}>📎 {o.attachment.name} · {sizeText(o.attachment.size)}</button> : null}
          </li>))}</ul> : !open ? <p className="small muted" style={{ margin: 0 }}>Shared with the customer. If they come back with changes, reopen it here.</p> : null}
        {!can && u.role === 'kam' && x.status !== 'REOPENED' ? <p className="small muted" style={{ marginBottom: 0 }}>R&amp;D or Costing reopen a model for customer changes.</p> : null}
      </div></div>
  );
}
