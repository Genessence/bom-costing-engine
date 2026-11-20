/* Role → modules and actions. The UI hides what a role can't do; the mock API enforces the same rules (403). */
import { ROLES } from './seed';
import type { ModuleId, Person, Request, RoleId } from './types';

export const canOpen = (role: RoleId, mod: ModuleId | 'customer'): boolean => {
  const m: ModuleId = mod === 'customer' ? 'history' : mod;
  return m === 'home' || ROLES[role].modules.includes(m);
};

export type Action =
  | 'request:create' | 'request:allocate' | 'spec:edit' | 'spec:submit' | 'spec:decide' | 'spec:internal'
  | 'costing:read' | 'costing:write' | 'commodities:write' | 'features:write' | 'sap:read' | 'simulation:write'
  | 'mail:send' | 'timeline:edit' | 'admin:read' | 'brands:read';

const ACTIONS: Record<Action, RoleId[]> = {
  'request:create': ['kam', 'costing', 'lead'],
  'request:allocate': ['lead'],
  'spec:edit': ['rnd'],
  'spec:submit': ['rnd'],
  'spec:decide': ['lead'],
  'spec:internal': ['costing'],
  'costing:read': ['costing'],
  'costing:write': ['costing'],
  'commodities:write': ['costing'],
  'features:write': ['costing'],
  'sap:read': ['costing'],
  'simulation:write': ['costing'],
  'mail:send': ['costing'],
  'timeline:edit': ['lead', 'rnd'],
  'admin:read': ['admin'],
  'brands:read': ['kam', 'lead', 'costing'],
};
export const can = (role: RoleId, action: Action): boolean => ACTIONS[action].includes(role);
/** Internal costing rows, change-point costs and new-part prices: Costing only. */
export const seesCosts = (role: RoleId): boolean => role === 'costing';

export const SPEC_EDITABLE_STATUSES = ['RND', 'ALLOCATED', 'RETURNED'] as const;
export const COSTABLE_STATUSES = ['APPROVED', 'COSTING', 'COSTED', 'SENT'] as const;

export const canEditSpec = (user: Person, r: Request): boolean =>
  user.role === 'rnd' && r.assignee === user.id && (SPEC_EDITABLE_STATUSES as readonly string[]).includes(r.status);

/** "Needs your action" queue, per role. */
export function queueFor(user: Person, r: Request): boolean {
  const role = user.role, me = user.id;
  if (role === 'lead') return r.lead === me && (r.status === 'NEW' || r.status === 'SUBMITTED');
  if (role === 'rnd') return r.assignee === me && (SPEC_EDITABLE_STATUSES as readonly string[]).includes(r.status);
  if (role === 'costing') return ['APPROVED', 'COSTING', 'COSTED'].includes(r.status);
  if (role === 'kam') return r.status === 'SENT';
  return false;
}

/** A head acts only on requests routed to them (allocate, approve, return). */
export const isHeadOf = (user: Person, r: Request): boolean => user.role === 'lead' && r.lead === user.id;

/** Who may post a remark on a request: Costing, its R&D head, its engineer, or the KAM who logged it. */
export const canRemark = (u: Person, r: Request): boolean =>
  u.role === 'costing' || isHeadOf(u, r) || (u.role === 'rnd' && r.assignee === u.id) || (u.role === 'kam' && r.kam === u.id);
/** Who may re-run the SAP match on the New Part List: the engineer while editing, or Costing before the quote is sent. */
export const canRecheck = (u: Person, r: Request): boolean => (u.role === 'costing' && r.status !== 'SENT') || canEditSpec(u, r);
