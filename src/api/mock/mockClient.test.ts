import { beforeEach, describe, expect, it } from 'vitest';
import { createMockClient } from './mockClient';
import { freshDB } from './db';
import { inspector } from '../inspector';
import { ApiError } from '../client';
import { INTERNAL_KEYS, modelInput, quote, splitChange } from '../../domain/engine';
import { FEATURE_PRICES, MODELS, SAP_LPP } from '../../domain/seed';
import { moveMilestone } from '../../domain/timeline';
import { quarterOf } from '../../domain/cpLibrary';
import { ratesFor, spikeFor, spikes } from '../../domain/pr';
import { autoCostingSpecs, costingSpecRows } from '../../domain/costingSpecs';

const PR_NOW = ratesFor(freshDB().prLines.filter((l) => l.pc.startsWith('CMP-')));
const mk = () => createMockClient({ db: freshDB(), persist: false, latency: () => 0 });
const vl = MODELS.find((m) => m.id === 'M-VL18')!;
/** R&D fills a new model's spec with an existing model's customer rows (what "Fill spec from this model" does). */
async function fillFrom(api: ReturnType<typeof mk>, rm: string, m: (typeof MODELS)[number]) {
  const fields = Object.fromEntries(Object.entries(modelInput(m).spec).filter(([k]) => !(INTERNAL_KEYS as string[]).includes(k) && k !== 'capHL'));
  return api.saveSpec(rm, { fields });
}

describe('mock API', () => {
  beforeEach(() => inspector.clear());

  it('logs every call with method, path and status', async () => {
    const api = mk();
    await api.login('rahul');
    await api.requests();
    const log = inspector.getState().log;
    expect(log[0]).toMatchObject({ method: 'GET', path: '/api/requests', status: 200 });
    expect(log[1]).toMatchObject({ method: 'POST', path: '/api/auth/login', status: 201 });
  });

  it('returns 403 for forbidden roles and logs it', async () => {
    const api = mk();
    await api.login('rahul');
    await expect(api.allocate('REQ-2611-022-M1', 'ritika')).rejects.toMatchObject({ status: 403 });
    await expect(api.commodities('aicm')).rejects.toBeInstanceOf(ApiError);
    await expect(api.versions()).rejects.toMatchObject({ status: 403 });
    await api.login('ritika');
    await expect(api.saveVersion('REQ-2610-008-M1', {} as never)).rejects.toMatchObject({ status: 403 });
    await expect(api.chassis('i2')).rejects.toMatchObject({ status: 403 });
    await expect(api.sapLpp(['PCB-MGM-I470'])).rejects.toMatchObject({ status: 403 });
    await expect(api.saveInternal('REQ-2611-019-M1', { iEva: 'x' })).rejects.toMatchObject({ status: 403 });
    expect(inspector.getState().log[0].status).toBe(403);
  });

  it('hides internal rows, change-point costs and part prices from roles other than Costing', async () => {
    const api = mk();
    await api.login('ritika');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-024-M1')!;
    expect(r.spec.iEva).toBeUndefined();
    expect(r.ref).toEqual({ evMismatch: true, cdMismatch: false }) // flags only: never the internal wall values;
    const dk = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
    expect(dk.changes[0]).not.toHaveProperty('cost');
    await api.login('vivek');
    const full = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
    expect(full.changes[0].cost).toBe(-210);
    expect(full.spec.iEva).toBeTruthy();
  });

  it('never shows internal rows in the change log, or quoted prices in the timeline, to other roles', async () => {
    const api = mk();
    await api.login('vivek');
    await api.saveInternal('REQ-2611-019-M1', { iEva: 'secret evap summary' });
    expect((await api.requests()).find((x) => x.id === 'REQ-2611-019-M1')!.specLog.some((l) => l.k === 'iEva')).toBe(true);
    await api.login('ritika');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-019-M1')!;
    expect(r.specLog.some((l) => l.k.startsWith('i') && /^i[A-Z]/.test(l.k))).toBe(false);
    const all = await api.requests();
    expect(all.flatMap((x) => x.hist).some((h) => /₹|@/.test(h.n ?? ''))).toBe(false);
  });

  it('rejects values that do not fit the field', async () => {
    const api = mk();
    await api.login('ritika');
    await expect(api.saveSpec('REQ-2611-019-M1', { fields: { capFL: 'lots' } })).rejects.toMatchObject({ status: 400 });
    await expect(api.saveSpec('REQ-2611-019-M1', { fields: { baseModel: 'M-NOPE' } })).rejects.toMatchObject({ status: 400 });
    await expect(api.saveSpec('REQ-2611-019-M1', { fields: { baseModel: 'M-DK18' } })).resolves.toBeTruthy(); // any model with a BOM
    await expect(api.saveSpec('REQ-2611-019-M1', { fields: { ctlIduPc: 'CMP-GMCC-089A' } })).rejects.toMatchObject({ status: 400 });
    await expect(api.saveSpec('REQ-2611-019-M1', { fields: { capFL: 'TBD' } })).resolves.toBeTruthy();
  });

  it('drops a change point cost when R&D changes what the row says', async () => {
    const api = mk();
    await api.login('vivek');
    const dk = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
    expect(dk.changes[0].cost).toBe(-210);
    const db = (api as unknown as { _db(): { requests: { id: string; status: string; assignee: string }[] } })._db();
    const raw = db.requests.find((x) => x.id === 'REQ-2611-014-M1')!;
    raw.status = 'RND'; raw.assignee = 'ritika';
    await api.login('ritika');
    const same = await api.saveSpec(dk.id, { changes: dk.changes.map(({ cost: _c, ...c }) => c) }); // eslint-disable-line @typescript-eslint/no-unused-vars
    await api.login('vivek');
    expect((await api.requests()).find((x) => x.id === dk.id)!.changes[0].cost).toBe(-210);
    await api.login('ritika');
    await api.saveSpec(dk.id, { changes: same.changes.map((c) => ({ ...c, to: 'Different panel' })) });
    await api.login('vivek');
    expect((await api.requests()).find((x) => x.id === dk.id)!.changes[0].cost).toBeNull();
    await api.login('ritika');
    await expect(api.saveSpec(dk.id, { changes: [same.changes[0], same.changes[0]] })).rejects.toMatchObject({ status: 400 });
  });

  it('runs the request workflow NEW → AWAITING → RND → SUBMITTED → APPROVED → COSTING → COSTED → SENT', async () => {
    const api = mk();
    await api.login('rahul');
    const g = await api.createRequest({ brand: 'Voltas', summary: 'x', head: 'navdeep', due: '2026-12-02', priority: 'Medium' });
    expect(g).toMatchObject({ id: 'REQ-2611-027', status: 'NEW', lead: 'navdeep', assignee: null });
    await api.login('navdeep');
    expect((await api.allocateRequest(g.id, 'ritika')).status).toBe('AWAITING');
    await api.login('ritika');
    const [r] = await api.addModels(g.id, [{ code: 'VL-NEW-18K', criteria: {}, ref: 'M-VL18' }]);
    expect(r).toMatchObject({ id: 'REQ-2611-027-M1', status: 'RND', assignee: 'ritika', lead: 'navdeep' });
    await fillFrom(api, r.id, vl);
    const s = await api.saveSpec(r.id, { fields: { iseer: '4.3' } });
    expect(s.spec.iseer).toBe('4.3');
    expect(s.specLog.filter((l) => l.k === 'iseer')).toHaveLength(2);
    await expect(api.saveSpec(r.id, { fields: { iEva: 'hack' } })).rejects.toMatchObject({ status: 400 });
    expect((await api.submitSpec(r.id)).status).toBe('SUBMITTED');
    await api.login('navdeep');
    await expect(api.decide(r.id, false, '')).rejects.toMatchObject({ status: 400 });
    expect((await api.decide(r.id, true, '')).status).toBe('APPROVED');
    await api.login('vivek');
    expect((await api.startCosting(r.id, 'AICM')).status).toBe('COSTING');
    const cur = (await api.requests()).find((x) => x.id === r.id)!;
    const snap = freshDB().manual;
    const want = quote({ spec: cur.spec, changes: cur.changes, parts: cur.parts }, { snap, lpp: SAP_LPP, features: FEATURE_PRICES, pr: PR_NOW });
    const payload = { input: modelInput(vl), snap, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp' as const, material: 1, source: 'AICM' as const, basis: 'Q3-2026', note: '' };
    await expect(api.saveVersion(r.id, { ...payload, total: 1 })).rejects.toMatchObject({ status: 409 });
    const v = await api.saveVersion(r.id, { ...payload, total: want.total });
    expect(v.v).toBe(1);
    expect(v.total).toBeCloseTo(want.total, 6);
    // A frozen version reproduces its own total from what it stored.
    expect(quote(v.input, { snap: v.snap, lpp: v.lpp, features: v.features, pr: v.pr }, { priceMode: v.priceMode }).total).toBeCloseTo(v.total, 6);
    await expect(api.sendMail(v.id, { to: ['not-an-email'], cc: [] })).rejects.toMatchObject({ status: 400 });
    await expect(api.sendMail(v.id, { to: [], cc: ['a@b.co'] })).rejects.toMatchObject({ status: 400 });
    expect((await api.sendMail(v.id, { to: ['buyer@voltas.example', 'Head@Voltas.example'], cc: ['kam@amber.example'] })).status).toBe('SENT');
    const sent = (await api.outbox())[0];
    expect(sent).toMatchObject({ kind: 'quote', to: ['buyer@voltas.example', 'head@voltas.example'], cc: ['kam@amber.example'] });
    expect(sent.subject).toMatch(/quotation v1/);
    expect(sent.attachment?.name).toMatch(/_customer\.xlsx$/);
    await api.login('rahul');
    const seenByKam = (await api.outbox())[0];
    expect(seenByKam.body).not.toMatch(/₹/);
    expect(JSON.stringify([seenByKam.to, seenByKam.cc])).not.toMatch(/voltas|amber\.example/);
    expect((await api.requests()).find((x) => x.id === r.id)?.status).toBe('SENT');
  });

  it('KAM logs a request with no model selection; the engineer adds models: Awaiting models → RND', async () => {
    const api = mk();
    await api.login('rahul');
    await expect(api.createRequest({ brand: 'Voltas', summary: '', head: 'navdeep', due: '2026-12-02', priority: 'Low' })).rejects.toMatchObject({ status: 400 });
    await expect(api.createRequest({ brand: 'Voltas', summary: 'x', head: 'ritika', due: '2026-12-02', priority: 'Low' })).rejects.toMatchObject({ status: 400 });
    await expect(api.createRequest({ brand: 'Voltas', summary: 'x', head: 'deepa', due: '2026-12-02', priority: 'Low', attachment: { name: 'spec.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + btoa('not a pdf') } })).rejects.toMatchObject({ status: 400 });
    // The request input has no model field at all; an attachment must really be a PDF or Excel file.
    const g = await api.createRequest({ brand: 'Voltas', summary: 'Range refresh', head: 'deepa', due: '2026-12-02', priority: 'High', attachment: { name: 'Voltas spec.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + btoa('%PDF-1.4 demo') } });
    expect(g.status).toBe('NEW');
    expect(g.attachment?.name).toBe('Voltas spec.pdf');
    expect((await api.requests()).some((r) => r.group === g.id)).toBe(false);
    await api.login('nikhil');
    await expect(api.addModels(g.id, [{ criteria: {} }])).rejects.toMatchObject({ status: 403 }); // not allocated yet
    await api.login('deepa');
    await expect(api.allocateRequest(g.id, 'sana')).rejects.toMatchObject({ status: 400 }); // not in Deepa's team
    expect((await api.allocateRequest(g.id, 'nikhil')).status).toBe('AWAITING');
    expect((await api.file(g.attachment!.id)).meta.name).toBe('Voltas spec.pdf');
    await api.login('meera');
    await expect(api.addModels(g.id, [{ criteria: {} }])).rejects.toMatchObject({ status: 403 }); // allocated to Nikhil
    await api.login('vivek');
    await expect(api.addModels(g.id, [{ criteria: {} }])).rejects.toMatchObject({ status: 403 }); // R&D only
    await api.login('admin');
    await expect(api.file(g.attachment!.id)).rejects.toMatchObject({ status: 403 });
    await api.login('nikhil');
    expect((await api.file(g.attachment!.id)).dataUrl).toMatch(/^data:application\/pdf;base64,/);
    const made = await api.addModels(g.id, [{ criteria: {} }, { code: 'VL-X1', criteria: {}, ref: 'M-VL18' }, { name: 'Window 9K', criteria: {} }]);
    expect(made.map((m) => m.id)).toEqual([g.id + '-M1', g.id + '-M2', g.id + '-M3']);
    expect(made.every((m) => m.status === 'RND' && m.assignee === 'nikhil' && m.lead === 'deepa')).toBe(true);
    expect((await api.customerRequests()).find((x) => x.id === g.id)?.status).toBe('ACTIVE');
    await expect(api.addModels(g.id, [{ code: 'VL-X1', criteria: {} }])).rejects.toMatchObject({ status: 409 }); // code taken
    await expect(api.addModels(g.id, [{ criteria: {}, ref: 'M-NOPE' }])).rejects.toMatchObject({ status: 400 });
    // Each added model is its own model with its own spec sheet, listed in the model master.
    const { models } = await api.models();
    expect(models.filter((m) => m.custom).map((m) => m.code)).toContain('VL-X1');
    // The seeded request at "Awaiting models" works the same way.
    const seeded = (await api.customerRequests()).find((x) => x.id === 'REQ-2611-026')!;
    expect(seeded).toMatchObject({ status: 'AWAITING', assignee: 'ritika' });
  });

  it('legacy requests logged with models still allocate (all models to the engineer)', async () => {
    const api = mk();
    await api.login('navdeep');
    const g = await api.allocateRequest('REQ-2611-022', 'arjun');
    expect(g.status).toBe('ACTIVE');
    expect((await api.requests()).find((r) => r.id === 'REQ-2611-022-M1')).toMatchObject({ status: 'RND', assignee: 'arjun' });
  });

  it('a head cannot act on another team\'s request, or allocate outside the team', async () => {
    const api = mk();
    await api.login('mahendra');
    await expect(api.allocate('REQ-2611-022-M1', 'sana')).rejects.toMatchObject({ status: 403 }); // routed to Navdeep
    await expect(api.allocateRequest('REQ-2611-022', 'sana')).rejects.toMatchObject({ status: 403 });
    await expect(api.decide('REQ-2611-024-M1', false, 'not mine')).rejects.toMatchObject({ status: 403 });
    await api.login('navdeep');
    await expect(api.allocate('REQ-2611-022-M1', 'sana')).rejects.toMatchObject({ status: 400 }); // Sana is in Mahendra's team
    expect((await api.allocate('REQ-2611-022-M1', 'arjun')).assignee).toBe('arjun');
    await api.login('mahendra');
    expect((await api.decide('REQ-2611-021-M1', false, 'Recheck the blue fin')).status).toBe('RETURNED');
  });

  it('new parts are matched against SAP, and an unmatched part never blocks submit, approve, costing or a version', async () => {
    const api = mk();
    await api.login('ritika');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-019-M1')!;
    const parts = [
      { id: 'n1', pc: '', desc: 'ODU motor mtg brkt', make: '', qty: 2 },
      { id: 'n2', pc: '', desc: 'Decorative chrome strip for front panel', make: 'Local', qty: 1, weight: 0.12, material: 'Steel' as const },
    ];
    const s = await api.saveSpec(r.id, { parts, fields: { baseModel: 'M-CBU12K3S-A' } });
    expect(s.parts.map((p) => [p.match, p.pc])).toEqual([['matched', 'ITM-200101'], ['unmatched', '']]);
    expect(s.parts[0]).not.toHaveProperty('price');
    expect((await api.submitSpec(r.id)).status).toBe('SUBMITTED');
    await api.login('navdeep');
    expect((await api.decide(r.id, true, '')).status).toBe('APPROVED');
    await api.login('vivek');
    const cur = (await api.startCosting(r.id, 'AICM'));
    const snap = freshDB().manual;
    const q = quote({ spec: cur.spec, changes: cur.changes, parts: cur.parts }, { snap, lpp: SAP_LPP, features: FEATURE_PRICES, pr: PR_NOW });
    const est = q.partRows.find((p) => p.id === 'n2')!;
    expect(est.source).toBe('estimate');
    expect(est.cost).toBeGreaterThan(0);
    expect(q.partRows.find((p) => p.id === 'n1')!.source).toBe('lpp');
    const v = await api.saveVersion(r.id, { input: { spec: cur.spec, changes: cur.changes, parts: cur.parts }, snap, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp', total: q.total, material: q.material, source: 'AICM', basis: 'Q3-2026', note: '' });
    expect(v.total).toBeCloseTo(q.total, 6);
  });

  it('item master search, lookup and re-check carry no prices for any role', async () => {
    const api = mk();
    await api.login('rahul');
    const hits = await api.searchItemMaster('wifi module');
    expect(hits[0].item.pc).toBe('ITM-600501');
    expect(JSON.stringify(hits)).not.toMatch(/lpp|price|₹/i);
    expect(JSON.stringify(await api.getItem('ITM-500411'))).not.toMatch(/lpp|price/i);
    await expect(api.getItem('NOPE')).rejects.toMatchObject({ status: 404 });
    await expect(api.recheckParts('REQ-2611-017-M1')).rejects.toMatchObject({ status: 403 });
    await api.login('vivek');
    await expect(api.recheckParts('REQ-2611-014-M1')).rejects.toMatchObject({ status: 403 }); // SENT: locked
    const r = await api.recheckParts('REQ-2611-017-M1');
    expect(r.parts.length).toBeGreaterThan(0);
  });

  it('remarks only from people on the request; notes, outbox recipients and scenario audit stay with Costing', async () => {
    const api = mk();
    await api.login('deepa'); // another team's head
    await expect(api.addRemark('REQ-2611-017-M1', { text: 'hi' })).rejects.toMatchObject({ status: 403 });
    await api.login('ritika'); // not the assignee
    await expect(api.addRemark('REQ-2611-017-M1', { text: 'hi' })).rejects.toMatchObject({ status: 403 });
    await api.login('sana');
    expect((await api.addRemark('REQ-2611-017-M1', { text: 'Checked' })).remarks.at(-1)!.who).toBe('sana');
    await api.login('vivek');
    await api.saveScenario({ name: 'Copper ₹1,700', pct: { CU: 5, AL: 0, FX: 0, ST: 0, PL: 0, CP: 0, RF: 0 }, models: ['M-VL18'] });
    await expect(api.saveScenario({ name: 'x', pct: { CU: 500, AL: 0, FX: 0, ST: 0, PL: 0, CP: 0, RF: 0 }, models: ['M-VL18'] })).rejects.toMatchObject({ status: 400 });
    const v = (await api.versions()).find((x) => x.status === 'SENT')!;
    for (const who of ['rahul', 'mahendra', 'sana']) {
      await api.login(who);
      const r = (await api.requests()).find((x) => x.id === 'REQ-2611-017-M1')!;
      expect(r.note).not.toMatch(/21,500|₹/);
      expect(JSON.stringify(r.ref)).not.toMatch(/\d\.\d/);
      expect((await api.audit()).some((a) => /₹/.test(a.a + a.obj))).toBe(false);
      for (const m of (await api.outbox()).filter((x) => x.kind === 'quote')) expect(JSON.stringify(m)).not.toMatch(/@(?!ambergroupindia)/);
    }
    expect(v).toBeTruthy();
  });

  it('each submit makes a revision, emails the KAM and notifies the head and Costing with change points only', async () => {
    const api = mk();
    await api.login('ritika');
    const id = 'REQ-2611-019-M1';
    await api.saveSpec(id, { fields: { iseer: '4.4', baseModel: 'M-CBU12K3S-A' } });
    const r1 = await api.submitSpec(id);
    expect(r1.revisions.map((r) => r.n)).toEqual([1]);
    await api.login('navdeep');
    await api.decide(id, false, 'Check noise');
    await api.login('ritika');
    await api.saveSpec(id, { fields: { noise: '39' } });
    const r2 = await api.submitSpec(id);
    expect(r2.revisions.map((r) => r.n)).toEqual([1, 2]);
    await api.login('rahul');
    const mail = (await api.outbox())[0];
    expect(mail).toMatchObject({ kind: 'submit', to: ['rahul@ambergroupindia.example'], cc: ['navdeep@ambergroupindia.example'] });
    expect(mail.subject).toMatch(/Rev 2 submitted/);
    expect(mail.body).toMatch(/Indoor Noise: .* → 39/);
    expect(mail.body).not.toMatch(/₹|price|cost effect/i);
    for (const who of ['navdeep', 'vivek']) {
      await api.login(who);
      const n = (await api.notifications()).find((x) => x.kind === 'submit' && x.rm === id)!;
      expect(n.title).toMatch(/Rev 2/);
      expect(n.body).toMatch(/Indoor Noise/);
      expect(n.body).not.toMatch(/₹/);
    }
    await api.login('rahul');
    const seen = await api.markSeen(id);
    expect(seen.seenRev).toBe(2);
  });

  it('remarks notify everyone else on the request, pinned to a cell; Costing money remarks stay with Costing', async () => {
    const api = mk();
    await api.login('rahul');
    const id = 'REQ-2611-019-M1';
    await expect(api.addRemark(id, { text: 'x', key: 'iEva' })).rejects.toMatchObject({ status: 403 });
    const r = await api.addRemark(id, { text: 'Customer wants 39 dB', key: 'noise' });
    expect(r.remarks.at(-1)).toMatchObject({ who: 'rahul', key: 'noise' });
    await api.login('ritika');
    const n = (await api.notifications()).find((x) => x.kind === 'remark')!;
    expect(n).toMatchObject({ rm: id, key: 'noise' });
    await api.markRead([n.id]);
    expect((await api.notifications()).find((x) => x.id === n.id)!.read).toBe(true);
    await api.login('vivek');
    const c = await api.addRemark(id, { text: 'Panel adds ₹180 per set' });
    expect(c.remarks.at(-1)!.priv).toBe(true);
    for (const who of ['rahul', 'ritika', 'navdeep']) {
      await api.login(who);
      const rq = (await api.requests()).find((x) => x.id === id)!;
      expect(rq.remarks.some((m) => /₹/.test(m.text))).toBe(false);
      expect((await api.notifications()).some((x) => /₹/.test(x.body))).toBe(false);
    }
  });

  it('change point prices go into the library (Costing only) and are approved when the quote is sent', async () => {
    const api = mk();
    for (const who of ['rahul', 'navdeep', 'ritika']) { await api.login(who); await expect(api.cpLibrary()).rejects.toMatchObject({ status: 403 }); }
    await api.login('vivek');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-017-M1')!; // Voltas, COSTING
    const before = (await api.cpLibrary()).length;
    await api.saveCostEntries(r.id, { cpCost: { [r.changes[0].id]: -220 } });
    await api.saveCostEntries(r.id, { cpCost: { [r.changes[0].id]: -215 } });
    const lib = await api.cpLibrary();
    expect(lib).toHaveLength(before + 1);
    expect(lib.at(-1)).toMatchObject({ price: -215, quarter: 'Q4 2026', approved: false, rm: r.id, by: 'vivek' });
    const cur = (await api.requests()).find((x) => x.id === r.id)!;
    const snap = freshDB().manual;
    const q = quote({ spec: cur.spec, changes: cur.changes, parts: cur.parts }, { snap, lpp: SAP_LPP, features: FEATURE_PRICES, pr: PR_NOW });
    const v = await api.saveVersion(r.id, { input: { spec: cur.spec, changes: cur.changes, parts: cur.parts }, snap, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp', total: q.total, material: q.material, source: 'AICM', basis: 'Q3-2026', note: '' });
    await api.sendMail(v.id, { to: ['buyer@voltas.example'], cc: [] });
    expect((await api.cpLibrary()).at(-1)!.approved).toBe(true);
  });

  it('PR lines are Costing only; a simulated PR line becomes a spike; the audit log carries no rate', async () => {
    const api = mk();
    for (const who of ['rahul', 'navdeep', 'ritika', 'admin']) {
      await api.login(who);
      await expect(api.prLines()).rejects.toMatchObject({ status: 403 });
      await expect(api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'x', date: '2026-11-20', qty: 1, rate: 1 })).rejects.toMatchObject({ status: 403 });
    }
    await api.login('vivek');
    const seeded = await api.prLines();
    for (const pc of ['CMP-GMCC-089A', 'CMP-GMCC-108A', 'CMP-GMCC-133A']) expect(new Set(seeded.filter((l) => l.pc === pc).map((l) => quarterOf(l.date))).size).toBe(5);
    expect(spikes(seeded).filter((x) => x.dir).map((x) => [x.pc, x.dir])).toEqual([['OFM-WEL-165', 'up'], ['PCB-MGM-I330', 'down']]);
    await expect(api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'Welling', date: '20-11-2026', qty: 1, rate: 900 })).rejects.toMatchObject({ status: 400 });
    await expect(api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'Welling', date: '2026-11-20', qty: 1, rate: -5 })).rejects.toMatchObject({ status: 400 });
    await expect(api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'Welling', date: '2026-13-40', qty: 1, rate: 900 })).rejects.toMatchObject({ status: 400 });
    await expect(api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'Welling', date: '2027-01-05', qty: 1, rate: 900 })).rejects.toMatchObject({ status: 400 });
    await api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'Welling', date: '2026-11-11', qty: 1000, rate: 930, test: true });
    expect(await api.removeTestPrLines()).toBe(1);
    await api.addPrLine({ pc: 'OFM-WEL-120', vendor: 'Welling', date: '2026-11-11', qty: 1000, rate: 930 });
    const s = spikeFor(await api.prLines(), 'OFM-WEL-120')!;
    expect(s.dir).toBe('up');
    await api.login('rahul');
    expect((await api.audit()).some((a) => /₹|930/.test(a.a + a.obj))).toBe(false);
  });

  it('Brands: Voltas has 5 models each with 1–3 approved specs and 2–4 revisions; quotes and costs are Costing only', async () => {
    const api = mk();
    for (const who of ['ritika', 'admin']) { await api.login(who); await expect(api.brands()).rejects.toMatchObject({ status: 403 }); await expect(api.brandSpecs('M-VL18')).rejects.toMatchObject({ status: 403 }); }
    await api.login('vivek');
    const list = await api.brands();
    const voltas = list.find((b) => b.brand === 'Voltas')!;
    expect(voltas.models.map((m) => m.id).sort()).toEqual(['M-VL12', 'M-VL18', 'M-VL18-5S', 'M-VL22', 'M-VL18-HC'].sort());
    expect(list.filter((b) => b.brand !== 'Voltas' && b.approved > 0).length).toBeGreaterThanOrEqual(2);
    for (const m of voltas.models) {
      const specs = await api.brandSpecs(m.id);
      expect(specs.length).toBeGreaterThanOrEqual(1);
      expect(specs.length).toBeLessThanOrEqual(3);
      expect(specs.map((x) => x.approvedOn)).toEqual(specs.map((x) => x.approvedOn).sort().reverse());
      specs.filter((x) => x.rm.startsWith('REQ-25') || x.rm.startsWith('REQ-260')).forEach((x) => { expect(x.request.revisions.length).toBeGreaterThanOrEqual(2); expect(x.request.revisions.length).toBeLessThanOrEqual(4); });
    }
    expect((await api.brandSpecs('M-VL18')).some((x) => x.quote)).toBe(true);
    await expect(api.brandSpecs('nope')).rejects.toMatchObject({ status: 404 });
    for (const who of ['rahul', 'navdeep']) {
      await api.login(who);
      const specs = await api.brandSpecs('M-VL18');
      const raw = JSON.stringify(specs);
      expect(specs.some((x) => x.quote)).toBe(false);
      expect(raw).not.toMatch(/"(cost|price|total|iEva|iCond)"\s*:/);
      expect(raw).not.toMatch(/₹/);
      specs.forEach((x) => { INTERNAL_KEYS.forEach((k) => expect(x.request.spec).not.toHaveProperty(k)); x.request.revisions.forEach((rv) => INTERNAL_KEYS.forEach((k) => expect(rv.spec).not.toHaveProperty(k))); });
    }
  });

  it('Costing Specification overrides are flagged and audit-logged for Costing only', async () => {
    const api = mk();
    await api.login('ritika');
    await expect(api.saveInternal('REQ-2611-017-M1', { iEva: 'x' })).rejects.toMatchObject({ status: 403 });
    await api.login('vivek');
    const id = 'REQ-2611-017-M1';
    const before = (await api.requests()).find((r) => r.id === id)!;
    const auto = autoCostingSpecs(before.spec);
    expect(costingSpecRows(before.spec).filter((r) => r.overridden)).toEqual([]);
    await api.saveInternal(id, { iEva: auto.iEva.replace(/[\d.]+IGT/, '0.28IGT') });
    const after = (await api.requests()).find((r) => r.id === id)!;
    const row = costingSpecRows(after.spec).find((r) => r.k === 'iEva')!;
    expect(row.overridden).toBe(true);
    expect(row.mismatch).toMatch(/0.28 here/);
    const log = (await api.audit()).find((a) => /overridden: Evaporator/.test(a.a))!;
    expect(log).toMatchObject({ who: 'vivek', costing: true });
    expect(log.obj).toMatch(/→ .*0\.28IGT/);
    await api.saveInternal(id, { iEva: '' });
    expect((await api.audit()).some((a) => /reset to shorthand: Evaporator/.test(a.a))).toBe(true);
    for (const who of ['rahul', 'mahendra', 'sana']) {
      await api.login(who);
      expect((await api.audit()).some((a) => a.costing || /Costing Specification/.test(a.a))).toBe(false);
      const r = (await api.requests()).find((q) => q.id === id)!;
      INTERNAL_KEYS.forEach((k) => expect(r.spec).not.toHaveProperty(k));
      expect(r.specLog.some((l) => INTERNAL_KEYS.includes(l.k))).toBe(false);
    }
  });

  it('a version priced at an older PR quarter saves and freezes that quarter; rate/scope split counts the PR move as rate', async () => {
    const api = mk();
    await api.login('vivek');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-017-M1')!;
    const snap = freshDB().manual;
    const lines = freshDB().prLines.filter((l) => l.pc.startsWith('CMP-'));
    const old = ratesFor(lines, 'Q4 2025');
    const input = { spec: r.spec, changes: r.changes, parts: r.parts };
    const q = quote(input, { snap, lpp: SAP_LPP, features: FEATURE_PRICES, pr: old });
    const base = { input, snap, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp' as const, material: q.material, source: 'AICM' as const, basis: 'Q3-2026', note: '' };
    await expect(api.saveVersion(r.id, { ...base, total: q.total, prQuarter: 'Q9 2030' })).rejects.toMatchObject({ status: 400 });
    const v = await api.saveVersion(r.id, { ...base, total: q.total, prQuarter: 'Q4 2025' });
    expect(v).toMatchObject({ prQuarter: 'Q4 2025' });
    expect(v.total).toBeCloseTo(q.total, 6);
    const now = quote(input, { snap, lpp: SAP_LPP, features: FEATURE_PRICES, pr: PR_NOW });
    const split = splitChange(v, { snap, total: now.total, pr: PR_NOW });
    expect(split.scope).toBeCloseTo(0, 6);
    expect(split.rate).toBeCloseTo(now.total - v.total, 6);
    expect(split.rate).toBeGreaterThan(0);
  });

  it('a lead cannot approve the seeded 22K 5S INV while required fields are blank or a TBD has no owner', async () => {
    const api = mk();
    await api.login('navdeep');
    await expect(api.decide('REQ-2611-024-M1', true, '')).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/Condenser: Wall thickness/) });
    expect((await api.decide('REQ-2611-024-M1', false, 'Fill condenser wall and the R32 charge owner')).status).toBe('RETURNED');
    await api.login('ritika');
    await api.saveSpec('REQ-2611-024-M1', { fields: { cdWall: '0.24', baseModel: 'M-CBU22K3S' }, tbd: { rfCharge: { owner: 'ritika', due: '2026-11-22' } } });
    await api.submitSpec('REQ-2611-024-M1');
    await api.login('navdeep');
    expect((await api.decide('REQ-2611-024-M1', true, '')).status).toBe('APPROVED');
  });

  it('keeps costing entries when R&D edits the change point and new part lists', async () => {
    const api = mk();
    await api.login('ritika');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-019-M1')!; // Godrej, RND, assigned to Ritika
    const parts = [...r.parts, { id: 'NEW1', pc: 'GD-XTR', desc: 'Extra badge', make: 'Label vendor', qty: 2 }];
    const out = await api.saveSpec(r.id, { parts, changes: [{ id: 'C1', label: 'Display', from: 'LED', to: 'Hidden LED' }] });
    expect(out.parts).toHaveLength(r.parts.length + 1);
    await expect(api.saveSpec(r.id, { parts: [{ id: 'x', pc: '', desc: '', make: '', qty: 1 }] })).rejects.toMatchObject({ status: 400 });
    await expect(api.saveSpec(r.id, { tbd: { power: { owner: 'nobody', due: 'soon' } } })).rejects.toMatchObject({ status: 400 });
  });

  it('validates pictures', async () => {
    const api = mk();
    await api.login('ritika');
    await expect(api.uploadPicture('REQ-2611-019-M1', 'idu', 'data:text/html;base64,PHNjcmlwdD4=')).rejects.toMatchObject({ status: 400 });
    await expect(api.uploadPicture('REQ-2611-019-M1', 'idu', 'data:image/png;base64,' + 'A'.repeat(800_000))).rejects.toMatchObject({ status: 413 });
    const ok = await api.uploadPicture('REQ-2611-019-M1', 'idu', 'data:image/png;base64,iVBORw0KGgo=');
    expect(ok.pics.idu).toMatch(/^data:image\/png/);
  });

  it('serves the model master, timelines, parts and LPP; validates timeline edits', async () => {
    const api = mk();
    await api.login('navdeep');
    const mm = await api.models();
    expect(mm.models.filter((m) => m.scheduleRow)).toHaveLength(6);
    const t = mm.timelines['M-CBU12K3S-A'];
    expect(t[1].date).toBe('2025-06-30');
    const moved = moveMilestone(t, 1, '2025-07-05');
    expect(moved[2].date).toBe('2025-07-12');
    expect((await api.saveTimeline('M-CBU12K3S-A', moved))[2].date).toBe('2025-07-12');
    await expect(api.saveTimeline('M-CBU12K3S-A', moved.slice(1))).rejects.toMatchObject({ status: 400 });
    expect((await api.parts()).some((p) => p.make === 'Megmeet')).toBe(true);
    await api.login('vivek');
    const lpp = await api.sapLpp(['PCB-MGM-I470', 'UNKNOWN']);
    expect(Object.keys(lpp)).toEqual(['PCB-MGM-I470']);
    await expect(api.saveFeaturePrices({ WIFI: -5 })).rejects.toMatchObject({ status: 400 });
    expect((await api.saveFeaturePrices({ WIFI: 400 })).WIFI).toBe(400);
  });

  it('sends no costing data to other roles from any GET', async () => {
    const api = mk();
    for (const uid of ['rahul', 'ritika', 'navdeep']) {
      await api.login(uid);
      const blob = JSON.stringify([await api.requests(), await api.models(), await api.parts()]);
      expect(blob, uid).not.toMatch(/"cost":|"price":|"cpFactor":|"iEva":/);
    }
  });

  it('Costing prices change points and new parts on the request; null clears', async () => {
    const api = mk();
    await api.login('vivek');
    const dk = (await api.requests()).find((x) => x.id === 'REQ-2610-008-M1') ?? (await api.requests()).find((x) => x.changes.length && ['APPROVED', 'COSTING', 'COSTED', 'SENT'].includes(x.status))!;
    const cid = dk.changes[0]?.id;
    if (cid) {
      expect((await api.saveCostEntries(dk.id, { cpCost: { [cid]: -300 } })).changes[0].cost).toBe(-300);
      expect((await api.saveCostEntries(dk.id, { cpCost: { [cid]: null } })).changes[0].cost).toBeNull();
    }
    await expect(api.saveCostEntries(dk.id, { partPrice: { nope: 5 } })).rejects.toMatchObject({ status: 404 });
    await api.login('ritika');
    await expect(api.saveCostEntries(dk.id, {})).rejects.toMatchObject({ status: 403 });
  });

  it('returns copies, not live references', async () => {
    const api = mk();
    await api.login('vivek');
    const a = await api.requests();
    a[0].note = 'mutated';
    expect((await api.requests())[0].note).not.toBe('mutated');
  });

  it('manual upload loads the sheet; reset restores the seed', async () => {
    const api = mk();
    await api.login('vivek');
    await api.uploadManual('Rates_Q4_FY27.xlsx');
    expect((await api.commodities('manual')).manual.CU).toBe(15000);
    await api.resetDemo();
    expect((await api.commodities('manual')).manual.CU).toBe(14101.73);
  });

describe('spec edit notifications', () => {
  it('tells the KAM and the R&D head about saved edits (one per request, updated on each save) and about the submit', async () => {
    const api = mk();
    await api.login('ritika');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-019-M1')!;
    const kam = r.kam ?? 'rahul', head = r.lead!;
    await api.saveSpec(r.id, { fields: { noise: '37' } });
    await api.saveSpec(r.id, { fields: { iseer: '4.4' } });
    for (const p of [kam, head]) {
      await api.login(p);
      const ns = (await api.notifications()).filter((n) => n.rm === r.id && n.kind === 'edit');
      expect(ns).toHaveLength(1);
      expect(ns[0].body).toMatch(/Indoor Noise|noise/i);
      expect(ns[0].body).toMatch(/ISEER/i);
      expect(ns[0].key).toBe('iseer');
      expect(ns[0].body).not.toMatch(/₹|cost|price/i);
    }
    await api.login('ritika');
    expect((await api.notifications()).some((n) => n.kind === 'edit')).toBe(false); // not to the editor
    await api.submitSpec(r.id);
    await api.login(kam);
    expect((await api.notifications()).some((n) => n.rm === r.id && n.kind === 'submit')).toBe(true);
    // After the submit the KAM still gets the changed fields to highlight.
    const after = (await api.requests()).find((x) => x.id === r.id)!;
    const { liveChanges } = await import('../../domain/revisions');
    expect(Object.keys(liveChanges(after))).toEqual(expect.arrayContaining(['noise', 'iseer']));
  });
});
});
