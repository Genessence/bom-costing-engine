import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, type UploadFile } from '../../api';
import { Drawer } from '../../components/Drawer';
import { Avatar, busyLabel, person } from '../../components/ui';
import { BRANDS, TEAMS, TODAY } from '../../domain/seed';
import type { Priority } from '../../domain/types';
import { readUpload, sizeText, SPEC_ACCEPT } from '../../lib/files';
import { useSession } from '../../state/session';
import { useToast } from '../../state/toasts';

const OPEN = ['NEW', 'AWAITING', 'ALLOCATED', 'RND', 'RETURNED', 'REOPENED', 'SUBMITTED'];
const CUSTOMERS = BRANDS.filter((b) => b !== 'Amber CBU');
type Err = { brand?: string; summary?: string; head?: string; due?: string; file?: string };

/** The KAM logs what the customer asked for. No models: the R&D engineer adds them after the head allocates the request. */
export function NewRequestDrawer({ onClose }: { onClose(): void }) {
  const { data, refresh } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const [brand, setBrand] = useState('');
  const [summary, setSummary] = useState('');
  const [file, setFile] = useState<UploadFile | null>(null);
  const [fileSize, setFileSize] = useState(0);
  const [head, setHead] = useState('');
  const [due, setDue] = useState('2026-12-02');
  const [priority, setPriority] = useState<Priority>('Medium');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Err>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const load = (h: string) => {
    const t = TEAMS.find((x) => x.head === h)!;
    return data.requests.filter((r) => OPEN.includes(r.status) && (r.lead === h || t.members.includes(r.assignee ?? ''))).length
      + data.groups.filter((g) => g.lead === h && g.status !== 'ACTIVE').length;
  };
  const pick = async (f: File | undefined) => {
    if (!f) return;
    try { setFile(await readUpload(f, SPEC_ACCEPT)); setFileSize(f.size); setErr((e) => ({ ...e, file: undefined })); }
    catch (x) { setErr((e) => ({ ...e, file: (x as Error).message })); }
    if (fileRef.current) fileRef.current.value = '';
  };

  const save = async () => {
    const e: Err = {
      brand: brand.trim().length >= 2 ? undefined : 'Enter the customer or brand',
      summary: summary.trim() ? undefined : 'Summarise what the customer asked for',
      due: due && due >= TODAY ? undefined : 'Pick a reply-by date from today on',
      head: head ? undefined : 'Pick the R&D head',
    };
    setErr(e);
    const first = (['brand', 'summary', 'due', 'head'] as const).find((k) => e[k]);
    if (first) { document.getElementById(first === 'head' ? 'nr-head-' + TEAMS[0].head : 'nr-' + first)?.focus(); return; }
    setBusy(true);
    try {
      const g = await api.createRequest({ brand: brand.trim(), summary: summary.trim(), head, due, priority, attachment: file });
      await refresh('requests', 'groups', 'audit');
      onClose();
      toast('Logged ' + g.id + ' for ' + g.brand + '. ' + person(head).name + ' has been notified to allocate it.');
      nav('/requests/' + g.id);
    } catch (x) {
      toast((x as Error).message, true);
      setBusy(false);
    }
  };

  return (
    <Drawer title="Log a customer request" onClose={onClose}
      footer={<div className="row-x"><span className="small muted">{head ? 'To ' + person(head).name : 'Pick an R&D head'}{file ? ' · 1 attachment' : ''}</span><span className="spacer"></span><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{busyLabel(busy, 'Log request', 'Logging')}</button></div>}>
      <p className="small sub" style={{ marginTop: 0 }}>Log what the customer asked for. The R&amp;D head allocates it to an engineer, who adds the models (one or more) and fills a spec sheet for each.</p>
      <div className="field"><label htmlFor="nr-brand">Customer / brand</label>
        <input className="inp" id="nr-brand" list="nr-brands" value={brand} maxLength={40} autoComplete="off" placeholder="Daikin, Voltas, a new brand…"
          aria-invalid={err.brand ? true : undefined} aria-describedby={err.brand ? 'nr-brand-err' : undefined} onChange={(e) => { setBrand(e.target.value); setErr((x) => ({ ...x, brand: undefined })); }} />
        <datalist id="nr-brands">{CUSTOMERS.map((b) => <option key={b} value={b} />)}</datalist>
        {err.brand ? <span className="small warn-t" id="nr-brand-err" role="alert">{err.brand}</span> : null}
      </div>
      <div className="field"><label htmlFor="nr-summary">Summary of the requirement</label>
        <textarea className="inp" id="nr-summary" rows={4} maxLength={1000} value={summary} placeholder="e.g. 18K and 22K 5-star split for the 2027 range, Wi-Fi as an option, Q1 pricing."
          aria-invalid={err.summary ? true : undefined} aria-describedby={err.summary ? 'nr-summary-err' : undefined} onChange={(e) => { setSummary(e.target.value); setErr((x) => ({ ...x, summary: undefined })); }} />
        {err.summary ? <span className="small warn-t" id="nr-summary-err" role="alert">{err.summary}</span> : null}
      </div>
      <div className="field"><span className="lbl" id="nr-file-l">Customer's spec sheet <span className="muted small">(PDF or Excel, up to 1.5 MB, optional)</span></span>
        <input ref={fileRef} type="file" accept={SPEC_ACCEPT} className="sr-only" id="nr-file" tabIndex={-1} aria-hidden="true" onChange={(e) => void pick(e.target.files?.[0])} />
        {file ? (
          <div className="row-x att-row"><span aria-hidden="true">📎</span><b className="small">{file.name}</b><span className="small muted">{sizeText(fileSize)}</span><span className="spacer"></span>
            <button type="button" className="btn sm" onClick={() => fileRef.current?.click()}>Replace</button>
            <button type="button" className="btn sm ghost" onClick={() => setFile(null)}>Remove<span className="sr-only"> {file.name}</span></button></div>
        ) : <button type="button" className="upload" aria-labelledby="nr-file-l" aria-describedby={err.file ? 'nr-file-err' : undefined} onClick={() => fileRef.current?.click()}>Attach the customer's spec sheet</button>}
        {err.file ? <span className="small warn-t" id="nr-file-err" role="alert">{err.file}</span> : null}
      </div>
      <div className="grid g2">
        <div className="field"><label htmlFor="nr-due">Reply by</label><input className="inp" type="date" id="nr-due" min={TODAY} value={due}
          aria-invalid={err.due ? true : undefined} aria-describedby={err.due ? 'nr-due-err' : undefined} onChange={(e) => { setDue(e.target.value); setErr((x) => ({ ...x, due: undefined })); }} />
          {err.due ? <span className="small warn-t" id="nr-due-err" role="alert">{err.due}</span> : null}</div>
        <div className="field"><span className="lbl" id="nr-pri-l">Priority</span>
          <div className="seg" id="nr-pri" role="radiogroup" aria-labelledby="nr-pri-l">
            {(['High', 'Medium', 'Low'] as Priority[]).map((p) => <button key={p} type="button" className={priority === p ? 'on' : ''} role="radio" aria-checked={priority === p} onClick={() => setPriority(p)}>{p}</button>)}
          </div></div>
      </div>
      <div className="field"><span className="lbl" id="nr-head-l">Route to R&amp;D head</span>
        <div className="grid" style={{ gap: 8 }} role="radiogroup" aria-labelledby="nr-head-l" aria-describedby={err.head ? 'nr-head-err' : undefined}>
          {TEAMS.map((t) => { const n = load(t.head); return (
            <label key={t.head} className={'role-card head-card ' + (head === t.head ? 'on' : '')} style={{ gridTemplateColumns: 'auto 34px 1fr auto', cursor: 'pointer' }}>
              <input type="radio" name="nr-head" id={'nr-head-' + t.head} value={t.head} checked={head === t.head} onChange={() => { setHead(t.head); setErr((e) => ({ ...e, head: undefined })); }} />
              <Avatar id={t.head} size={34} />
              <span><b>{person(t.head).name}</b> <span className="small muted">{t.name} team</span>
                <div className="can">{t.focus}</div>
                <div className="row-x small" style={{ gap: 8, marginTop: 4, flexWrap: 'wrap' }}>{t.members.map((mm) => <span key={mm} className="row-x" style={{ gap: 3 }}><Avatar id={mm} size={18} />{person(mm).name.split(' ')[0]}</span>)}</div></span>
              <span className={'chip ' + (n < 3 ? 'mint' : 'warn')}>{n} open</span>
            </label>); })}
        </div>
        {err.head ? <span className="small warn-t" id="nr-head-err" role="alert">{err.head}</span> : null}
      </div>
    </Drawer>
  );
}
