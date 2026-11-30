/* A list of activity entries: date, person, what happened, the model and a link. Used per model (request detail,
   Brands) and on the global Activity screen. Amounts only arrive for Costing (the API leaves them out otherwise). */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { kindLabel } from '../domain/activity';
import type { ActivityEntry, ActivityFilter } from '../domain/types';
import { useLoad } from '../state/useLoad';
import { Avatar, BrandDot, Loaded, person } from './ui';

export function ActivityList({ list, showModel = true, empty = 'No activity yet.' }: { list: ActivityEntry[]; showModel?: boolean; empty?: string }) {
  if (!list.length) return <div className="empty">{empty}</div>;
  return (
    <ul className="act-list">
      {list.map((e) => (
        <li key={e.id} className={'act act-' + e.kind}>
          <time className="act-t small muted num" dateTime={e.t.replace(' ', 'T')}>{e.t.slice(0, 16)}</time>
          <span className={'act-k chip k-' + e.kind}>{kindLabel(e.kind)}</span>
          <div className="act-b">
            <Link to={e.link}><b>{e.title}</b></Link>
            {showModel && (e.modelCode || e.brand) ? <span className="small muted"> · {e.brand ? <BrandDot b={e.brand} /> : null} {e.modelCode || e.group}</span> : null}
            {e.detail ? <div className="small sub act-d">{e.detail}</div> : null}
          </div>
          <span className="act-who small">{e.who ? <><Avatar id={e.who} size={18} /> {person(e.who).name}</> : <span className="muted">System</span>}</span>
        </li>
      ))}
    </ul>
  );
}

/** Activity for one model (or filter), loaded on open. */
export function ActivityPanel({ filter, title = 'Activity', showModel = false }: { filter: ActivityFilter; title?: string; showModel?: boolean }) {
  const [list, setList] = useState<ActivityEntry[]>([]);
  const state = useLoad(async () => setList(await api.activity(filter)), [JSON.stringify(filter)]);
  return (
    <div className="panel"><div className="panel-h"><h3>{title}</h3>{state.status === 'loading' ? null : <span className="chip">{list.length}</span>}<span className="spacer"></span><Link className="small" to={'/activity?' + new URLSearchParams(Object.entries(filter).filter(([, v]) => typeof v === 'string') as [string, string][]).toString()}>Open in Activity</Link></div>
      <div className="panel-b"><Loaded state={state} text="Loading activity">{() => <ActivityList list={list} showModel={showModel} />}</Loaded></div></div>
  );
}
