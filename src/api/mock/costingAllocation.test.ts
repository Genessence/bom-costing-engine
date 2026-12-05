/* 5 Dec change points: Amber's real users, the Costing Manager role and costing allocation.
   The Costing Manager (Vivek Sharma) allocates approved models to the costing team (Saurabh Gupta, Harpreet Singh)
   or keeps them; he sees every request and works only on his own. A Costing Team member sees only theirs. */
import { describe, expect, it } from 'vitest';
import { createMockClient } from './mockClient';
import { freshDB } from './db';
import { canCost, can, needsCostingOwner, queueFor, seesCosts, seesRequest } from '../../domain/permissions';
import { COSTING_TEAM, emailOf, FEATURE_PRICES, LOGIN_CARDS, PEOPLE, ROLES, TEAMS } from '../../domain/seed';

const mk = () => createMockClient({ db: freshDB(), persist: false, latency: () => 0 });
/** Save a version at the server's own total (the 409 tells us the figure). */
async function saveAtServerTotal(api: ReturnType<typeof mk>, rm: string) {
  const cur = (await api.requests()).find((x) => x.id === rm)!;
  const payload = { input: { spec: cur.spec, changes: cur.changes, parts: cur.parts }, snap: freshDB().manual, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp' as const, material: 1, source: 'AICM' as const, basis: 'Q3-2026', note: '' };
  const err = await api.saveVersion(rm, { ...payload, total: 1 }).then(() => null, (e: Error) => e);
  const total = Number(/₹([\d,]+)/.exec(err?.message ?? '')?.[1].replace(/,/g, ''));
  expect(total).toBeGreaterThan(0);
  return api.saveVersion(rm, { ...payload, total });
}
const APPROVED = 'REQ-2610-008-M1'; // Whirlpool, approved, not allocated for costing
const SAURABHS = 'REQ-2611-025-M1'; // Voltas 12K, approved, allocated to Saurabh
const VIVEKS = 'REQ-2611-017-M1'; // Voltas 18K, costing, Vivek's

describe('demo users', () => {
  it('are exactly Amber\'s role holders; Vivek Sharma has two logins sharing one mailbox', () => {
    expect(Object.values(PEOPLE).map((p) => p.name + ' · ' + ROLES[p.role].label).sort()).toEqual([
      'Harpreet Singh · Costing Team', 'IT Admin · Admin', 'Mahender Kumar · R&D Head', 'Navdeep Kumar · R&D Head',
      'Satbir Singh · R&D Engineer', 'Saurabh Gupta · Costing Team', 'Vivek Sharma · Costing Manager', 'Vivek Sharma · Key Account Manager',
    ]);
    expect(LOGIN_CARDS.every((id) => PEOPLE[id])).toBe(true);
    expect(emailOf('vivek_kam')).toBe(emailOf('vivek'));
    expect(TEAMS.map((t) => t.head)).toEqual(['navdeep', 'mahender']);
    expect(TEAMS.every((t) => t.members.includes('satbir'))).toBe(true);
    expect(COSTING_TEAM).toEqual(['vivek', 'saurabh', 'harpreet']);
  });
});

describe('Costing Manager permissions', () => {
  it('inherits every Costing action and adds allocation; the team cannot allocate', () => {
    expect(can('costmgr', 'costing:write')).toBe(true);
    expect(can('costmgr', 'mail:send')).toBe(true);
    expect(can('costmgr', 'costing:allocate')).toBe(true);
    expect(can('costing', 'costing:allocate')).toBe(false);
    expect(can('lead', 'costing:allocate')).toBe(false);
    expect(seesCosts('costmgr')).toBe(true);
    const mgr = PEOPLE.vivek, saurabh = PEOPLE.saurabh;
    expect(seesRequest(mgr, { coster: 'harpreet' })).toBe(true);
    expect(seesRequest(saurabh, { coster: 'harpreet' })).toBe(false);
    expect(seesRequest(saurabh, { coster: 'saurabh' })).toBe(true);
    expect(canCost(mgr, { coster: null })).toBe(false); // he takes one only by keeping it (allocating to himself)
    expect(canCost(mgr, { coster: 'vivek' })).toBe(true);
    expect(canCost(mgr, { coster: 'harpreet' })).toBe(false); // watches it read-only
    expect(canCost(saurabh, { coster: null })).toBe(false);
    expect(needsCostingOwner({ coster: null, status: 'APPROVED' })).toBe(true);
    expect(needsCostingOwner({ coster: null, status: 'SENT' })).toBe(false);
  });
});

describe('costing allocation', () => {
  it('a Costing Team member sees only the models allocated to them; the manager sees all', async () => {
    const api = mk();
    await api.login('vivek');
    const all = (await api.requests()).map((r) => r.id);
    expect(all).toContain(APPROVED);
    expect(all).toContain(SAURABHS);
    await api.login('saurabh');
    const mine = await api.requests();
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((r) => r.coster === 'saurabh')).toBe(true);
    expect(mine.map((r) => r.id)).toContain(SAURABHS);
    // Everything about other models is gone: by id (404), customer requests, quotes, outbox, audit, activity, brands.
    await expect(api.markSeen(VIVEKS)).rejects.toMatchObject({ status: 404 });
    await expect(api.addRemark(VIVEKS, { text: 'hi' })).rejects.toMatchObject({ status: 404 });
    await expect(api.startCosting(APPROVED, 'AICM')).rejects.toMatchObject({ status: 404 });
    const groups = (await api.customerRequests()).map((g) => g.id);
    expect(groups).toContain('REQ-2611-025');
    expect(groups).not.toContain('REQ-2611-017');
    const vers = await api.versions();
    expect(vers.length).toBeGreaterThan(0);
    expect(vers.some((v) => v.req === 'REQ-2611-014-M1')).toBe(false); // Vivek's quote
    const blob = JSON.stringify([await api.audit(), await api.outbox(), await api.activity({}), await api.brands()]);
    expect(blob).not.toMatch(/REQ-2611-017|REQ-2610-008|REQ-2611-014/);
    await api.login('harpreet');
    expect((await api.requests()).some((r) => r.id === SAURABHS)).toBe(false);
  });

  it('approval goes to the manager to allocate; allocation notifies the person and only they can cost it', async () => {
    const api = mk();
    const id = 'REQ-2611-021-M1'; // LG, submitted to Mahender
    await api.login('mahender');
    await api.decide(id, true, '');
    await api.login('vivek');
    expect((await api.notifications()).some((n) => n.kind === 'decide' && n.rm === id && /Costing Manager allocates/.test(n.body))).toBe(true);
    const r = (await api.requests()).find((x) => x.id === id)!;
    expect(queueFor(PEOPLE.vivek, r)).toBe(true); // "Needs your action": to allocate
    await api.login('harpreet');
    expect((await api.notifications()).some((n) => n.rm === id)).toBe(false);
    await expect(api.allocateCosting(id, 'harpreet')).rejects.toMatchObject({ status: 403 }); // team can't allocate
    await api.login('vivek');
    await expect(api.allocateCosting(id, 'satbir')).rejects.toMatchObject({ status: 400 }); // not in costing
    await expect(api.allocateCosting('REQ-2611-019-M1', 'harpreet')).rejects.toMatchObject({ status: 409 }); // still with R&D
    const a = await api.allocateCosting(id, 'harpreet');
    expect(a.coster).toBe('harpreet');
    expect(a.hist.at(-1)).toMatchObject({ who: 'vivek', a: 'Allocated costing to Harpreet Singh' });
    // The manager now watches it: no costing work, but he still sees it.
    await expect(api.startCosting(id, 'AICM')).rejects.toMatchObject({ status: 403 });
    await expect(api.requestSpecChange(id, { key: 'noise', text: 'Please confirm noise' })).rejects.toMatchObject({ status: 403 });
    await api.login('harpreet');
    expect((await api.notifications()).some((n) => n.kind === 'allocate' && n.rm === id)).toBe(true);
    expect((await api.startCosting(id, 'AICM')).status).toBe('COSTING');
    const v = await saveAtServerTotal(api, id);
    expect(v.by).toBe('harpreet');
    await api.login('saurabh');
    await expect(api.sendMail(v.id, { to: ['buyer@customer.example'], cc: [] })).rejects.toMatchObject({ status: 404 });
    await api.login('vivek');
    await expect(api.sendMail(v.id, { to: ['buyer@customer.example'], cc: [] })).rejects.toMatchObject({ status: 403 });
    expect((await api.versions()).some((x) => x.id === v.id)).toBe(true); // he sees Harpreet's quote
  });

  it('reallocation moves the work and tells both people; the manager can keep a model or take an unallocated one', async () => {
    const api = mk();
    await api.login('vivek');
    const moved = await api.allocateCosting(SAURABHS, 'harpreet');
    expect(moved.coster).toBe('harpreet');
    expect(moved.hist.at(-1)).toMatchObject({ a: 'Reallocated costing to Harpreet Singh', n: 'Was with Saurabh Gupta' });
    await api.login('saurabh');
    expect((await api.notifications()).some((n) => n.rm === SAURABHS && /moved/.test(n.body))).toBe(true);
    expect((await api.requests()).some((r) => r.id === SAURABHS)).toBe(false);
    await api.login('vivek');
    expect((await api.allocateCosting(SAURABHS, 'vivek')).hist.at(-1)).toMatchObject({ a: 'Kept for costing' });
    // Opening or costing an unallocated model never takes it: he keeps it explicitly first.
    await expect(api.startCosting(APPROVED, 'AICM')).rejects.toMatchObject({ status: 403 });
    const still = (await api.requests()).find((r) => r.id === APPROVED)!;
    expect([still.status, still.coster ?? null]).toEqual(['APPROVED', null]);
    await api.allocateCosting(APPROVED, 'vivek');
    expect(await api.startCosting(APPROVED, 'AICM')).toMatchObject({ status: 'COSTING', coster: 'vivek' });
  });

  it('costing writes on an unallocated model are refused, and price saves are all-or-nothing', async () => {
    const api = mk();
    await api.login('vivek');
    await expect(api.saveCostEntries(APPROVED, {})).rejects.toMatchObject({ status: 403 });
    expect((await api.requests()).find((r) => r.id === APPROVED)!.coster ?? null).toBeNull();
    // the manager may still ask R&D for a spec change before allocating (it is a message, not costing work)
    expect((await api.requestSpecChange(APPROVED, { key: 'noise', text: 'Please confirm the noise level' })).remarks.at(-1)!.change).toBe(true);
    await api.allocateCosting(APPROVED, 'vivek');
    const r = (await api.requests()).find((x) => x.id === APPROVED)!;
    const cid = r.changes[0]?.id;
    if (cid) {
      await expect(api.saveCostEntries(APPROVED, { cpCost: { [cid]: 123 }, partPrice: { nope: 5 } })).rejects.toMatchObject({ status: 404 });
      expect((await api.requests()).find((x) => x.id === APPROVED)!.changes[0].cost ?? null).toBeNull(); // nothing half-written
    }
  });

  it('a quote or final on someone else\'s model is refused, also for archived and seeded versions (security review)', async () => {
    const api = mk();
    await api.login('vivek');
    const all = await api.versions();
    const harpreets = all.find((v) => v.model === 'M-LG24' && v.v === 2)!; // REQ-2512-010, costed by Harpreet
    await expect(api.markFinal(harpreets.id, true)).rejects.toMatchObject({ status: 403 });
    await expect(api.sendMail(harpreets.id, { to: ['buyer@customer.example'], cc: [] })).rejects.toMatchObject({ status: 403 });
    const archived = all.find((v) => v.req === 'REQ-2506-003')!; // no request in the system
    await expect(api.sendMail(archived.id, { to: ['buyer@customer.example'], cc: [] })).rejects.toMatchObject({ status: 409 });
    // Harpreet marks his VL18 v3 final; Saurabh cannot replace it from his own VL18 version, nor learn about it.
    await api.login('harpreet');
    const v3 = (await api.versions()).find((v) => v.model === 'M-VL18' && v.v === 3)!;
    await api.markFinal(v3.id);
    await api.login('saurabh');
    const mine = (await api.versions()).filter((v) => v.model === 'M-VL18');
    expect(mine.map((v) => v.v)).toEqual([2]); // only REQ-2509-007's quote
    const err = await api.markFinal(mine[0].id, true).catch((e: Error & { status: number }) => e);
    expect(err).toMatchObject({ status: 403 });
    expect(String((err as Error).message)).not.toMatch(/v3/);
    // his request does not show other people's shares or finals of the same model
    const r = (await api.requests()).find((x) => x.id === 'REQ-2509-007-M1')!;
    expect((r.shared ?? []).map((x) => x.v)).toEqual([2]);
    expect(r.final).toBeUndefined();
  });

  it('after a reallocation the previous person loses the model\'s notifications; a Costing Team member sees requests they logged', async () => {
    const api = mk();
    await api.login('vivek');
    await api.allocateCosting(SAURABHS, 'harpreet');
    await api.login('saurabh');
    expect((await api.notifications()).some((n) => n.rm === SAURABHS && n.kind !== 'allocate')).toBe(false);
    const g = await api.createRequest({ brand: 'Voltas', summary: 'Quick check from Costing', head: 'navdeep', due: '2026-12-20', priority: 'Low' });
    expect((await api.customerRequests()).some((x) => x.id === g.id)).toBe(true);
  });

  it('spec-change emails and remarks go to the person costing the model and the manager, not the whole team', async () => {
    const api = mk();
    const id = 'REQ-2611-025-M2'; // Voltas 18K 5S, submitted
    await api.login('mahender');
    await api.decide(id, false, 'Recheck the noise');
    await api.login('vivek');
    await api.allocateCosting('REQ-2611-025-M1', 'saurabh'); // already his: no change
    await api.login('satbir');
    await api.saveSpec(id, { fields: { noise: '39' } });
    await api.submitSpec(id);
    await api.login('vivek');
    const mail = (await api.outbox()).find((m) => m.rm === id && m.kind === 'spec-change')!;
    expect(mail.to).toEqual([emailOf('vivek')]);
  });
});
