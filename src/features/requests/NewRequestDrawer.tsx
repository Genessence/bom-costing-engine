import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { Drawer } from '../../components/Drawer';
import { Avatar, BrandDot, busyLabel, person } from '../../components/ui';
import { MODELS, TEAMS } from '../../domain/seed';
import type { Priority } from '../../domain/types';
import { useSession } from '../../state/session';
import { useToast } from '../../state/toasts';

const OPEN = ['NEW', 'ALLOCATED', 'RND', 'RETURNED', 'SUBMITTED'];
const LOGGABLE = MODELS.filter((m) => m.brand !== 'Amber CBU' || m.id === 'M-22K5S');

export function NewRequestDrawer({ onClose }: { onClose(): void }) {
  const { data, refresh } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const [models, setModels] = useState<string[]>([]);
  const [q, setQ] = useState('');
  const [head, setHead] = useState('');
  const [via, setVia] = useState('Email from brand sourcing team');
  const [due, setDue] = useState('2026-12-02');
  const [priority, setPriority] = useState<Priority>('Medium');
  const [note, setNote] = useState('Q4 pricing for the range. Customer wants the brand fascia and Wi-Fi option costed separately.');
  const [attached, setAttached] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ models?: string; head?: string }>({});

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return LOGGABLE.filter((m) => !s || (m.name + ' ' + m.code + ' ' + m.brand + ' ' + m.k).toLowerCase().includes(s));
  }, [q]);
  const toggle = (id: string) => { setModels((l) => (l.includes(id) ? l.filter((x) => x !== id) : [...l, id])); setErr((e) => ({ ...e, models: undefined })); };
  const load = (h: string) => {
    const t = TEAMS.find((x) => x.head === h)!;
    return data.requests.filter((r) => OPEN.includes(r.status) && (r.lead === h || t.members.includes(r.assignee ?? ''))).length;
  };

  const save = async () => {
    const e = { models: models.length ? undefined : 'Pick at least one model', head: head ? undefined : 'Pick the R&D head' };
    setErr(e);
    if (e.models || e.head) { document.getElementById(e.models ? 'nr-q' : 'nr-head-' + TEAMS[0].head)?.focus(); return; }
    setBusy(true);
    try {
      const made = await api.createRequest({ models, head, via, due, priority, note });
      await refresh('requests', 'audit');
      onClose();
      toast('Logged ' + made[0].group + ' with ' + made.length + ' model' + (made.length > 1 ? 's' : '') + '. ' + person(head).name + ' has been notified.');
      nav('/requests/' + made[0].group);
    } catch (x) {
      toast((x as Error).message, true);
      setBusy(false);
    }
  };

  return (
    <Drawer title="Log a customer request" onClose={onClose}
      footer={<div className="row-x"><span className="small muted">{models.length} model{models.length === 1 ? '' : 's'}{head ? ' · ' + person(head).name : ''}</span><span className="spacer"></span><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" onClick={save} disabled={busy}>{busyLabel(busy, 'Log request', 'Logging')}</button></div>}>
      <div className="field"><label htmlFor="nr-q">Models on this request <span className="muted small">(pick one or more)</span></label>
        <input className="inp" id="nr-q" placeholder="Search brand, model code or rating" value={q} onChange={(e) => setQ(e.target.value)} aria-describedby={err.models ? 'nr-models-err' : undefined} aria-controls="nr-models" />
        {models.length ? <div className="row-x" style={{ flexWrap: 'wrap', gap: 6, marginTop: 6 }} aria-label="Picked models">
          {models.map((id) => { const m = MODELS.find((x) => x.id === id)!; return <button key={id} type="button" className="chip-x" onClick={() => toggle(id)}>{m.code}<span aria-hidden="true"> ×</span><span className="sr-only"> remove</span></button>; })}
        </div> : null}
        <div className="pick-list" id="nr-models" role="group" aria-label="Models">
          {shown.map((m) => (
            <label key={m.id} className={'pick ' + (models.includes(m.id) ? 'on' : '')}>
              <input type="checkbox" checked={models.includes(m.id)} onChange={() => toggle(m.id)} />
              <BrandDot b={m.brand} /><span className="small">{m.name.replace(m.brand + ' ', '')}</span><span className="small muted num" style={{ marginLeft: 'auto' }}>{m.code}</span>
            </label>
          ))}
          {!shown.length ? <div className="small muted" style={{ padding: 8 }}>No models match "{q}".</div> : null}
        </div>
        {err.models ? <span className="small warn-t" id="nr-models-err" role="alert">{err.models}</span> : null}
      </div>
      <div className="field"><label id="nr-head-l">Route to R&amp;D head</label>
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
      <div className="grid g2">
        <div className="field"><label htmlFor="nr-via">Received via</label><input className="inp" id="nr-via" value={via} onChange={(e) => setVia(e.target.value)} /></div>
        <div className="field"><label htmlFor="nr-due">Reply due by</label><input className="inp" type="date" id="nr-due" value={due} onChange={(e) => setDue(e.target.value)} /></div>
      </div>
      <div className="field"><label id="nr-pri-l">Priority</label>
        <div className="seg" id="nr-pri" role="radiogroup" aria-labelledby="nr-pri-l">
          {(['High', 'Medium', 'Low'] as Priority[]).map((p) => <button key={p} className={priority === p ? 'on' : ''} role="radio" aria-checked={priority === p} onClick={() => setPriority(p)}>{p}</button>)}
        </div></div>
      <div className="field"><label htmlFor="nr-note">What the customer asked for</label><textarea className="inp" id="nr-note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      <button type="button" className="upload" id="nr-att" onClick={() => setAttached(true)}>
        {attached ? <>📎 Customer_spec_request.pdf <span className="muted small">(312 KB, attached)</span></> : "Attach the customer's email or spec PDF"}
      </button>
    </Drawer>
  );
}
