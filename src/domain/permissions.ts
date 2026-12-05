/* Role → modules and actions. The UI hides what a role can't do; the mock API enforces the same rules (403). */
import { ROLES } from './seed';
import type { CustomerRequest, ModuleId, Person, Request, RoleId } from './types';

export const canOpen = (role: RoleId, mod: ModuleId | 'customer'): boolean => {
  const m: ModuleId = mod === 'customer' ? 'history' : mod;
  return m === 'home' || ROLES[role].modules.includes(m);
};

export type Action =
  | 'request:create' | 'request:allocate' | 'spec:edit' | 'spec:submit' | 'spec:decide' | 'spec:internal' | 'spec:requestChange'
  | 'costing:read' | 'costing:write' | 'commodities:write' | 'features:write' | 'sap:read' | 'simulation:write'
  | 'mail:send' | 'timeline:edit' | 'admin:read' | 'brands:read'
  | 'request:addModels' | 'mdm:read' | 'mdm:write' | 'model:criteria' | 'adjust:write' | 'version:final' | 'request:reopen' | 'activity:read'
  | 'costing:allocate' | 'bomMaster:read' | 'bomMaster:write';

const ACTIONS: Record<Action, RoleId[]> = {
  'request:create': ['kam', 'costing', 'lead'],
  'request:allocate': ['lead'],
  'spec:edit': ['rnd'],
  'spec:submit': ['rnd'],
  'spec:decide': ['lead'],
  // Since the 27 Nov review nobody writes the internal rows: they are generated from the spec on every R&D save.
  'spec:internal': [],
  'spec:requestChange': ['costing'],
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
  'request:addModels': ['rnd'],
  'mdm:read': ['costing', 'admin', 'lead', 'rnd'],
  'mdm:write': ['costing', 'admin'],
  'model:criteria': ['costing', 'admin', 'lead', 'rnd'],
  'adjust:write': ['costing'],
  'version:final': ['costing'],
  // The KAM sees that a model was reopened but cannot reopen it.
  'request:reopen': ['rnd', 'lead', 'costing'],
  'activity:read': ['kam', 'lead', 'rnd', 'costing', 'admin'],
  // The Costing Manager allocates approved specs to the costing team (or keeps them).
  'costing:allocate': ['costmgr'],
  // BOM Master: the BOMs fetched from SAP, cleaned by Costing over time. Others read it; the KAM does not see it.
  'bomMaster:read': ['costing', 'lead', 'rnd', 'admin'],
  'bomMaster:write': ['costing'],
};
/** The Costing Manager can do everything the Costing Team can, plus allocate. */
export const isCosting = (role: RoleId): boolean => role === 'costing' || role === 'costmgr';
export const can = (role: RoleId, action: Action): boolean =>
  ACTIONS[action].includes(role) || (role === 'costmgr' && ACTIONS[action].includes('costing'));
/** Internal costing rows, change-point costs and new-part prices: Costing only (team and manager). */
export const seesCosts = (role: RoleId): boolean => isCosting(role);

/** A Costing Team member sees only the models the Costing Manager allocated to them. Everyone else sees every request
 *  (redacted by role); the Costing Manager sees all of them, including the ones allocated to others. */
export const seesRequest = (u: Person, r: Pick<Request, 'coster'>): boolean => u.role !== 'costing' || r.coster === u.id;
/** Who may do costing work on a model: only the person it is allocated to. The Costing Manager takes a model by
 *  allocating it to himself ("Keep it"), never as a side effect of opening it; one allocated to someone else he
 *  watches read-only and can reallocate. */
export const canCost = (u: Person, r: Pick<Request, 'coster'>): boolean => isCosting(u.role) && !!r.coster && r.coster === u.id;
/** Approved and waiting for the Costing Manager to allocate. */
export const needsCostingOwner = (r: Pick<Request, 'coster' | 'status'>): boolean => !r.coster && (COSTABLE_STATUSES as readonly string[]).includes(r.status) && r.status !== 'SENT';

export const SPEC_EDITABLE_STATUSES = ['RND', 'ALLOCATED', 'RETURNED', 'REOPENED'] as const;
export const COSTABLE_STATUSES = ['APPROVED', 'COSTING', 'COSTED', 'SENT'] as const;

export const canEditSpec = (user: Person, r: Request): boolean =>
  user.role === 'rnd' && r.assignee === user.id && (SPEC_EDITABLE_STATUSES as readonly string[]).includes(r.status);

/** "Needs your action" queue, per role. */
export function queueFor(user: Person, r: Request): boolean {
  const role = user.role, me = user.id;
  if (role === 'lead') return r.lead === me && (r.status === 'NEW' || r.status === 'SUBMITTED');
  if (role === 'rnd') return r.assignee === me && (SPEC_EDITABLE_STATUSES as readonly string[]).includes(r.status);
  if (role === 'costmgr') return (r.status === 'APPROVED' && !r.coster) || (r.coster === me && ['APPROVED', 'COSTING', 'COSTED'].includes(r.status));
  if (role === 'costing') return r.coster === me && ['APPROVED', 'COSTING', 'COSTED'].includes(r.status);
  if (role === 'kam') return r.status === 'SENT';
  return false;
}

/** "Needs your action" for a customer request with no models yet: the head allocates it, the engineer adds the models. */
export function queueForGroup(user: Person, g: CustomerRequest): boolean {
  if (user.role === 'lead') return g.lead === user.id && g.status === 'NEW';
  if (user.role === 'rnd') return g.assignee === user.id && g.status === 'AWAITING';
  return false;
}

/** A head acts only on requests routed to them (allocate, approve, return). */
export const isHeadOf = (user: Person, r: Request): boolean => user.role === 'lead' && r.lead === user.id;

/** Who may post a remark on a request: Costing (the Costing Manager on any model, as oversight; a team member on
 *  their own), its R&D head, its engineer, or the KAM who logged it. */
export const canRemark = (u: Person, r: Request): boolean =>
  (isCosting(u.role) && seesRequest(u, r)) || isHeadOf(u, r) || (u.role === 'rnd' && r.assignee === u.id) || (u.role === 'kam' && r.kam === u.id);
/** Who may re-run the SAP match on the New Part List: the engineer while editing, or Costing before the quote is sent. */
export const canRecheck = (u: Person, r: Request): boolean => (canCost(u, r) && r.status !== 'SENT') || canEditSpec(u, r);
