/* Activity: everything that happened to every model, filterable by brand, model, date range and action type. */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../../api';
import { ActivityList } from '../../components/ActivityFeed';
import { Loaded } from '../../components/ui';
import { ACTIVITY_KINDS } from '../../domain/activity';
import type { ActivityEntry, ActivityKind } from '../../domain/types';
import { useSession } from '../../state/session';
import { useLoad } from '../../state/useLoad';

export function Activity() {
  const { data } = useSession();
  const [sp, setSp] = useSearchParams();
  const brand = sp.get('brand') ?? '', model = sp.get('model') ?? '', from = sp.get('from') ?? '', to = sp.get('to') ?? '';
  const kinds = (sp.get('kinds') ?? '').split(',').filter(Boolean) as ActivityKind[];
  const [list, setList] = useState<ActivityEntry[]>([]);
  const filter = { brand: brand || undefined, model: model || undefined, from: from || undefined, to: to || undefined, kinds: kinds.length ? kinds : undefined };
  const state = useLoad(async () => setList(await api.activity(filter)), [sp.toString()]);
  const set = (k: string, v: string) => setSp((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); if (k === 'brand') n.delete('model'); return n; }, { replace: true });
  const toggleKind = (k: ActivityKind) => set('kinds', (kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k]).join(','));
  const brands = useMemo(() => [...new Set(data.catalog.map((m) => m.brand))].sort(), [data.catalog]);
  const models = data.catalog.filter((m) => !brand || m.brand === brand);
  const any = brand || model || from || to || kinds.length;
  return (
    <>
      <div className="page-head"><div className="t"><h1>Activity</h1>
        <p>Spec revisions, approvals, costing versions, customer shares, reopens and remarks for every model, newest first. Each entry links to where it happened.</p></div></div>
      <div className="panel" style={{ marginBottom: 14 }}><div className="panel-b act-filters">
        <div className="field"><label htmlFor="af-brand">Brand</label>
          <select id="af-brand" className="sel" value={brand} onChange={(e) => set('brand', e.target.value)}><option value="">All brands</option>{brands.map((b) => <option key={b} value={b}>{b}</option>)}</select></div>
        <div className="field"><label htmlFor="af-model">Model</label>
          <select id="af-model" className="sel" value={model} onChange={(e) => set('model', e.target.value)}><option value="">All models</option>{models.map((m) => <option key={m.id} value={m.id}>{m.code} · {m.brand}</option>)}</select></div>
        <div className="field"><label htmlFor="af-from">From</label><input id="af-from" type="date" className="inp" value={from} max={to || undefined} onChange={(e) => set('from', e.target.value)} /></div>
        <div className="field"><label htmlFor="af-to">To</label><input id="af-to" type="date" className="inp" value={to} min={from || undefined} onChange={(e) => set('to', e.target.value)} /></div>
        <fieldset className="act-kinds"><legend className="lbl">Action type</legend>
          {ACTIVITY_KINDS.map((k) => <button key={k.k} type="button" className={'chip-btn' + (kinds.includes(k.k) ? ' on' : '')} aria-pressed={kinds.includes(k.k)} onClick={() => toggleKind(k.k)}>{k.label}</button>)}
        </fieldset>
        {any ? <button className="btn sm ghost" onClick={() => setSp(new URLSearchParams(), { replace: true })}>Clear filters</button> : null}
      </div></div>
      <div className="panel"><div className="panel-h"><h3 aria-live="polite">{state.status === 'loading' ? 'Activity' : list.length + ' entr' + (list.length === 1 ? 'y' : 'ies')}</h3>{list.length >= 500 ? <span className="small muted">Showing the newest 500; narrow the filters.</span> : null}</div>
        <div className="panel-b"><Loaded state={state} text="Loading activity">{() => <ActivityList list={list} empty={any ? 'Nothing matches these filters.' : 'No activity yet.'} />}</Loaded></div></div>
    </>
  );
}
