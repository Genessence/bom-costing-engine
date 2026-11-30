/* Every email the system "sent" (submit notices to the KAM, quotations to customers), as the mock mail server logged them. */
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { Loaded } from '../../components/ui';
import type { OutboxMail } from '../../domain/types';
import { useLoad } from '../../state/useLoad';

const KIND = { submit: 'Spec submitted', quote: 'Quotation', remark: 'Remark', 'spec-change': 'Spec change for Costing' } as const;

export function Outbox() {
  const [mails, setMails] = useState<OutboxMail[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [qs] = useSearchParams();
  const want = qs.get('mail');
  // ?mail=MAIL-… (from the activity log or a version's "Shared with customer" badge) opens that email.
  const state = useLoad(async () => { const m = await api.outbox(); setMails(m); setSel(want && m.some((x) => x.id === want) ? want : m[0]?.id ?? null); }, [want]);
  return (
    <Loaded state={state} text="Opening the outbox">{() => {
      const m = mails.find((x) => x.id === sel);
      return (
        <>
          <div className="page-head"><div className="t"><h1>Outbox</h1><p>Every email the system sent: spec submissions to the KAM and quotations to customers, with recipients, subject, body and attachment. This demo doesn't send real mail; this is the log a mail server would keep.</p></div><span className="chip">{mails.length} emails</span></div>
          {mails.length ? (
            <div className="grid g-main">
              <div className="panel"><div className="panel-b" style={{ padding: 0 }}>
                <ul className="ob-list" aria-label="Emails">
                  {mails.map((x) => (
                    <li key={x.id} className={x.id === sel ? 'on' : ''}><button className="ob-btn" aria-current={x.id === sel ? 'true' : undefined} onClick={() => setSel(x.id)}>
                      <div className="row-x small"><span className={'chip ' + (x.kind === 'quote' ? 'dark' : '')}>{KIND[x.kind]}</span><span className="muted">{x.t}</span></div>
                      <b className="ob-subj">{x.subject}</b>
                      <span className="small muted">To {x.to.join(', ')}{x.cc.length ? ' · cc ' + x.cc.join(', ') : ''}</span>
                    </button></li>
                  ))}
                </ul>
              </div></div>
              {m ? (
                <div className="mail" aria-label="Selected email">
                  <div className="mh">
                    <span>From</span><b>{m.from}</b>
                    <span>To</span><b>{m.to.join(', ')}</b>
                    {m.cc.length ? <><span>CC</span><b>{m.cc.join(', ')}</b></> : null}
                    <span>Subject</span><b>{m.subject}</b>
                    <span>Sent</span><span>{m.t}</span>
                  </div>
                  <div className="mb">{m.body}</div>
                  {m.attachment ? <span className="attach">📎 {m.attachment.name}</span> : null}
                  {m.rm ? <div style={{ padding: '0 16px 16px' }}><Link to={'/requests/' + m.rm}>Open {m.rm}</Link></div> : null}
                </div>
              ) : null}
            </div>
          ) : <div className="empty">No emails yet. Submitting a spec or sending a quotation logs an email here.</div>}
        </>
      );
    }}</Loaded>
  );
}
