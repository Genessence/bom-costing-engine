/* Master data: the criteria lists R&D picks from (capacity, star, chassis, compressor, motors…) and the critical
   components Costing adjusts prices on. Costing and Admin edit; R&D heads and engineers view. Every change is
   audit-logged. Values are deactivated, never deleted once a model uses them. */
import { useState, type FormEvent } from 'react';
import { api, type MdmState } from '../../api';
import { Avatar, busyLabel, Loaded, person } from '../../components/ui';
import { CRITERIA } from '../../domain/criteria';
import { can, isCosting } from '../../domain/permissions';
import { PART_SLOT_NAME } from '../../domain/seed';
import type { CriterionKey, CriticalComponent, MdmValue, PartSlot } from '../../domain/types';
import { useSession, useUser } from '../../state/session';
import { useToast } from '../../state/toasts';
import { useUiState } from '../../state/uiMemory';
import { useLoad } from '../../state/useLoad';
import { Adjustments } from './Adjustments';

type Tab = 'criteria' | 'critical' | 'adjust';

export function MasterData() {
  const u = useUser();
  const { data, refresh } = useSession();
  const [tab, setTab] = useUiState<Tab>('mdmTab', () => 'criteria');
  const state = useLoad(() => (isCosting(u.role) ? refresh('mdm', 'audit', 'adj') : refresh('mdm', 'audit')), []);
  const edit = can(u.role, 'mdm:write');
  const tabs: [Tab, string][] = [['criteria', 'Criteria lists'], ['critical', 'Critical components'], ...(isCosting(u.role) ? [['adjust', 'Price adjustments'] as [Tab, string]] : [])];
  const cur = tabs.some(([k]) => k === tab) ? tab : 'criteria';
  return (
    <Loaded state={state} text="Loading master data">{() => !data.mdm ? null : (
      <>
        <div className="page-head">
          <div className="t"><h1>Master data</h1><p>The criteria every model is tagged with, offered as dropdowns wherever a model is added or searched for, and the critical components whose prices Costing adjusts. {edit ? 'You can edit these lists; every change is logged.' : 'Read-only for your role: ask Costing or Admin to add a missing value.'}</p></div>
        </div>
        <div className="seg" role="tablist" aria-label="Master data sections" style={{ marginBottom: 14 }}>
          {tabs.map(([k, l]) => <button key={k} id={'mdt-' + k} role="tab" aria-selected={cur === k} aria-controls="mdm-pane" className={cur === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div id="mdm-pane" role="tabpanel" aria-labelledby={'mdt-' + cur}>
          {cur === 'criteria' ? <CriteriaLists st={data.mdm} edit={edit} /> : cur === 'critical' ? <CriticalList st={data.mdm} edit={edit} /> : <Adjustments />}
        </div>
        <MdmLog />
      </>
    )}</Loaded>
  );
}

function useSaver() {
  const { patch, refresh } = useSession();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<MdmState>, msg: string): Promise<boolean> => {
    setBusy(true);
    try { patch({ mdm: await fn() }); void refresh('audit'); toast(msg); setBusy(false); return true; }
    catch (e) { toast((e as Error).message, true); setBusy(false); return false; }
  };
  return { busy, run };
}

function CriteriaLists({ st, edit }: { st: MdmState; edit: boolean }) {
  const [key, setKey] = useUiState<CriterionKey>('mdmList', () => 'capacity');
  const list = st.lists.find((l) => l.key === key) ?? st.lists[0];
  const { busy, run } = useSaver();
  const [label, setLabel] = useState('');
  const [meta, setMeta] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [eLabel, setELabel] = useState('');
  const [eMeta, setEMeta] = useState('');
  const isCap = list.key === 'capacity';
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (!label.trim()) return;
    if (await run(() => api.saveMdmValue(list.key, { label, meta: meta || undefined }), 'Added ' + label.trim() + ' to ' + list.label)) { setLabel(''); setMeta(''); }
  };
  const saveEdit = async (v: MdmValue) => {
    if (await run(() => api.saveMdmValue(list.key, { id: v.id, label: eLabel, meta: eMeta, active: v.active }), 'Saved ' + eLabel.trim())) setEditing(null);
  };
  return (
    <div className="mdm-layout">
      <nav className="panel mdm-nav" aria-label="Criteria lists">
        {st.lists.map((l) => (
          <button key={l.key} aria-current={l.key === list.key ? 'true' : undefined} onClick={() => { setKey(l.key); setEditing(null); }}>
            <span>{CRITERIA.find((c) => c.key === l.key)?.label ?? l.label}</span><span className="small muted num">{l.values.filter((v) => v.active).length}</span>
          </button>
        ))}
      </nav>
      <div className="panel">
        <div className="panel-h"><h3>{list.label}</h3><span className="chip">{list.values.filter((v) => v.active).length} active</span></div>
        <div className="panel-b" style={{ overflowX: 'auto' }}>
          <table className="tbl"><caption className="sr-only">{list.label} values</caption><thead><tr><th>Value</th>{isCap ? <th>Tonnage</th> : <th>Note</th>}<th>Status</th><th className="r">Used by</th>{edit ? <th className="r">Actions</th> : null}</tr></thead><tbody>
            {list.values.map((v) => { const used = st.usage[v.id] ?? 0; const on = editing === v.id; return (
              <tr key={v.id} className={v.active ? '' : 'inactive-row'}>
                <td>{on ? <><label className="sr-only" htmlFor={'mv-l-' + v.id}>Value</label><input id={'mv-l-' + v.id} className="inp sm" value={eLabel} maxLength={60} onChange={(e) => setELabel(e.target.value)} /></> : <b>{v.label}</b>}</td>
                <td className="small">{on ? <><label className="sr-only" htmlFor={'mv-m-' + v.id}>{isCap ? 'Tonnage' : 'Note'}</label><input id={'mv-m-' + v.id} className="inp sm" value={eMeta} maxLength={30} onChange={(e) => setEMeta(e.target.value)} /></> : v.meta ?? <span className="muted">—</span>}</td>
                <td>{v.active ? <span className="chip mint">Active</span> : <span className="chip">Inactive</span>}</td>
                <td className="r small num">{used ? used + ' model' + (used > 1 ? 's' : '') : <span className="muted">Unused</span>}</td>
                {edit ? <td className="r"><span className="row-x" style={{ justifyContent: 'flex-end', gap: 6 }}>
                  {on ? <>
                    <button className="btn sm primary" disabled={busy || !eLabel.trim()} onClick={() => void saveEdit(v)}>{busyLabel(busy, 'Save', 'Saving')}</button>
                    <button className="btn sm ghost" onClick={() => setEditing(null)}>Cancel</button>
                  </> : <>
                    <button className="btn sm ghost" onClick={() => { setEditing(v.id); setELabel(v.label); setEMeta(v.meta ?? ''); }}>Edit<span className="sr-only"> {v.label}</span></button>
                    <button className="btn sm" disabled={busy} onClick={() => void run(() => api.saveMdmValue(list.key, { id: v.id, label: v.label, meta: v.meta, active: !v.active }), (v.active ? 'Deactivated ' : 'Reactivated ') + v.label)}>{v.active ? 'Deactivate' : 'Reactivate'}<span className="sr-only"> {v.label}</span></button>
                    {!used ? <button className="btn sm ghost danger-t" disabled={busy} onClick={() => void run(() => api.deleteMdmValue(list.key, v.id), 'Deleted ' + v.label)}>Delete<span className="sr-only"> {v.label}</span></button> : null}
                  </>}
                </span></td> : null}
              </tr>); })}
          </tbody></table>
          {edit ? (
            <form className="row-x" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }} onSubmit={(e) => void add(e)}>
              <label className="sr-only" htmlFor="mv-new">New value for {list.label}</label>
              <input id="mv-new" className="inp" style={{ maxWidth: 260 }} placeholder={'New ' + list.label.toLowerCase() + ' value'} value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
              <label className="sr-only" htmlFor="mv-new-m">{isCap ? 'Tonnage' : 'Note'}</label>
              <input id="mv-new-m" className="inp" style={{ maxWidth: 160 }} placeholder={isCap ? 'Tonnage, e.g. 1.5 TR' : 'Note (optional)'} value={meta} maxLength={30} onChange={(e) => setMeta(e.target.value)} />
              <button className="btn primary" disabled={busy || !label.trim()}>Add value</button>
            </form>
          ) : null}
          <p className="small muted" style={{ marginBottom: 0 }}>A deactivated value leaves the dropdowns but stays on the models and requests that already use it. Only a value no model uses can be deleted.</p>
        </div>
      </div>
    </div>
  );
}

const SLOTS = Object.keys(PART_SLOT_NAME) as PartSlot[];
function CriticalList({ st, edit }: { st: MdmState; edit: boolean }) {
  const { busy, run } = useSaver();
  const [label, setLabel] = useState('');
  const [slot, setSlot] = useState<PartSlot | ''>('');
  const [pc, setPc] = useState('');
  const scope = (c: CriticalComponent) => [c.slots.map((s) => PART_SLOT_NAME[s]).join(', '), c.pc ? 'part ' + c.pc : ''].filter(Boolean).join(' · ');
  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => api.saveCritical({ label, slots: slot ? [slot] : [], pc: pc || undefined }), 'Added ' + label.trim() + ' to the critical components')) { setLabel(''); setSlot(''); setPc(''); }
  };
  return (
    <div className="panel">
      <div className="panel-h"><h3>Critical components</h3><span className="chip">{st.critical.length}</span></div>
      <div className="panel-b" style={{ overflowX: 'auto' }}>
        <p className="small sub" style={{ marginTop: 0 }}>Components whose price moves enough to quote with an expected change. Costing enters the adjustments under Price adjustments; the last buying price always stays the base.</p>
        <table className="tbl"><thead><tr><th>Component</th><th>Covers</th>{edit ? <th className="r">Actions</th> : null}</tr></thead><tbody>
          {st.critical.map((c) => (
            <tr key={c.id}><td><b>{c.label}</b></td><td className="small">{scope(c)}</td>
              {edit ? <td className="r"><button className="btn sm ghost danger-t" disabled={busy} onClick={() => void run(() => api.removeCritical(c.id), 'Removed ' + c.label)}>Remove<span className="sr-only"> {c.label}</span></button></td> : null}</tr>
          ))}
        </tbody></table>
        {edit ? (
          <form className="row-x" style={{ marginTop: 12, flexWrap: 'wrap', gap: 8 }} onSubmit={(e) => void add(e)}>
            <label className="sr-only" htmlFor="cc-label">Component name</label>
            <input id="cc-label" className="inp" style={{ maxWidth: 220 }} placeholder="Component, e.g. EEV" value={label} maxLength={60} onChange={(e) => setLabel(e.target.value)} />
            <label className="sr-only" htmlFor="cc-slot">Part category</label>
            <select id="cc-slot" className="sel" style={{ maxWidth: 200 }} value={slot} onChange={(e) => setSlot(e.target.value as PartSlot | '')}>
              <option value="">Category…</option>{SLOTS.map((s) => <option key={s} value={s}>{PART_SLOT_NAME[s]}</option>)}
            </select>
            <span className="small muted">or</span>
            <label className="sr-only" htmlFor="cc-pc">Part code</label>
            <input id="cc-pc" className="inp" style={{ maxWidth: 180 }} placeholder="Part code" value={pc} maxLength={40} onChange={(e) => setPc(e.target.value)} />
            <button className="btn primary" disabled={busy || !label.trim() || (!slot && !pc.trim())}>Add component</button>
          </form>
        ) : null}
      </div>
    </div>
  );
}

function MdmLog() {
  const { data } = useSession();
  const rows = data.audit.filter((a) => a.obj.startsWith('Master data') || a.obj === 'Model master').slice(0, 30);
  return (
    <div className="panel" style={{ marginTop: 16 }}>
      <div className="panel-h"><h3>Change log</h3><span className="chip">{rows.length}</span></div>
      <div className="panel-b">
        {rows.length ? <ul className="tl">{rows.map((a, i) => (
          <li key={i}><span className="b"></span><div><Avatar id={a.who} size={18} /> <b>{person(a.who).name}</b> {a.a.charAt(0).toLowerCase() + a.a.slice(1)}</div><div className="w">{a.obj.replace('Master data · ', '')}, {a.t}</div></li>
        ))}</ul> : <div className="empty">No master data changes yet.</div>}
      </div>
    </div>
  );
}
