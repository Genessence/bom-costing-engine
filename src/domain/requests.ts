/* Grouping request-models into customer requests, and the roll-up status shown on lists and the detail page. */
import { STATUS } from './seed';
import type { CustomerRequest, Request, Status } from './types';

export interface RequestGroup {
  id: string;
  models: Request[];
  /** The least advanced model's status: the request as a whole is only as far as its slowest model. */
  status: Status;
  approved: number;
  total: number;
  /** "2 of 3 models approved". */
  rollup: string;
  /** The customer request as logged (brand, summary, attachment, allocation). */
  info?: CustomerRequest;
}

/** Approved means the spec is locked: approved, in costing, costed or sent. */
export const isApproved = (s: Status) => STATUS[s].step >= 3;

export function rollupOf(models: Request[]): Pick<RequestGroup, 'status' | 'approved' | 'total' | 'rollup'> {
  const total = models.length;
  const approved = models.filter((m) => isApproved(m.status)).length;
  const status = models.reduce<Status>((a, m) => (STATUS[m.status].step < STATUS[a].step ? m.status : a), models[0]?.status ?? 'NEW');
  const sent = models.filter((m) => m.status === 'SENT').length;
  const rollup = total === 1 ? STATUS[models[0].status].label
    : sent === total ? 'All ' + total + ' models sent'
      : approved + ' of ' + total + ' models approved';
  return { status, approved, total, rollup };
}

/** Customer requests in the order the API lists them (newest first), then any request-models without one;
    models sorted by their position on the request. A request with no models yet shows its own status. */
export function groupRequests(list: Request[], groups: CustomerRequest[] = []): RequestGroup[] {
  const by = new Map<string, Request[]>();
  groups.forEach((g) => by.set(g.id, []));
  list.forEach((r) => { const g = by.get(r.group); if (g) g.push(r); else by.set(r.group, [r]); });
  return [...by.entries()].map(([id, models]) => {
    const info = groups.find((g) => g.id === id);
    if (!models.length) {
      const status: Status = info?.status === 'AWAITING' ? 'AWAITING' : 'NEW';
      return { id, models: [], status, approved: 0, total: 0, rollup: STATUS[status].label, info };
    }
    const ms = models.slice().sort((a, b) => a.n - b.n);
    return { id, models: ms, ...rollupOf(ms), info };
  });
}
