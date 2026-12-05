import { useState } from 'react';
import { EmailChips, EMAIL_RE } from '../../components/EmailChips';
import { quoteTemplate } from '../../domain/mail';
import { Link, useParams } from 'react-router-dom';
import { api } from '../../api';
import { busyLabel } from '../../components/ui';
import { customerRows, internalRows } from '../../domain/engine';
import { downloadStyledXlsx } from '../../lib/styledXlsx';
import { getLayout } from '../../domain/amber/layout';
import { fmt } from '../../domain/format';
import { canCost, canOpen } from '../../domain/permissions';
import { requestOfVersion } from '../../domain/requests';
import { person } from '../../components/ui';

import type { Spec, Version } from '../../domain/types';
import type { SpecRowDef } from '../../domain/engine';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';
import { findModel } from '../../domain/modelRegistry';

const model = findModel;

export function CustomerSheet() {
  const { verId = '' } = useParams();
  const { data } = useSession();
  const v = data.versions.find((x) => x.id === verId);
  if (!v) return <div className="empty">Version not found.</div>;
  return <Sheet key={v.id + v.status} v={v} />;
}

function Sheet({ v }: { v: Version }) {
  const u = useUser();
  const { refresh, data } = useSession();
  // Only whoever the model is allocated to sends it; the Costing Manager follows the others read-only.
  const rq = requestOfVersion(data.requests, v);
  const mayCost = canOpen(u.role, 'costing');
  // Fail closed: a version with no request (an archived quote) cannot be sent from here.
  const maySend = mayCost && !!rq && canCost(u, rq);
  const toast = useToast();
  const [view, setView] = useUiState<'customer' | 'internal'>('custView', () => 'customer');
  const [to, setTo] = useState<string[]>(v.sentTo ? v.sentTo.split(/,\s*/) : []);
  const [cc, setCc] = useState<string[]>([]);
  const [toErr, setToErr] = useState<string | undefined>();
  const [sending, setSending] = useState(false);
  // The sheet is the spec frozen into the version, so it matches the price even if the spec changes later.
  const m = model(v.model), spec = v.input.spec;
  const custRows = customerRows(spec), all = internalRows(spec);
  const custKeys = new Set(custRows.map((r) => r.k));
  // Which customer fields go out: all by default, or what was left out the last time this version was sent.
  const lastOmit = v.shares?.length ? v.shares[v.shares.length - 1].omit ?? [] : [];
  const [omitList, setOmitList] = useUiState<string[]>('custOmit:' + v.id, () => lastOmit);
  const omit = new Set(omitList.filter((k) => custKeys.has(k)));
  const sentCount = custRows.length - omit.size;
  const pickable = maySend;
  const setOmit = (keys: string[], out: boolean) => setOmitList(() => { const n = new Set(omit); keys.forEach((k) => (out ? n.add(k) : n.delete(k))); return [...n]; });
  /** The spec as it goes out: fields left out are blanked too (a sheet row can hold two fields). */
  const sentSpec = Object.fromEntries(Object.entries(spec).map(([k, x]) => [k, omit.has(k) ? '' : x]));
  const hidden = all.filter((r) => !custKeys.has(r.k));
  const rows = view === 'customer' ? custRows : all;
  const [exporting, setExporting] = useState(false);
  const exportXlsx = async () => {
    setExporting(true);
    try { await downloadStyledXlsx({ layout: getLayout(), spec: sentSpec, omit: [...omit], changes: [], parts: [], customer: true, pics: {}, fileBase: m.code + '_v' + v.v }); toast('Customer spec sheet downloaded' + (omit.size ? ', ' + sentCount + ' of ' + custRows.length + ' fields' : '')); }
    catch (e) { toast((e as Error).message, true); }
    setExporting(false);
  };

  const tpl = quoteTemplate(m.brand, m.name, m.code, v.v, v.quarter, v.total, v.basis, u.name);
  const attachName = 'BOM_Costing_' + m.code.replace(/[^A-Za-z0-9._-]+/g, '_') + '_v' + v.v + '_customer.xlsx';
  const send = async () => {
    if (!to.length) { setToErr('Add at least one customer address'); document.getElementById('mailTo')?.focus(); return; }
    if ([...to, ...cc].some((a) => !EMAIL_RE.test(a))) { document.getElementById(to.some((a) => !EMAIL_RE.test(a)) ? 'mailTo' : 'mailCc')?.focus(); return; }
    if (!sentCount) { toast('Tick at least one field to send to the customer', true); return; }
    setSending(true);
    try {
      await api.sendMail(v.id, { to, cc, omit: [...omit] });
      await refresh('versions', 'requests', 'audit');
      toast('Quotation sent to ' + to.length + ' recipient' + (to.length > 1 ? 's' : '') + (cc.length ? ' (+' + cc.length + ' cc)' : '') + '. Logged in the Outbox.');
    } catch (e) { toast((e as Error).message, true); setSending(false); }
  };

  return (
    <>
      <div className="page-head">
        <div className="t"><div className="crumbs"><Link to="/history">Quote history</Link> / {m.code} v{v.v}</div><h1>Customer sheet: {m.name}</h1>
          <p>Derived automatically from the internal costing sheet. The {hidden.length} internal, base-model and change-point rows are always removed, so the customer sheet never needs to be built by hand.</p></div>
        <div className="row-x"><div className="seg" role="group" aria-label="Sheet view">
          <button className={view === 'customer' ? 'on' : ''} aria-pressed={view === 'customer'} onClick={() => setView('customer')}>Customer view, {omit.size ? sentCount + ' of ' + custRows.length : custRows.length} rows</button>
          <button className={view === 'internal' ? 'on' : ''} aria-pressed={view === 'internal'} onClick={() => setView('internal')}>Internal view, {all.length} rows</button>
        </div>
        <button className="btn" onClick={exportXlsx} disabled={exporting}>{busyLabel(exporting, 'Export customer .xlsx', 'Preparing')}</button></div>
      </div>
      <div className="grid g-main">
        <div className="panel"><div className="panel-h"><h3>{m.brand} {m.code}, quotation v{v.v}</h3><span className="chip">{v.quarter}</span></div><div className="panel-b">
          <div className="row-x" style={{ padding: '10px 12px', background: 'var(--paper-2)', borderRadius: 8, marginBottom: 8 }}>
            <div><div className="small sub">Price per set, IDU + ODU, ex-works</div><div style={{ fontFamily: 'var(--display)', fontSize: 26, fontWeight: 600 }} className="num">{fmt.inr(v.total)}</div></div>
            <span className="spacer"></span><div className="small sub" style={{ textAlign: 'right' }}>Valid for {v.quarter}<br />Prices linked to commodity indices</div>
          </div>
          {view === 'customer' ? (
            <FieldPicker rows={custRows} spec={spec} omit={omit} sentCount={sentCount} editable={pickable} onSet={setOmit}
              sentNote={v.shares?.length ? 'Last sent ' + v.shares[v.shares.length - 1].t.slice(0, 10) + ' with ' + (custRows.length - (lastOmit.filter((k) => custKeys.has(k)).length)) + ' of ' + custRows.length + ' fields.' : null} />
          ) : rows.map((rw, i) => (
            <div key={rw.k} className={'spec-row ' + (custKeys.has(rw.k) && !omit.has(rw.k) ? '' : 'internal')} style={{ gridTemplateColumns: '34px 1fr 1.2fr 130px' }}>
              <span className="no num">{i + 1}</span><span>{rw.label}</span><span><b style={{ fontWeight: 500 }}>{String(spec[rw.k] || '—')}</b></span>
              <span className={'x small ' + (custKeys.has(rw.k) && !omit.has(rw.k) ? 'muted' : '')}>{!custKeys.has(rw.k) ? 'Removed for customer' : omit.has(rw.k) ? 'Left out by Costing' : 'Sent'}</span>
            </div>
          ))}
        </div></div>
        <div className="grid" style={{ alignContent: 'start' }}>
          {maySend ? (
            <div className="mail">
              <div className="mh"><span>From</span><b>costing@ambergroupindia.com</b></div>
              <div style={{ padding: '0 16px' }}>
                <EmailChips id="mailTo" label="To" value={to} onChange={(l) => { setTo(l); setToErr(undefined); }} error={toErr} />
                <EmailChips id="mailCc" label="CC" value={cc} onChange={setCc} />
                <div className="small" style={{ margin: '8px 0 4px' }}><span className="muted">Subject </span><b>{tpl.subject}</b></div>
              </div>
              <div className="mb">{tpl.body}</div>
              <span className="attach">📎 {attachName} <span className="muted">customer sheet in Amber's layout, {sentCount} of {custRows.length} fields{omit.size ? ' (' + omit.size + ' left out)' : ''}, internal rows removed</span></span>
              <div style={{ padding: '0 16px 16px' }} className="row-x">
                {v.status === 'SENT'
                  ? <><span className="chip dark"><span className="d"></span>Sent to {v.sentTo}</span><Link className="small" to="/outbox">Outbox</Link><span className="spacer"></span><button className="btn" onClick={send} disabled={sending}>{busyLabel(sending, 'Send again', 'Sending')}</button></>
                  : <><span className="small muted">Sent from the system and logged against {v.req}.</span><span className="spacer"></span><button className="btn primary" onClick={send} disabled={sending}>{busyLabel(sending, 'Send to customer', 'Sending')}</button></>}
              </div>
            </div>
          ) : <div className="note">{mayCost && rq ? 'Read-only: ' + (rq.coster ? person(rq.coster).name + ' sends this quotation (the model is allocated to them).' : 'allocate this model before sending its quotation.') : mayCost ? 'An archived quote: it has no request in the system, so it cannot be sent again from here.' : 'Only the costing team can send quotations.'}</div>}
          <div className="panel"><div className="panel-h"><h3>Removed for the customer</h3><span className="chip warn">{hidden.length} rows</span></div>
            <div className="panel-b small">{hidden.map((x) => x.label).join(', ')}. The change point and new part lists are never sent either.</div></div>
        </div>
      </div>
    </>
  );
}

/** Customer view with a tick per field: Costing chooses which fields go to the customer (all by default), section by
 *  section or one by one. Unticked fields are left out of the emailed sheet and the export, and recorded with the send. */
function FieldPicker({ rows, spec, omit, sentCount, editable, onSet, sentNote }: {
  rows: SpecRowDef[]; spec: Spec; omit: Set<string>; sentCount: number; editable: boolean; onSet(keys: string[], out: boolean): void; sentNote: string | null;
}) {
  const sections: { id: string; title: string; rows: SpecRowDef[] }[] = [];
  rows.forEach((r) => { const last = sections[sections.length - 1]; if (last && last.id === r.sec.id) last.rows.push(r); else sections.push({ id: r.sec.id, title: r.sec.title, rows: [r] }); });
  let n = 0;
  return (
    <div className="fp">
      <div className="fp-bar" role="group" aria-label="Fields to send">
        <b role="status" aria-live="polite">{sentCount} of {rows.length} fields will be sent</b>
        {editable ? <><button className="btn sm ghost" disabled={!omit.size} onClick={() => onSet(rows.map((r) => r.k), false)}>Tick all</button>
          <button className="btn sm ghost" disabled={omit.size === rows.length} onClick={() => onSet(rows.map((r) => r.k), true)}>Untick all</button></> : <span className="small muted">Only the person costing this model chooses the fields.</span>}
        {sentNote ? <span className="small muted">{sentNote}</span> : null}
      </div>
      {sentCount === 0 ? <div className="note warn-note small" role="alert">Tick at least one field: the customer sheet cannot go out empty.</div> : null}
      {sections.map((sec) => {
        const out = sec.rows.filter((r) => omit.has(r.k)).length, all = out === 0, none = out === sec.rows.length;
        const sid = 'fp-' + sec.id;
        return (
          <fieldset key={sec.id} className="fp-sec" aria-labelledby={sid}>
            <div className="fp-sec-h">
              <label><input type="checkbox" disabled={!editable} checked={all} ref={(el) => { if (el) el.indeterminate = !all && !none; }}
                onChange={() => onSet(sec.rows.map((r) => r.k), all)} /> <b id={sid}>{sec.title}</b></label>
              <span className="small muted">{sec.rows.length - out} of {sec.rows.length}</span>
            </div>
            {sec.rows.map((rw) => { n++; const off = omit.has(rw.k); const id = 'fp-f-' + rw.k; return (
              <div key={rw.k} className={'spec-row fp-row' + (off ? ' off' : '')} style={{ gridTemplateColumns: '28px 34px 1fr 1.2fr' }}>
                <input id={id} type="checkbox" disabled={!editable} checked={!off} onChange={() => onSet([rw.k], !off)} aria-describedby={id + '-v'} />
                <span className="no num">{n}</span>
                <label htmlFor={id}>{rw.label}{off ? <span className="sr-only"> (left out)</span> : null}</label>
                <span id={id + '-v'}><b style={{ fontWeight: 500 }}>{String(spec[rw.k] || '—')}</b>{off ? <span className="chip fp-chip" aria-hidden="true">Not sent</span> : null}</span>
              </div>); })}
          </fieldset>
        );
      })}
    </div>
  );
}
