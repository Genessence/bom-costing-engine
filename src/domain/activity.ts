/* Activity log: one feed per model and a global, filterable feed. Revisions, approvals and returns, costing versions,
   customer shares, the customer-approved final, reopens, change requests and remarks, each with date, person and a
   link. Pure: the caller passes what the viewer may see; amounts are only included when `costs` is set. */
import { fmt } from './format';
import type { ActivityEntry, ActivityFilter, ActivityKind, CustomerRequest, Request, Version } from './types';

export const ACTIVITY_KINDS: { k: ActivityKind; label: string }[] = [
  { k: 'request', label: 'Request logged' }, { k: 'allocate', label: 'Allocated' }, { k: 'models', label: 'Models added' },
  { k: 'revision', label: 'Spec revision' }, { k: 'approval', label: 'Approved' }, { k: 'return', label: 'Returned' },
  { k: 'costing', label: 'Costing version' }, { k: 'share', label: 'Shared with customer' }, { k: 'final', label: 'Customer approved' },
  { k: 'reopen', label: 'Reopened' }, { k: 'remark', label: 'Remark / change request' },
];
export const kindLabel = (k: ActivityKind) => ACTIVITY_KINDS.find((x) => x.k === k)?.label ?? k;

export interface ActivityInput {
  requests: Request[];
  groups: CustomerRequest[];
  /** Costing versions (Costing only; pass [] for other roles and use `Request.shared` / `final` instead). */
  versions: Version[];
  model(id: string): { brand: string; code: string } | undefined;
  costs: boolean;
}

export function buildActivity(a: ActivityInput): ActivityEntry[] {
  const out: ActivityEntry[] = [];
  let n = 0;
  const push = (e: Omit<ActivityEntry, 'id'>) => out.push({ id: 'ACT-' + ++n, ...e });
  const brandOf = (r: Request) => a.model(r.model)?.brand ?? '';
  const codeOf = (id: string) => a.model(id)?.code ?? id;
  // Shares and the final belong to the model's versions, which several requests of the model all carry: list each once.
  const once = new Set<string>();
  const first = (k: string) => (once.has(k) ? false : (once.add(k), true));

  a.groups.forEach((g) => g.hist.forEach((h) => {
    const kind: ActivityKind | null = /^Logged/.test(h.a) ? 'request' : /^Allocated/.test(h.a) ? 'allocate' : /^Added/.test(h.a) ? 'models' : null;
    if (kind) push({ t: h.t, who: h.who, kind, brand: g.brand, model: '', modelCode: '', group: g.id, title: h.a, detail: h.n || undefined, link: '/requests/' + g.id });
  }));

  a.requests.forEach((r) => {
    const base = { brand: brandOf(r), model: r.model, modelCode: codeOf(r.model), group: r.group, rm: r.id };
    r.revisions.forEach((rev, i) => push({ ...base, t: rev.t, who: rev.by, kind: 'revision', title: 'Spec Rev ' + rev.n + (i ? ' submitted' : ' (first submission)'), detail: rev.note || undefined, link: '/spec/' + r.id }));
    r.hist.forEach((h) => {
      if (/^Approved/.test(h.a)) push({ ...base, t: h.t, who: h.who, kind: 'approval', title: 'Spec approved', detail: h.n || undefined, link: '/requests/' + r.id });
      else if (/^Returned/.test(h.a)) push({ ...base, t: h.t, who: h.who, kind: 'return', title: 'Spec returned to R&D', detail: h.n || undefined, link: '/requests/' + r.id });
    });
    (r.reopens ?? []).forEach((o) => push({ ...base, t: o.t, who: o.by, kind: 'reopen', title: 'Reopened for customer changes (' + REASON[o.reason] + ')',
      detail: [o.notes, a.costs && o.targetCost ? 'Target ' + fmt.inr(o.targetCost) + ' per set' : ''].filter(Boolean).join(' · ') || undefined, link: '/requests/' + r.id }));
    r.remarks.forEach((m) => push({ ...base, t: m.t, who: m.who, kind: 'remark', title: m.change ? 'Change requested from R&D' : 'Remark', detail: m.text.slice(0, 200), link: '/spec/' + r.id + (m.key ? '?cell=' + encodeURIComponent(m.key) : '') }));
    // Shares and the final as every role sees them (no prices), when versions aren't passed.
    if (!a.costs) {
      (r.shared ?? []).filter((s) => first('s|' + r.model + '|' + s.v + '|' + s.t)).forEach((s) => push({ ...base, t: s.t, who: '', kind: 'share', title: 'v' + s.v + ' shared with the customer', link: s.mailId ? '/outbox?mail=' + s.mailId : '/requests/' + r.id, mailId: s.mailId }));
      if (r.final && first('f|' + r.model)) push({ ...base, t: r.final.t, who: r.final.by, kind: 'final', title: 'v' + r.final.v + ' customer approved (final)', link: '/requests/' + r.final.req });
    }
  });

  if (a.costs) {
    const seen = new Set<string>();
    a.versions.forEach((v) => {
      const r = a.requests.find((x) => x.id === v.req);
      const base = { brand: a.model(v.model)?.brand ?? '', model: v.model, modelCode: codeOf(v.model), group: r?.group ?? v.req, rm: r?.id };
      push({ ...base, t: v.t ?? (v.on.length > 10 ? v.on : v.on + ' 12:00'), who: v.by, kind: 'costing', title: 'Costing v' + v.v + ' saved (' + v.quarter + ')',
        detail: fmt.inr(v.total) + ' per set' + (v.period ? ' · priced for ' + v.period : '') + (v.note ? ' · ' + v.note : ''), link: r ? '/costing/' + r.id : '/history' });
      (v.shares ?? []).forEach((s) => push({ ...base, t: s.t, who: v.by, kind: 'share', title: 'v' + v.v + ' shared with the customer', detail: s.to, link: s.mailId ? '/outbox?mail=' + s.mailId : '/history', mailId: s.mailId }));
      if (v.final && !seen.has(v.id)) { seen.add(v.id); push({ ...base, t: v.final.t, who: v.final.by, kind: 'final', title: 'v' + v.v + ' customer approved (final)', detail: fmt.inr(v.total) + ' per set', link: r ? '/costing/' + r.id : '/history' }); }
    });
  }
  return out.sort((x, y) => y.t.localeCompare(x.t) || y.id.localeCompare(x.id, undefined, { numeric: true }));
}

const REASON: Record<string, string> = { cost: 'cost improvement', spec: 'spec change', other: 'other' };

export function filterActivity(list: ActivityEntry[], f: ActivityFilter = {}): ActivityEntry[] {
  return list.filter((e) => (!f.brand || e.brand === f.brand) && (!f.model || e.model === f.model || (!!f.group && !e.model && e.group === f.group))
    && (!f.from || e.t.slice(0, 10) >= f.from) && (!f.to || e.t.slice(0, 10) <= f.to)
    && (!f.kinds?.length || f.kinds.includes(e.kind)));
}
