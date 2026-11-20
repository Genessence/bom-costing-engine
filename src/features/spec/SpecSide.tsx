/* Side panels on the spec page: revisions with compare, and the remark thread for this model. */
import { useMemo, useState } from 'react';
import { api } from '../../api';
import { Avatar, busyLabel, person } from '../../components/ui';
import { specLabel } from '../../domain/engine';
import { diffCount, diffRevisions } from '../../domain/revisions';
import { BASE_MODELS } from '../../domain/seed';
import type { Request } from '../../domain/types';
import { whatChanged } from '../../domain/whatChanged';
import { useToast } from '../../state/toasts';

const show = (k: string, v: string) => (k === 'baseModel' ? BASE_MODELS.find((b) => b.id === v)?.code ?? v : v) || '(blank)';

export function RevisionsPanel({ x }: { x: Request }) {
  const revs = x.revisions;
  const [a, setA] = useState(Math.max(1, revs.length - 1));
  const [b, setB] = useState(revs.length);
  const ra = revs.find((r) => r.n === a), rb = revs.find((r) => r.n === b);
  const d = useMemo(() => (ra && rb && ra.n !== rb.n ? diffRevisions(ra, rb) : null), [ra, rb]);
  if (!revs.length) return <div className="panel"><div className="panel-h"><h3>Revisions</h3></div><div className="panel-b small muted">Rev 1 is created when R&amp;D first submits the spec.</div></div>;
  return (
    <div className="panel"><div className="panel-h"><h3>Revisions</h3><span className="chip">Rev {revs[revs.length - 1].n}</span></div><div className="panel-b">
      <ul className="tl" style={{ marginBottom: 10 }}>
        {revs.slice().reverse().map((r) => <li key={r.n}><span className="b"></span><div><b>Rev {r.n}</b> <span className="small muted">{r.note ?? ''}</span></div><div className="w">{r.t}, {person(r.by).name}</div></li>)}
      </ul>
      {revs.length > 1 ? <>
        <div className="row-x small" style={{ gap: 6 }}>
          <label htmlFor="revA">Compare</label>
          <select id="revA" className="sel sm" value={a} onChange={(e) => setA(Number(e.target.value))}>{revs.map((r) => <option key={r.n} value={r.n}>Rev {r.n}</option>)}</select>
          <label htmlFor="revB">with</label>
          <select id="revB" className="sel sm" value={b} onChange={(e) => setB(Number(e.target.value))}>{revs.map((r) => <option key={r.n} value={r.n}>Rev {r.n}</option>)}</select>
        </div>
        {d ? (diffCount(d) ? (
          <table className="tbl" style={{ marginTop: 8 }}><thead><tr><th>Changed</th><th>Rev {a}</th><th>Rev {b}</th></tr></thead><tbody>
            {d.fields.map((f) => <tr key={f.k}><td className="small">{f.label}</td><td className="small muted">{show(f.k, f.from)}</td><td className="small"><b>{show(f.k, f.to)}</b></td></tr>)}
            {d.changes.added.map((c) => <tr key={'ca' + c.id}><td className="small">Change point added</td><td></td><td className="small"><b>{c.label}: {c.from} → {c.to}</b></td></tr>)}
            {d.changes.removed.map((c) => <tr key={'cr' + c.id}><td className="small">Change point removed</td><td className="small muted">{c.label}</td><td></td></tr>)}
            {d.parts.added.map((p) => <tr key={'pa' + p.id}><td className="small">Part added</td><td></td><td className="small"><b>{p.desc}</b></td></tr>)}
            {d.parts.removed.map((p) => <tr key={'pr' + p.id}><td className="small">Part removed</td><td className="small muted">{p.desc}</td><td></td></tr>)}
            {d.parts.changed.map((p) => <tr key={'pc' + p.to.id}><td className="small">Part changed</td><td className="small muted">{p.from.desc} ×{p.from.qty}</td><td className="small"><b>{p.to.desc} ×{p.to.qty}</b></td></tr>)}
          </tbody></table>
        ) : <p className="small muted">No differences between Rev {a} and Rev {b}.</p>) : <p className="small muted">Choose two different revisions to compare.</p>}
      </> : null}
    </div></div>
  );
}

export function RemarksPanel({ x, selKey, canPost, costing, onJump, onPosted }: {
  x: Request; selKey: string | null | undefined; canPost: boolean; costing: boolean; onJump(k: string): void; onPosted(r: Request): void;
}) {
  const toast = useToast();
  const [text, setText] = useState('');
  const [pin, setPin] = useState(false);
  const [priv, setPriv] = useState(costing); // Costing remarks stay with Costing unless shared on purpose
  const [busy, setBusy] = useState(false);
  const post = async () => {
    if (!text.trim()) { document.getElementById('rmText')?.focus(); return; }
    setBusy(true);
    try {
      const r = await api.addRemark(x.id, { text, key: pin && selKey ? selKey : undefined, priv: costing && priv });
      onPosted(r);
      setText('');
      setPin(false);
      setPriv(costing);
      const last = r.remarks[r.remarks.length - 1];
      toast(last?.priv ? 'Remark saved for the costing team only' : 'Remark posted. Everyone on this request has been notified.');
    } catch (e) { toast((e as Error).message, true); }
    setBusy(false);
  };
  return (
    <div className="panel"><div className="panel-h"><h3>Remarks</h3><span className="chip">{x.remarks.length}</span></div><div className="panel-b">
      {x.remarks.length ? (
        <ul className="rm-thread">
          {x.remarks.map((m) => (
            <li key={m.id}><Avatar id={m.who} size={24} /><div>
              <div className="small"><b>{person(m.who).name}</b> <span className="muted">{m.t}</span>{m.priv ? <span className="chip warn" style={{ marginLeft: 6 }}>Costing only</span> : null}</div>
              <div className="rm-text">{m.text}</div>
              {m.key ? <button className="linkish small" onClick={() => onJump(m.key!)}>📌 {m.key === 'baseModel' ? 'Base model' : specLabel(m.key)}</button> : null}
            </div></li>
          ))}
        </ul>
      ) : <p className="small muted" style={{ marginTop: 0 }}>No remarks yet.</p>}
      {canPost ? (
        <div className="rm-compose">
          <label htmlFor="rmText" className="sr-only">Remark</label>
          <textarea id="rmText" className="inp" rows={2} maxLength={1000} placeholder="Add a remark for everyone on this request" value={text} onChange={(e) => setText(e.target.value)} />
          <div className="row-x small" style={{ flexWrap: 'wrap', gap: 8 }}>
            {selKey === undefined ? <span className="muted">Open the spec sheet to pin a remark to a cell</span> : (
              <label className="row-x" style={{ gap: 4 }}><input type="checkbox" checked={pin && !!selKey} disabled={!selKey} onChange={(e) => setPin(e.target.checked)} />
                {selKey ? <>Pin to <b>{selKey === 'baseModel' ? 'Base model' : specLabel(selKey)}</b></> : 'Select a cell or field to pin the remark to it'}</label>)}
            {costing ? <label className="row-x" style={{ gap: 4 }}><input type="checkbox" checked={priv} onChange={(e) => setPriv(e.target.checked)} /> Costing team only (untick to share with R&amp;D and the KAM)</label> : null}
            <span className="spacer"></span>
            <button className="btn sm primary" onClick={post} disabled={busy}>{busyLabel(busy, 'Post remark', 'Posting')}</button>
          </div>
          {costing ? <p className="small muted" style={{ margin: '4px 0 0' }}>Remarks that mention prices or costs stay with the costing team automatically.</p> : null}
        </div>
      ) : null}
    </div></div>
  );
}

const KIND_ICON = { status: '●', revision: '◆', edit: '✎', remark: '💬' } as const;
export function WhatChangedPanel({ x, onJump }: { x: Request; onJump(k: string): void }) {
  const [all, setAll] = useState(false);
  const ev = whatChanged(x);
  const shown = all ? ev : ev.slice(0, 8);
  return (
    <div className="panel"><div className="panel-h"><h3>What changed</h3><span className="chip">{ev.length}</span></div><div className="panel-b">
      {ev.length ? <ul className="wc-list">
        {shown.map((e, i) => (
          <li key={i} className={'wc-' + e.kind}>
            <span className="wc-ic" aria-hidden="true">{KIND_ICON[e.kind]}</span>
            <div><div className="small"><b>{e.title}</b> <span className="muted">{e.t}, {person(e.who).name}</span></div>
              {e.detail.length ? <ul className="wc-det">{e.detail.slice(0, 6).map((d, j) => <li key={j} className="small sub">{d}</li>)}{e.detail.length > 6 ? <li className="small muted">and {e.detail.length - 6} more</li> : null}</ul> : null}
              {e.key && e.key !== 'changes' && e.key !== 'parts' ? <button className="linkish small" onClick={() => onJump(e.key!)}>Show in sheet</button> : null}
            </div>
          </li>
        ))}
      </ul> : <p className="small muted" style={{ margin: 0 }}>Nothing yet.</p>}
      {ev.length > 8 ? <button className="btn sm ghost" onClick={() => setAll((a) => !a)} aria-expanded={all}>{all ? 'Show fewer' : 'Show all ' + ev.length}</button> : null}
    </div></div>
  );
}
