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

import type { Version } from '../../domain/types';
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
  const hidden = all.filter((r) => !custKeys.has(r.k));
  const rows = view === 'customer' ? custRows : all;
  const [exporting, setExporting] = useState(false);
  const exportXlsx = async () => {
    setExporting(true);
    try { await downloadStyledXlsx({ layout: getLayout(), spec, changes: [], parts: [], customer: true, pics: {}, fileBase: m.code + '_v' + v.v }); toast('Customer spec sheet downloaded'); }
    catch (e) { toast((e as Error).message, true); }
    setExporting(false);
  };

  const tpl = quoteTemplate(m.brand, m.name, m.code, v.v, v.quarter, v.total, v.basis, u.name);
  const attachName = 'BOM_Costing_' + m.code.replace(/[^A-Za-z0-9._-]+/g, '_') + '_v' + v.v + '_customer.xlsx';
  const send = async () => {
    if (!to.length) { setToErr('Add at least one customer address'); document.getElementById('mailTo')?.focus(); return; }
    if ([...to, ...cc].some((a) => !EMAIL_RE.test(a))) { document.getElementById(to.some((a) => !EMAIL_RE.test(a)) ? 'mailTo' : 'mailCc')?.focus(); return; }
    setSending(true);
    try {
      await api.sendMail(v.id, { to, cc });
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
          <button className={view === 'customer' ? 'on' : ''} aria-pressed={view === 'customer'} onClick={() => setView('customer')}>Customer view, {custRows.length} rows</button>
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
          {rows.map((rw, i) => (
            <div key={rw.k} className={'spec-row ' + (custKeys.has(rw.k) ? '' : 'internal')} style={{ gridTemplateColumns: '34px 1fr 1.2fr' + (view === 'internal' ? ' 110px' : '') }}>
              <span className="no num">{i + 1}</span><span>{rw.label}</span><span><b style={{ fontWeight: 500 }}>{String(spec[rw.k] || '—')}</b></span>
              {view === 'internal' ? <span className={'x small ' + (custKeys.has(rw.k) ? 'muted' : '')}>{custKeys.has(rw.k) ? 'Sent' : 'Removed for customer'}</span> : null}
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
              <span className="attach">📎 {attachName} <span className="muted">customer sheet in Amber's layout, {custRows.length} rows, internal rows removed</span></span>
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
