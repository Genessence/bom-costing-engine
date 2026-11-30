/* "What changed" for one model: status moves, revisions, saved spec edits (grouped per person per minute) and
   remarks, newest first. Built from the request as the API returned it, so it never holds more than the viewer may see. */
import { specLabel } from './engine';
import { diffCount, diffRevisions } from './revisions';
import type { Request } from './types';

export interface ChangeEvent { t: string; who: string; kind: 'status' | 'revision' | 'edit' | 'remark'; title: string; detail: string[]; key?: string }

const label = (k: string) => (k === 'changes' ? 'Change Point List' : k === 'parts' ? 'New Part List' : k === 'baseModel' ? 'Reference model' : specLabel(k));

export function whatChanged(r: Pick<Request, 'hist' | 'revisions' | 'specLog' | 'remarks'>): ChangeEvent[] {
  const ev: ChangeEvent[] = [];
  r.hist.forEach((h) => ev.push({ t: h.t, who: h.who, kind: 'status', title: h.a, detail: h.n ? [h.n] : [] }));
  r.revisions.forEach((rev, i) => {
    const prev = r.revisions[i - 1];
    const d = prev ? diffRevisions(prev, rev) : null;
    ev.push({ t: rev.t, who: rev.by, kind: 'revision', title: 'Rev ' + rev.n + (prev ? ' submitted' : ' (first submission)'),
      detail: d ? [diffCount(d) + ' change' + (diffCount(d) === 1 ? '' : 's') + ' from Rev ' + prev.n, ...d.fields.slice(0, 6).map((f) => f.label + ': ' + (f.from || '(blank)') + ' → ' + (f.to || '(blank)'))] : rev.note ? [rev.note] : [] });
  });
  const groups = new Map<string, ChangeEvent>();
  r.specLog.forEach((l) => {
    const g = l.who + '|' + l.t.slice(0, 16);
    const line = label(l.k) + ': ' + (String(l.from) || '(blank)') + ' → ' + (String(l.to) || '(blank)');
    const e = groups.get(g);
    if (e) { e.detail.push(line); e.title = 'Edited ' + e.detail.length + ' fields'; }
    else { const n: ChangeEvent = { t: l.t, who: l.who, kind: 'edit', title: 'Edited ' + label(l.k), detail: [line], key: l.k }; groups.set(g, n); ev.push(n); }
  });
  r.remarks.forEach((m) => ev.push({ t: m.t, who: m.who, kind: 'remark', title: (m.change ? 'Change requested by Costing' : 'Remark') + (m.key ? ' on ' + label(m.key) : ''), detail: [m.text], key: m.key }));
  return ev.sort((a, b) => b.t.localeCompare(a.t));
}
