/* 27 Nov review (Amber): model selection by R&D, criteria master data, similar models, optional reference,
   Costing read-only specs, spec-change emails, activity, new-part pricing, critical-component adjustments,
   customer-approved versions and the reopen loop. */
import { describe, expect, it } from 'vitest';
import { createMockClient } from './mockClient';
import { freshDB } from './db';
import { CRITERION_KEYS, labelOf, optionsFor, valueId } from '../../domain/criteria';
import { COSTING_MANAGERS, emailOf, FEATURE_PRICES, MODELS } from '../../domain/seed';
import { scoreModels } from '../../domain/similar';

import { prefillSpec } from '../../domain/prefill';
import { INTERNAL_KEYS, splitChange, validateSpec } from '../../domain/engine';
import { autoCostingSpecs, costingSpecRows } from '../../domain/costingSpecs';
import { readFileSync } from 'node:fs';
import type { Request } from '../../domain/types';

/** Save a version at the server's own total (the 409 tells us the figure). */
export async function saveAtServerTotal(api: ReturnType<typeof mk>, rm: string, extra: Record<string, unknown> = {}) {
  const snap = freshDB().manual;
  const cur = (await api.requests()).find((x) => x.id === rm)!;
  const payload = { input: { spec: cur.spec, changes: cur.changes, parts: cur.parts }, snap, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp' as const, material: 1, source: 'AICM' as const, basis: 'Q3-2026', note: '', ...extra };
  const err = await api.saveVersion(rm, { ...payload, total: 1 }).then(() => null, (e: Error) => e);
  const total = Number(/₹([\d,]+)/.exec(err?.message ?? '')?.[1].replace(/,/g, ''));
  expect(total).toBeGreaterThan(0);
  return api.saveVersion(rm, { ...payload, total });
}
/** R&D fills an added model with a reference's customer rows, without marking them as prefilled. */
async function fillLike(api: ReturnType<typeof mk>, rm: string, modelId: string) {
  const ref = await api.referenceSpec(modelId);
  const { baseModel: _b, model: _m, capHL: _c, ...fields } = ref; // eslint-disable-line @typescript-eslint/no-unused-vars
  return api.saveSpec(rm, { fields });
}

const mk = () => createMockClient({ db: freshDB(), persist: false, latency: () => 0 });

/** The Costing Manager keeps a model (allocates it to himself) and starts costing it. */
async function keepAndStart(api: ReturnType<typeof mk>, id: string, src: 'AICM' | 'Manual') {
  await api.allocateCosting(id, 'vivek');
  return api.startCosting(id, src);
}

describe('criteria master data', () => {
  it('every seeded model is tagged with every criterion, from active values', () => {
    const db = freshDB();
    MODELS.forEach((m) => CRITERION_KEYS.forEach((k) => {
      const id = m.criteria[k];
      expect(id, m.id + ' ' + k).toBeTruthy();
      expect(db.mdm.find((l) => l.key === k)!.values.some((v) => v.id === id && v.active), m.id + ' ' + id).toBe(true);
    }));
  });

  it('Costing and Admin edit, R&D views, the KAM cannot open it; every change is audit-logged', async () => {
    const api = mk();
    await api.login('vivek_kam');
    await expect(api.mdm()).rejects.toMatchObject({ status: 403 });
    await api.login('satbir');
    expect((await api.mdm()).lists.map((l) => l.key)).toEqual(CRITERION_KEYS);
    await expect(api.saveMdmValue('capacity', { label: '30K', meta: '2.5 TR' })).rejects.toMatchObject({ status: 403 });
    await api.login('admin');
    const st = await api.saveMdmValue('capacity', { label: '30K', meta: '2.5 TR' });
    expect(st.lists.find((l) => l.key === 'capacity')!.values.map((v) => v.label)).toEqual(['9K', '12K', '18K', '22K', '24K', '30K']);
    await expect(api.saveMdmValue('capacity', { label: '30k' })).rejects.toMatchObject({ status: 409 }); // duplicate
    await api.login('vivek');
    await api.saveMdmValue('capacity', { id: valueId('capacity', '30K'), label: '30K', meta: '2.5 TR (demo)' });
    const log = (await api.audit()).filter((a) => a.obj === 'Master data · Capacity').map((a) => a.who + ': ' + a.a);
    expect(log).toEqual(['vivek: Changed the note on 30K: 2.5 TR → 2.5 TR (demo)', 'admin: Added 30K (2.5 TR)']);
  });

  it('a deactivated value disappears from dropdowns but stays on old records; a used value cannot be deleted', async () => {
    const api = mk();
    await api.login('vivek');
    const a20 = valueId('oduCh', 'A20');
    let st = await api.saveMdmValue('oduCh', { id: a20, label: 'A20', active: false });
    expect(optionsFor(st.lists, 'oduCh').map((v) => v.label)).toEqual(['A20-A', 'A22+Ext', 'A24', 'A28']);
    // A record that already has A20 keeps it, labelled, and its own dropdown still offers it.
    const { models } = await api.models();
    const gd = models.find((m) => m.id === 'M-GD12')!;
    expect(gd.criteria.oduCh).toBe(a20);
    expect(labelOf(st.lists, 'oduCh', gd.criteria.oduCh)).toBe('A20');
    expect(optionsFor(st.lists, 'oduCh', gd.criteria.oduCh).map((v) => v.label)).toContain('A20');
    expect(st.usage[a20]).toBeGreaterThan(0);
    await expect(api.deleteMdmValue('oduCh', a20)).rejects.toMatchObject({ status: 409 });
    // Re-saving that record's criteria keeps the inactive value; a new model can't pick it.
    expect((await api.saveModelCriteria('M-GD12', gd.criteria)).criteria.oduCh).toBe(a20);
    await api.login('satbir');
    await expect(api.addModels('REQ-2611-026', [{ criteria: { oduCh: a20 } }])).rejects.toMatchObject({ status: 400 });
    await expect(api.addModels('REQ-2611-026', [{ criteria: { oduCh: 'oduCh:A99' } }])).rejects.toMatchObject({ status: 400 }); // not in the list
    await api.login('vivek');
    st = await api.saveMdmValue('star', { label: '2' });
    st = await api.deleteMdmValue('star', valueId('star', '2'));
    expect(st.lists.find((l) => l.key === 'star')!.values.map((v) => v.label)).toEqual(['3', '4', '5']);
    expect((await api.audit()).some((a) => a.a === 'Deactivated A20' && a.obj === 'Master data · Chassis ODU')).toBe(true);
  });

  it('criteria on an added model fill its spec (tonnage, star, chassis, compressor and motor part codes)', async () => {
    const api = mk();
    await api.login('satbir');
    const [r] = await api.addModels('REQ-2611-026', [{ criteria: {
      capacity: valueId('capacity', '18K'), star: valueId('star', '5'), type: valueId('type', 'Split'), tech: valueId('tech', 'Inverter'),
      iduCh: valueId('iduCh', 'i2'), oduCh: valueId('oduCh', 'A24'), compressor: valueId('compressor', 'KSN108D49UFZ31'),
      ifm: valueId('ifm', 'WELLING CU ZKFP-57-8-6 Copper'), ofm: valueId('ofm', 'WELLING ZKSP-120-8-1'),
    } }]);
    expect(r.spec).toMatchObject({ ton: '1.5T', star: '5S', cat: 'SAC', iduCh: 'i2', oduCh: 'A24', cpModel: 'KSN108D49UFZ31', cpPc: 'CMP-GMCC-108B', ifmPc: 'IFM-WEL-57CU', ofmPc: 'OFM-WEL-120', baseModel: '' });
    expect((await api.models()).models.find((m) => m.id === r.model)).toMatchObject({ code: 'DA-NEW-18K-5S', k: '18K', star: 5, custom: true });
  });
});

describe('find similar existing model', () => {
  it('scores every model with a BOM and returns the expected top matches for two seeded criteria sets', async () => {
    const api = mk();
    await api.login('satbir');
    expect(await api.similarModels({})).toEqual([]); // criteria are optional; nothing to score without one
    // Set 1: 18K, 5-star. Full matches first, the most recently costed leading; then the best partial match.
    const a = await api.similarModels({ capacity: valueId('capacity', '18K'), star: valueId('star', '5') });
    expect(a.map((h) => h.id + ' ' + h.score + '/' + h.of)).toEqual(['M-DK18 2/2', 'M-CBU18K5S 2/2', 'M-CBU18K5S-HC 2/2', 'M-VL18-HC 2/2', 'M-VL18-5S 2/2', 'M-HT18 1/2']);
    expect(a[0]).toMatchObject({ code: 'DK-FTKM18-5S', brand: 'Daikin', hasBom: true, lastCosted: '2026-10-16', ticks: { capacity: true, star: true } });
    expect(a[5].ticks).toEqual({ capacity: true, star: false });
    // Set 2: 12K on i2 + A20 with the KSN89D21 compressor.
    const b = await api.similarModels({ capacity: valueId('capacity', '12K'), iduCh: valueId('iduCh', 'i2'), oduCh: valueId('oduCh', 'A20'), compressor: valueId('compressor', 'KSN89D21UEZ31') });
    expect(b.map((h) => h.id + ' ' + h.score + '/' + h.of)).toEqual(['M-GD12 3/4', 'M-CBU12K3S-A 3/4', 'M-VL12 3/4', 'M-WP12 2/4', 'M-CBU12K3S-B 2/4', 'M-DK18 1/4']);
    expect(b[0].ticks).toEqual({ capacity: true, iduCh: false, oduCh: true, compressor: true });
    // No prices for R&D (nor the KAM); Costing sees the last quote.
    expect(JSON.stringify(a)).not.toMatch(/lastQuote|total/);
    await api.login('vivek_kam');
    expect(JSON.stringify(await api.similarModels({ capacity: valueId('capacity', '18K') }))).not.toMatch(/lastQuote|total/);
    await api.login('vivek');
    const c = await api.similarModels({ capacity: valueId('capacity', '18K'), star: valueId('star', '5') });
    expect(c[0].lastQuote).toMatchObject({ v: 3, on: '2026-10-16' });
    expect(c[0].lastQuote!.total).toBeGreaterThan(20000);
    await expect(api.similarModels({ capacity: 'capacity:99K' })).rejects.toMatchObject({ status: 400 });
  });

  it('pure scoring: ties broken by last costed date then code; zero-score models left out', () => {
    const list = [
      { id: 'a', code: 'A', criteria: { star: 'star:5' } },
      { id: 'b', code: 'B', criteria: { star: 'star:5' }, lastCosted: '2026-01-01' },
      { id: 'c', code: 'C', criteria: { star: 'star:3' } },
    ];
    expect(scoreModels({ star: 'star:5' }, list).map((x) => x.m.id)).toEqual(['b', 'a']);
  });

  it('each ticked match becomes a new model with that match as its reference', async () => {
    const api = mk();
    await api.login('satbir');
    const made = await api.addModels('REQ-2611-026', [{ criteria: {}, ref: 'M-DK18' }, { criteria: {}, ref: 'M-CBU18K5S' }]);
    expect(made.map((r) => r.spec.baseModel)).toEqual(['M-DK18', 'M-CBU18K5S']);
    expect(new Set(made.map((r) => r.model)).size).toBe(2);
  });
});

describe('reference model optional, prefill from a reference', () => {
  it('a brand-new model with no reference can be submitted, approved and costed (from the chassis BOM)', async () => {
    const api = mk();
    await api.login('satbir');
    const [r] = await api.addModels('REQ-2611-026', [{ criteria: { capacity: valueId('capacity', '18K') } }]);
    expect(r.spec.baseModel).toBe('');
    const filled = await fillLike(api, r.id, 'M-DK18');
    expect(filled.spec.baseModel).toBe('');
    expect(validateSpec(filled.spec, filled.tbd).blockers).toEqual([]);
    expect((await api.submitSpec(r.id)).status).toBe('SUBMITTED');
    await api.login('navdeep');
    expect((await api.decide(r.id, true, '')).status).toBe('APPROVED');
    await api.login('vivek');
    await keepAndStart(api, r.id, 'AICM');
    const v = await saveAtServerTotal(api, r.id);
    expect(v).toMatchObject({ v: 1, model: r.model });
    expect(v.total).toBeGreaterThan(10000);
  });

  it('prefill copies values, marks them "From reference", and does not overwrite without confirmation', async () => {
    const api = mk();
    await api.login('satbir');
    const [r] = await api.addModels('REQ-2611-026', [{ criteria: {}, ref: 'M-DK18' }]);
    await api.saveSpec(r.id, { fields: { iseer: '9.9' } }); // the engineer's own value
    const ref = await api.referenceSpec('M-DK18');
    expect(Object.keys(ref).some((k) => /^i[A-Z]/.test(k) && !['iseer'].includes(k))).toBe(false); // no internal rows
    // Pure plan: blanks filled, the filled cell is a conflict and left alone.
    const plan = prefillSpec((await api.requests()).find((x) => x.id === r.id)!.spec, ref);
    expect(plan.conflicts).toContain('iseer');
    expect(plan.fields.iseer).toBeUndefined();
    expect(plan.filled.length).toBeGreaterThan(40);
    // The server refuses to overwrite without the confirmation…
    const forced = prefillSpec((await api.requests()).find((x) => x.id === r.id)!.spec, ref, true);
    await expect(api.saveSpec(r.id, { fields: forced.fields, prefill: { from: 'M-DK18', keys: forced.filled } })).rejects.toMatchObject({ status: 409 });
    // …and refuses values that aren't the reference's.
    await expect(api.saveSpec(r.id, { fields: { ...plan.fields, cdRows: '99' }, prefill: { from: 'M-DK18', keys: [...plan.filled, 'cdRows'] } })).rejects.toMatchObject({ status: 400 });
    let s: Request = await api.saveSpec(r.id, { fields: plan.fields, prefill: { from: 'M-DK18', keys: plan.filled } });
    expect(s.spec.iseer).toBe('9.9');
    expect(s.prefill?.iseer).toBeUndefined();
    expect(s.prefill?.cdRows).toBe('M-DK18');
    expect(Object.keys(s.prefill ?? {})).toHaveLength(plan.filled.length);
    // Editing a prefilled cell clears its mark; confirming overwrites the conflict.
    s = await api.saveSpec(r.id, { fields: { cdRows: '3' } });
    expect(s.prefill?.cdRows).toBeUndefined();
    s = await api.saveSpec(r.id, { fields: { iseer: ref.iseer }, prefill: { from: 'M-DK18', keys: ['iseer'], overwrite: true } });
    expect(s.spec.iseer).toBe(ref.iseer);
    expect(s.prefill?.iseer).toBe('M-DK18');
    // Change points are worked out against the reference as before.
    expect(s.spec.baseModel).toBe('M-DK18');
  });

  it('the reference is no longer a completeness blocker', () => {
    const spec = { ...MODELS[0].criteria }; // anything with baseModel blank
    expect(validateSpec({ ...spec, baseModel: '' }, {}).requiredBlank).not.toContain('baseModel');
  });
});

describe('Costing cannot edit specs', () => {
  it('every spec write from a non-R&D role is a 403; R&D saves regenerate the Costing Specifications', async () => {
    const api = mk();
    const id = 'REQ-2611-019-M1'; // at RND, Ritika's
    for (const who of ['vivek', 'vivek_kam', 'navdeep', 'admin']) {
      await api.login(who);
      await expect(api.saveSpec(id, { fields: { iseer: '4.4' } })).rejects.toMatchObject({ status: 403 });
      await expect(api.saveInternal(id, { iEva: 'x' })).rejects.toMatchObject({ status: 403 });
      await expect(api.submitSpec(id)).rejects.toMatchObject({ status: 403 });
    }
    await api.login('satbir');
    const r = await api.saveSpec(id, { fields: { evWall: '0.28' } });
    expect(r.status).toBe('RND');
    await api.login('vivek');
    const full = (await api.requests()).find((x) => x.id === id)!;
    const auto = autoCostingSpecs(full.spec);
    expect(full.spec.iEva).toBe(auto.iEva);
    expect(costingSpecRows(full.spec).filter((x) => x.overridden)).toEqual([]);
  });

  it('a version is priced from the spec as R&D wrote it (feature toggles from Costing are ignored)', async () => {
    const api = mk();
    await api.login('vivek');
    const id = 'REQ-2611-014-M1';
    const before = (await api.requests()).find((x) => x.id === id)!;
    const flipped = Object.fromEntries(Object.entries(before.spec).map(([k, v]) => [k, /^f[A-Z]/.test(k) && /^(Yes|No)$/.test(v) ? (v === 'Yes' ? 'No' : 'Yes') : v]));
    const v = await saveAtServerTotal(api, id, { input: { spec: flipped, changes: before.changes, parts: before.parts } });
    expect(v.input.spec).toEqual(before.spec);
  });

  it('"Request change from R&D" pins a remark to the cell, notifies the engineer and head, and shows in What changed', async () => {
    const api = mk();
    const id = 'REQ-2611-019-M1';
    await api.login('satbir');
    await expect(api.requestSpecChange(id, { key: 'evWall', text: 'x' })).rejects.toMatchObject({ status: 403 });
    await api.login('vivek');
    await expect(api.requestSpecChange(id, { key: 'iEva', text: 'x' })).rejects.toMatchObject({ status: 400 }); // internal rows aren't R&D cells
    await expect(api.requestSpecChange(id, { key: 'evWall', text: 'costs ₹40 more per set' })).rejects.toMatchObject({ status: 400 }); // no prices to R&D
    const r = await api.requestSpecChange(id, { key: 'evWall', text: 'Evaporator: wall 0.21 does not match the 0.24 summary; please confirm' });
    const m = r.remarks[r.remarks.length - 1];
    expect(m).toMatchObject({ key: 'evWall', change: true, who: 'vivek' });
    expect(m.priv).toBeUndefined();
    for (const who of ['satbir', 'navdeep']) {
      await api.login(who);
      const n = (await api.notifications()).find((x) => x.kind === 'change')!;
      expect(n).toMatchObject({ rm: id, key: 'evWall' });
      expect(n.title).toMatch(/Change requested/);
      expect((await api.requests()).find((x) => x.id === id)!.remarks.some((q) => q.change && q.key === 'evWall')).toBe(true);
    }
    const { whatChanged } = await import('../../domain/whatChanged');
    const ev = whatChanged(r).find((e) => e.kind === 'remark' && e.key === 'evWall')!;
    expect(ev.title).toMatch(/^Change requested by Costing on /);
    expect(ev.detail[0]).toMatch(/please confirm/);
  });

  it('the Costing Specifications card has no override (source check)', () => {
    const src = readFileSync(new URL('../../features/costing/CostingSpecsCard.tsx', import.meta.url), 'utf8');
    expect(src).not.toMatch(/saveInternal|Override|✎|↺/);
    expect(src).toMatch(/requestSpecChange/);
    expect(src).toMatch(/\?cell=/); // the read-only jump stays
    expect(INTERNAL_KEYS.length).toBeGreaterThan(5);
  });
});

describe('spec-change email to Costing', () => {
  it('Costing gets an email on every R&D submit, listing the changed fields from → to with model and revision; the KAM email stays', async () => {
    const api = mk();
    const id = 'REQ-2611-019-M1';
    await api.login('satbir');
    const r0 = (await api.requests()).find((x) => x.id === id)!;
    const n0 = r0.revisions.length;
    await api.submitSpec(id);
    await api.login('navdeep');
    await api.decide(id, false, 'Recheck the condenser');
    await api.login('satbir');
    await api.saveSpec(id, { fields: { cdRows: '3', iseer: '4.7' } });
    await api.submitSpec(id);
    await api.login('vivek');
    const mails = (await api.outbox()).filter((m) => m.rm === id && m.kind === 'spec-change');
    expect(mails).toHaveLength(2);
    const last = mails[0];
    // Not allocated for costing yet: it goes to the Costing Manager.
    expect(last.to).toEqual(COSTING_MANAGERS.map(emailOf));
    expect(last.subject).toMatch(new RegExp('Rev ' + (n0 + 2) + ' changed, 2 fields'));
    expect(last.body).toMatch(/Model: /);
    expect(last.body).toMatch(new RegExp('Revision: Rev ' + (n0 + 2)));
    expect(last.body).toMatch(/ISEER: [\d.]+ → 4\.7/);
    expect(last.body).toMatch(/→ 3/);
    expect(last.body).not.toMatch(/₹/);
    // The KAM's submit email and the in-app notifications are unchanged.
    expect((await api.outbox()).filter((m) => m.rm === id && m.kind === 'submit')).toHaveLength(2);
    expect((await api.notifications()).some((n) => n.kind === 'submit' && n.rm === id)).toBe(true);
  });
});

describe('activity', () => {
  it('lists revisions, approvals, costing versions, shares and remarks with date, person and link; filterable', async () => {
    const api = mk();
    await api.login('vivek');
    const all = await api.activity();
    const kinds = new Set(all.map((e) => e.kind));
    ['request', 'revision', 'approval', 'costing', 'share', 'remark'].forEach((k) => expect(kinds, k).toContain(k));
    all.forEach((e) => { expect(e.t).toMatch(/^\d{4}-\d{2}-\d{2}/); expect(e.link).toMatch(/^\//); });
    expect([...all].sort((a, b) => b.t.localeCompare(a.t)).map((e) => e.t)).toEqual(all.map((e) => e.t)); // newest first
    const dk = await api.activity({ model: 'M-DK18' });
    expect(dk.length).toBeGreaterThan(3);
    expect(dk.every((e) => e.model === 'M-DK18' || e.model === '')).toBe(true);
    const shares = await api.activity({ brand: 'Daikin', kinds: ['share'] });
    expect(shares.length).toBe(3);
    expect(shares.every((e) => e.brand === 'Daikin' && e.kind === 'share' && e.link.startsWith('/outbox?mail='))).toBe(true);
    const outbox = await api.outbox();
    shares.forEach((e) => expect(outbox.some((m) => m.id === e.mailId)).toBe(true));
    const range = await api.activity({ from: '2026-07-01', to: '2026-07-31' });
    expect(range.every((e) => e.t >= '2026-07-01' && e.t <= '2026-07-31 99')).toBe(true);
    expect(range.some((e) => e.kind === 'costing' && e.modelCode === 'DK-FTKM18-5S')).toBe(true);
    expect(all.find((e) => e.kind === 'costing')!.detail).toMatch(/₹/); // Costing sees the amounts
  });

  it('the KAM and R&D get activity without prices, costing versions or Costing-only remarks', async () => {
    const api = mk();
    for (const who of ['vivek_kam', 'satbir', 'navdeep']) {
      await api.login(who);
      const list = await api.activity();
      const raw = JSON.stringify(list);
      expect(raw).not.toMatch(/₹|per set|sourcing@/);
      expect(list.some((e) => e.kind === 'costing')).toBe(false);
      expect(list.filter((e) => e.kind === 'share').length).toBeGreaterThan(3); // they see that it was shared, and when
    }
    await api.login('admin');
    expect((await api.activity()).length).toBeGreaterThan(0);
  });

  it('every role sees "Shared with customer" on the request without prices or addresses', async () => {
    const api = mk();
    await api.login('vivek_kam');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
    expect(r.shared?.map((s) => s.v)).toEqual([1, 2, 3]);
    expect(r.shared!.every((s) => s.to === 'Customer')).toBe(true);
    await api.login('vivek');
    const c = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
    expect(c.shared![2].to).toMatch(/@daikin/);
  });
});

describe('total price on the request', () => {
  it('quoteOf: this request\'s latest version, else the model\'s last quote (marked earlier)', async () => {
    const { quoteOf } = await import('../../domain/requests');
    const db = freshDB();
    expect(quoteOf(db.versions, { id: 'REQ-2611-014-M1', model: 'M-DK18' })).toMatchObject({ v: 3, earlier: false });
    expect(quoteOf(db.versions, { id: 'REQ-X-M1', model: 'M-VL18' })).toMatchObject({ v: 3, earlier: true });
    expect(quoteOf(db.versions, { id: 'REQ-X-M1', model: 'M-HT99' })).toBeNull();
  });
  it('versions (and so totals) never reach the KAM or R&D', async () => {
    const api = mk();
    for (const who of ['vivek_kam', 'satbir', 'navdeep']) {
      await api.login(who);
      await expect(api.versions()).rejects.toMatchObject({ status: 403 });
    }
  });
});

/** A brand-new model with a new part (not in purchase history) and a known part, approved and at COSTING. */
async function newModelAtCosting(api: ReturnType<typeof mk>) {
  await api.login('satbir');
  const [r] = await api.addModels('REQ-2611-026', [{ criteria: {}, ref: 'M-DK18' }]);
  await fillLike(api, r.id, 'M-DK18');
  await api.saveSpec(r.id, { parts: [
    { id: 'NP-A', pc: 'WIFI-NEW-01', desc: 'Wi-Fi module', make: 'Espressif', qty: 1 },
    { id: 'NP-B', pc: 'DK-FAS', desc: 'Front panel', make: 'Daikin', qty: 1 },
  ] });
  await api.submitSpec(r.id);
  await api.login('navdeep');
  await api.decide(r.id, true, '');
  await api.login('vivek');
  await keepAndStart(api, r.id, 'AICM');
  return r.id;
}

describe('new-part pricing', () => {
  it('LBP first, then a tentative price by Costing (with who and when), then an estimate', async () => {
    const { quote } = await import('../../domain/engine');
    const { SAP_LPP } = await import('../../domain/seed');
    const db = freshDB();
    const spec = db.requests.find((x) => x.id === 'REQ-2611-014-M1')!.spec;
    const ctx = { snap: db.manual, lpp: SAP_LPP, features: FEATURE_PRICES };
    const parts = [
      { id: 'a', pc: 'DK-FAS', desc: 'Known, with a tentative too', make: '', qty: 1, price: 1 },
      { id: 'b', pc: 'NEW-1', desc: 'New, tentative', make: '', qty: 2, price: 450 },
      { id: 'c', pc: 'NEW-2', desc: 'New, weight only', make: '', qty: 1, weight: 0.5, material: 'Copper' as const },
      { id: 'd', pc: 'NEW-3', desc: 'New, nothing', make: '', qty: 1 },
    ];
    const rows = quote({ spec, changes: [], parts }, ctx).partRows;
    expect(rows.map((r) => r.source)).toEqual(['lpp', 'tentative', 'estimate', 'missing']);
    expect(rows[0].unitPrice).toBe(SAP_LPP['DK-FAS'].lpp); // the LBP wins over a stale tentative price
    expect(rows[1].cost).toBe(900);
    // When an LBP appears for the code, it replaces the tentative price automatically.
    const later = quote({ spec, changes: [], parts }, { ...ctx, lpp: { ...SAP_LPP, 'NEW-1': { lpp: 500, avg: 480 } as (typeof SAP_LPP)[string] } }).partRows[1];
    expect(later).toMatchObject({ source: 'lpp', unitPrice: 500 });
  });

  it('the API takes a tentative price only for a part without an LBP, and records who and when; it is hidden from R&D', async () => {
    const api = mk();
    const id = await newModelAtCosting(api);
    await expect(api.saveCostEntries(id, { partPrice: { 'NP-B': 999 } })).rejects.toMatchObject({ status: 409 });
    const r = await api.saveCostEntries(id, { partPrice: { 'NP-A': 650 } });
    expect(r.parts.find((p) => p.id === 'NP-A')).toMatchObject({ price: 650, priceBy: 'vivek' });
    expect(r.parts.find((p) => p.id === 'NP-A')!.priceAt).toMatch(/^\d{4}-/);
    await api.login('satbir');
    const seen = (await api.requests()).find((x) => x.id === id)!.parts.find((p) => p.id === 'NP-A')!;
    expect(seen).not.toHaveProperty('price');
    expect(seen).not.toHaveProperty('priceBy');
    await api.login('vivek');
    const cleared = await api.saveCostEntries(id, { partPrice: { 'NP-A': null } });
    expect(cleared.parts.find((p) => p.id === 'NP-A')).not.toHaveProperty('priceBy');
  });
});

describe('critical components and price adjustments', () => {
  it('adjustment maths in ₹ and %, the period window, latest-entered wins, never below zero', async () => {
    const { adjDelta, rulesFor, activeAdjustments, adjText, nextQuarter, covers } = await import('../../domain/adjust');
    expect(adjDelta(8312, { unit: 'pct', value: 4 })).toBeCloseTo(332.48, 6); // LBP ₹8,312 + 4% = ₹8,644.48
    expect(adjDelta(8312, { unit: 'inr', value: -150 })).toBe(-150);
    expect(adjDelta(100, { unit: 'inr', value: -500 })).toBe(-100);
    expect(nextQuarter('2026-11-30')).toBe('Q1 2027');
    const a = { id: 'A1', component: 'CC-CP', dir: 'up' as const, unit: 'pct' as const, amount: 4, from: '2027-01', to: '2027-03', reason: 'x', by: 'vivek', t: '2026-11-30 10:00' };
    expect(adjText(a)).toBe('+4% Jan–Mar 2027');
    expect(covers(a, 'Q1 2027')).toBe(true);
    expect(covers(a, 'Q2 2027')).toBe(false);
    expect(covers({ from: '2027-02', to: '2027-03' }, 'Q1 2027')).toBe(false); // must cover the whole quarter
    const b = { ...a, id: 'A2', amount: 6, t: '2026-11-30 11:00' };
    expect(activeAdjustments([a, b], 'Q1 2027').map((x) => x.id)).toEqual(['A2']);
    expect(activeAdjustments([a, { ...b, cancelled: { by: 'vivek', t: 'x' } }], 'Q1 2027').map((x) => x.id)).toEqual(['A1']);
    const rules = rulesFor([a], freshDB().critical, 'Q1 2027');
    expect(rules).toEqual([expect.objectContaining({ slots: ['cp'], unit: 'pct', value: 4 })]);
  });

  it('the quote shows LBP ± adjustment separately on the line; the LBP stays the base', async () => {
    const { quote } = await import('../../domain/engine');
    const { rulesFor } = await import('../../domain/adjust');
    const { SAP_LPP } = await import('../../domain/seed');
    const db = freshDB();
    const r = db.requests.find((x) => x.id === 'REQ-2611-014-M1')!;
    const ctx = { snap: db.manual, lpp: SAP_LPP, features: FEATURE_PRICES };
    const adj = rulesFor([{ id: 'A1', component: 'CC-OFM', dir: 'down', unit: 'inr', amount: 50, from: '2027-01', to: '2027-03', reason: 'x', by: 'vivek', t: 't' }], db.critical, 'Q1 2027');
    const plain = quote({ spec: r.spec, changes: r.changes, parts: r.parts }, ctx);
    const adjd = quote({ spec: r.spec, changes: r.changes, parts: r.parts }, { ...ctx, adj });
    const line = adjd.lines.find((l) => l.adj)!;
    const before = plain.lines.find((l) => l.pc === line.pc)!;
    expect(line.adj).toMatchObject({ base: before.cost, delta: -50 });
    expect(line.cost).toBeCloseTo(before.cost - 50, 6);
    expect(SAP_LPP[line.partCode!].lpp).toBe(before.lpp); // the LBP itself is untouched
    expect(adjd.material).toBeCloseTo(plain.material - 50, 6);
    // Change points still add up: base + changes = self.
    expect(adjd.baseCost + adjd.changeRows.filter((x) => x.auto).reduce((s, x) => s + x.effect, 0)).toBeCloseTo(adjd.self.material, 4);
  });

  it('Costing adds a compressor +4% Jan–Mar adjustment; impact = models × per set × forecast volume; versions freeze period and adjustments', async () => {
    const api = mk();
    await api.login('satbir');
    await expect(api.adjustments()).rejects.toMatchObject({ status: 403 });
    await expect(api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC increase' })).rejects.toMatchObject({ status: 403 });
    await api.login('vivek');
    await expect(api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 140, from: '2027-01', to: '2027-03', reason: 'x y' })).rejects.toMatchObject({ status: 400 });
    await expect(api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-03', to: '2027-01', reason: 'x y' })).rejects.toMatchObject({ status: 400 });
    const a = await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC increase notified' });
    const st = await api.adjustments();
    const im = st.impacts.find((i) => i.id === a.id)!;
    const { MODELS: all, volumeOf } = await import('../../domain/seed');
    expect(im.models).toBe(all.filter((m) => m.brand !== 'Amber CBU').length); // every brand model has a compressor
    im.rows.forEach((r) => { expect(r.perSet).toBeCloseTo(r.base * 0.04, 4); expect(r.total).toBeCloseTo(r.perSet * volumeOf(r.model), 2); });
    expect(im.total).toBeCloseTo(im.rows.reduce((s, r) => s + r.total, 0), 2);
    // A version priced for Q1 2027 freezes the period and the adjustment; Q4 2026 has none.
    const id = 'REQ-2611-017-M1';
    const v1 = await saveAtServerTotal(api, id, { period: 'Q1 2027' });
    expect(v1.period).toBe('Q1 2027');
    expect(v1.adj).toEqual([expect.objectContaining({ id: a.id, unit: 'pct', value: 4 })]);
    const v2 = await saveAtServerTotal(api, id, { period: 'Q4 2026' });
    expect(v2.adj).toEqual([]);
    expect(v1.total).toBeGreaterThan(v2.total);
    await expect(api.saveVersion(id, { ...{ input: v2.input, snap: v2.snap, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp', material: 1, source: 'AICM', basis: 'Q3-2026', note: '' }, total: v2.total, period: 'Q9 2030' })).rejects.toMatchObject({ status: 400 });
    // History kept: cancel, never delete.
    await api.cancelAdjustment(a.id);
    expect((await api.adjustments()).list.find((x) => x.id === a.id)!.cancelled?.by).toBe('vivek');
    expect((await api.audit()).some((e) => e.costing && /Price adjustment Compressor/.test(e.a))).toBe(true);
    await api.login('vivek_kam');
    expect((await api.audit()).some((e) => /adjustment/i.test(e.a))).toBe(false);
  });

  it('critical components: Costing adds and removes; one with live adjustments cannot be removed', async () => {
    const api = mk();
    await api.login('vivek');
    let st = await api.saveCritical({ label: 'EEV', slots: ['eev'] });
    expect(st.critical.map((c) => c.label)).toContain('EEV');
    const eev = st.critical.find((c) => c.label === 'EEV')!;
    await api.saveAdjustment({ component: eev.id, dir: 'down', unit: 'inr', amount: 20, from: '2027-01', to: '2027-03', reason: 'New supplier' });
    await expect(api.removeCritical(eev.id)).rejects.toMatchObject({ status: 409 });
    st = await api.removeCritical('CC-CTL');
    expect(st.critical.map((c) => c.id)).not.toContain('CC-CTL');
    await api.login('satbir');
    await expect(api.saveCritical({ label: 'X', slots: ['svc'] })).rejects.toMatchObject({ status: 403 });
  });
});

describe('versions shared with the customer, customer-approved final', () => {
  it('only one "Customer approved" version per model; marking another asks to replace it; it shows for every role', async () => {
    const api = mk();
    await api.login('vivek_kam');
    await expect(api.markFinal('VER-1002')).rejects.toMatchObject({ status: 403 });
    await api.login('vivek');
    const vs = (await api.versions()).filter((v) => v.model === 'M-DK18').sort((a, b) => a.v - b.v);
    expect(vs.every((v) => v.shares?.length === 1)).toBe(true);
    expect((await api.markFinal(vs[2].id)).final?.by).toBe('vivek');
    // v2 is an archived quote with no request in the system: nothing can be done on it.
    await expect(api.markFinal(vs[1].id)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/archived/) });
    await expect(api.markFinal(vs[0].id)).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/v3 is already .*Replace it with v1/) });
    await api.markFinal(vs[0].id, true);
    const after = (await api.versions()).filter((v) => v.model === 'M-DK18');
    expect(after.filter((v) => v.final).map((v) => v.v)).toEqual([1]);
    // A version that was never shared can't be final.
    const draft = await saveAtServerTotal(api, 'REQ-2611-017-M1');
    await expect(api.markFinal(draft.id)).rejects.toMatchObject({ status: 409 });
    // Every role sees the final on the request and in the activity log, without prices.
    await api.login('vivek_kam');
    const r = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
    expect(r.final).toMatchObject({ v: 1 });
    const act = await api.activity({ model: 'M-DK18', kinds: ['final'] });
    expect(act.map((e) => e.title)).toEqual(['v1 customer approved (final)']);
    expect(JSON.stringify(act)).not.toMatch(/₹/);
  });
});

describe('reopen for customer changes', () => {
  const mailPdf = { name: 'Customer mail.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + btoa('%PDF-1.4 target 30500') };
  it('allowed for R&D (engineer or head) and Costing, 403 for the KAM; target cost redacted for the KAM and R&D', async () => {
    const api = mk();
    const id = 'REQ-2611-014-M1'; // SENT, shared, Satbir's, Navdeep's, costed by Vivek (Costing Manager)
    await api.login('vivek_kam');
    await expect(api.reopen(id, { reason: 'spec', notes: 'x' })).rejects.toMatchObject({ status: 403 });
    await api.login('saurabh'); // Costing, but not allocated this model: it does not exist for him
    await expect(api.reopen(id, { reason: 'spec', notes: 'x' })).rejects.toMatchObject({ status: 404 });
    await api.login('mahender'); // another team's head
    await expect(api.reopen(id, { reason: 'spec', notes: 'x' })).rejects.toMatchObject({ status: 403 });
    await api.login('satbir');
    await expect(api.reopen(id, { reason: 'cost', notes: '', targetCost: 30000 })).rejects.toMatchObject({ status: 403 }); // target cost is Costing's
    const fresh = await newModelAtCosting(api); // a new model never shared with the customer
    await expect(api.reopen(fresh, { reason: 'spec', notes: 'x' })).rejects.toMatchObject({ status: 409 });
    await expect(api.reopen(id, { reason: 'other', notes: '' })).rejects.toMatchObject({ status: 400 });
    const r = await api.reopen(id, { reason: 'cost', notes: 'Customer wants ₹30,500 per set', targetCost: 30500, attachment: mailPdf });
    expect(r.status).toBe('REOPENED');
    expect(r.reopens![0]).toMatchObject({ reason: 'cost', targetCost: 30500, fromStatus: 'SENT', by: 'vivek' });
    const fileId = r.reopens![0].attachment!.id;
    for (const who of ['vivek_kam', 'satbir', 'navdeep']) {
      await api.login(who);
      const seen = (await api.requests()).find((x) => x.id === id)!;
      expect(seen.status).toBe('REOPENED'); // they see that it happened
      expect(seen.reopens![0].targetCost).toBeUndefined();
      expect(seen.reopens![0].attachment).toBeUndefined(); // the mail sits with the target cost
      expect(JSON.stringify(seen)).not.toMatch(/30,?500/);
      expect(JSON.stringify(await api.activity({ model: 'M-DK18' }))).not.toMatch(/30,?500|Target/);
      expect(JSON.stringify(await api.audit())).not.toMatch(/30,?500|target cost/i);
      await expect(api.file(fileId)).rejects.toMatchObject({ status: 403 });
      expect((await api.notifications()).some((n) => n.kind === 'reopen' && n.rm === id)).toBe(true);
    }
    // A Costing Team member not on the model hears nothing and cannot open the mail.
    await api.login('saurabh');
    expect((await api.notifications()).some((n) => n.rm === id)).toBe(false);
    await expect(api.file(fileId)).rejects.toMatchObject({ status: 403 });
    expect((await api.activity({ model: 'M-DK18', kinds: ['reopen'] }))).toHaveLength(0);
    // Vivek, the Costing Manager it is allocated to, sees it all.
    await api.login('vivek');
    expect((await api.file(fileId)).meta.name).toBe('Customer mail.pdf');
    expect((await api.activity({ model: 'M-DK18', kinds: ['reopen'] }))[0].detail).toMatch(/Target ₹30,500/);
  });

  it('R&D can reopen too (no target cost), and the loop runs: revise → approve → re-cost → new version; old versions stay frozen', async () => {
    const api = mk();
    const id = 'REQ-2611-014-M1';
    await api.login('vivek');
    const before = (await api.versions()).filter((v) => v.model === 'M-DK18').map((v) => JSON.stringify(v));
    await api.login('navdeep');
    expect((await api.reopen(id, { reason: 'spec', notes: 'Customer wants a 4-way valve', attachment: mailPdf })).status).toBe('REOPENED');
    await api.login('satbir');
    const att = (await api.requests()).find((x) => x.id === id)!.reopens![0].attachment!;
    expect((await api.file(att.id)).meta.name).toBe('Customer mail.pdf'); // no target cost on this one: R&D can open it
    await api.saveSpec(id, { fields: { noise: '38' } });
    const sub = await api.submitSpec(id);
    expect(sub.status).toBe('SUBMITTED');
    const n = sub.revisions.length;
    await api.login('navdeep');
    expect((await api.decide(id, true, '')).status).toBe('APPROVED');
    await api.login('vivek');
    const mail = (await api.outbox()).find((m) => m.rm === id && m.kind === 'spec-change')!;
    expect(mail.body).toMatch(new RegExp('Rev ' + n + ' \\(after the reopen'));
    expect(mail.body).toMatch(/Indoor Noise: .* → 38/);
    await keepAndStart(api, id, 'AICM');
    const v = await saveAtServerTotal(api, id, { period: 'Q1 2027' });
    expect(v.v).toBe(4);
    const now = (await api.versions()).filter((x) => x.model === 'M-DK18' && x.v < 4).map((x) => JSON.stringify(x));
    expect(now).toEqual(before); // previous versions untouched
    expect((await api.sendMail(v.id, { to: ['buyer@daikin.example'], cc: [] })).shares).toHaveLength(1);
    expect((await api.markFinal(v.id)).final).toBeTruthy();
  });
});

describe('redaction covers every new endpoint', () => {
  it('KAM and R&D never receive prices, costs or the Costing Specifications from MDM, activity, adjustments, similar models, reopen or files', async () => {
    const api = mk();
    await api.login('vivek');
    await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC increase' });
    await api.reopen('REQ-2611-014-M1', { reason: 'cost', notes: 'Target ₹30,500 per set', targetCost: 30500 });
    const internal = INTERNAL_KEYS.filter((k) => k !== 'iseer');
    for (const who of ['vivek_kam', 'satbir', 'navdeep']) {
      await api.login(who);
      const blobs: unknown[] = [
        await api.activity(), await api.customerRequests(), await api.requests(),
        await api.similarModels({ capacity: valueId('capacity', '18K') }), await api.referenceSpec('M-DK18'), (await api.models()).models,
      ];
      if (who !== 'vivek_kam') blobs.push(await api.mdm());
      const raw = JSON.stringify(blobs);
      expect(raw, who).not.toMatch(/₹|30,?500|lastQuote|targetCost|"total"|"price"|priceBy|"lpp"/);
      internal.forEach((k) => expect(raw.includes('"' + k + '"'), who + ' ' + k).toBe(false));
      await expect(api.adjustments()).rejects.toMatchObject({ status: 403 });
      await expect(api.versions()).rejects.toMatchObject({ status: 403 });
      await expect(api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 1, from: '2027-01', to: '2027-03', reason: 'abc' })).rejects.toMatchObject({ status: 403 });
      await expect(api.markFinal('VER-1002')).rejects.toMatchObject({ status: 403 });
    }
  });
});

describe('final click-through (27 Nov review, steps 1–8)', () => {
  it('runs end to end', async () => {
    const api = mk();
    // 1. The KAM logs a request with an attachment and a head.
    await api.login('vivek_kam');
    const g = await api.createRequest({ brand: 'Voltas', summary: 'FY27 18K 5-star range', head: 'navdeep', due: '2026-12-15', priority: 'High', attachment: { name: 'Voltas FY27.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + btoa('%PDF-1.4 x') } });
    // 2. The head allocates it to an engineer.
    await api.login('navdeep');
    expect((await api.allocateRequest(g.id, 'satbir')).status).toBe('AWAITING');
    // 3. Criteria → similar models → select 2 → prefill one → one brand-new model with no reference → submit.
    await api.login('satbir');
    const crit = { capacity: valueId('capacity', '18K'), star: valueId('star', '5') };
    const hits = await api.similarModels(crit);
    const [m1, m2, m3] = await api.addModels(g.id, [{ criteria: crit, ref: hits[0].id }, { criteria: crit, ref: hits[1].id }, { criteria: crit }]);
    const ref = await api.referenceSpec(hits[0].id);
    const cur = (await api.requests()).find((x) => x.id === m1.id)!;
    const plan = prefillSpec(cur.spec, ref);
    const p1 = await api.saveSpec(m1.id, { fields: plan.fields, prefill: { from: hits[0].id, keys: plan.filled } });
    expect(Object.keys(p1.prefill ?? {}).length).toBe(plan.filled.length);
    await api.saveSpec(m1.id, { parts: [{ id: 'NP-1', pc: 'WIFI-NEW-01', desc: 'Wi-Fi module', make: 'Espressif', qty: 1 }] });
    await fillLike(api, m2.id, hits[1].id);
    await fillLike(api, m3.id, 'M-DK18');
    for (const m of [m1, m2, m3]) expect((await api.submitSpec(m.id)).status).toBe('SUBMITTED');
    // 4. The head approves.
    await api.login('navdeep');
    for (const m of [m1, m2, m3]) expect((await api.decide(m.id, true, '')).status).toBe('APPROVED');
    // 5. Costing.
    await api.login('vivek');
    expect((await api.outbox()).filter((x) => x.kind === 'spec-change' && [m1.id, m2.id, m3.id].includes(x.rm ?? '')).length).toBe(3);
    await expect(api.saveSpec(m1.id, { fields: { noise: '30' } })).rejects.toMatchObject({ status: 403 });
    await expect(api.saveInternal(m1.id, { iEva: 'x' })).rejects.toMatchObject({ status: 403 });
    await api.requestSpecChange(m1.id, { key: 'cdWall', text: 'Please confirm the condenser wall' });
    await keepAndStart(api, m1.id, 'AICM');
    expect((await api.saveCostEntries(m1.id, { partPrice: { 'NP-1': 640 } })).parts[0]).toMatchObject({ price: 640, priceBy: 'vivek' });
    const adj = await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC increase' });
    expect((await api.adjustments()).impacts.find((i) => i.id === adj.id)!.models).toBeGreaterThan(5);
    const v1 = await saveAtServerTotal(api, m1.id, { period: 'Q1 2027' });
    expect(v1.adj?.[0].id).toBe(adj.id);
    await api.sendMail(v1.id, { to: ['buyer@voltas.example'], cc: [] });
    // 6. Costing reopens it with a target cost.
    expect((await api.reopen(m1.id, { reason: 'cost', notes: 'Customer asks for a cheaper option', targetCost: 29900 })).status).toBe('REOPENED');
    // 7. R&D revises, the head approves, Costing saves the new version and marks it final.
    await api.login('satbir');
    await api.saveSpec(m1.id, { fields: { noise: '39' } });
    await api.submitSpec(m1.id);
    await api.login('navdeep');
    await api.decide(m1.id, true, '');
    await api.login('vivek');
    await keepAndStart(api, m1.id, 'AICM');
    const v2 = await saveAtServerTotal(api, m1.id, { period: 'Q1 2027' });
    await api.sendMail(v2.id, { to: ['buyer@voltas.example'], cc: [] });
    expect((await api.markFinal(v2.id)).final).toBeTruthy();
    expect((await api.versions()).find((v) => v.id === v1.id)!.total).toBe(v1.total); // frozen
    // 8. Activity and Brands as Costing and as the KAM.
    expect((await api.activity({ brand: 'Voltas', kinds: ['models'] })).some((e) => e.group === g.id)).toBe(true);
    const asCosting = await api.activity({ model: m1.model });
    ['revision', 'approval', 'costing', 'share', 'reopen', 'final', 'remark'].forEach((k) => expect(asCosting.some((e) => e.kind === k), k).toBe(true));
    expect(JSON.stringify(asCosting)).toMatch(/29,900/);
    await api.login('vivek_kam');
    const asKam = await api.activity({ model: m1.model });
    expect(asKam.some((e) => e.kind === 'final') && asKam.some((e) => e.kind === 'share') && asKam.some((e) => e.kind === 'reopen')).toBe(true);
    expect(JSON.stringify(asKam)).not.toMatch(/₹|29,?900/);
    const specs = await api.brandSpecs(m1.model);
    expect(specs[0].request.final?.v).toBe(2);
    expect(specs[0].quote).toBeUndefined();
  });
});

describe('security review fixes', () => {
  const noMoney = /"cost"|"price"|priceBy|priceAt/;
  it('model criteria saves come back redacted; R&D retags only its own custom models', async () => {
    const api = mk();
    await api.login('satbir');
    await expect(api.saveModelCriteria('M-DK18', {})).rejects.toMatchObject({ status: 403 }); // seeded model
    await api.login('vivek');
    expect(JSON.stringify(await api.saveModelCriteria('M-DK18', MODELS.find((m) => m.id === 'M-DK18')!.criteria ?? {}))).toMatch(/"cost"/);
    const id = await newModelAtCosting(api);
    const model = (await api.requests()).find((x) => x.id === id)!.model;
    await api.login('satbir');
    const m = await api.saveModelCriteria(model, { capacity: valueId('capacity', '18K') });
    expect(JSON.stringify(m)).not.toMatch(noMoney);
    await api.login('mahender'); // not this request's head
    await expect(api.saveModelCriteria(model, {})).rejects.toMatchObject({ status: 403 });
  });

  it('Costing reopen notes, the request channel and a Costing-attached mail never reach the KAM or R&D', async () => {
    const api = mk();
    await api.login('vivek_kam');
    await expect(api.createRequest({ brand: 'Voltas', summary: 'FY27 range', via: 'Call, target ₹21,500 per set', head: 'navdeep', due: '2026-12-15', priority: 'High' })).rejects.toMatchObject({ status: 400 });
    const g = await api.createRequest({ brand: 'Voltas', summary: 'FY27 range for 18K units, the customer is aiming for 21,500 per set', head: 'navdeep', due: '2026-12-15', priority: 'High' });
    await api.login('navdeep');
    expect(JSON.stringify(await api.notifications())).not.toMatch(/21,?500/);
    expect(JSON.stringify((await api.customerRequests()).find((x) => x.id === g.id))).not.toMatch(/21,?500/);
    await api.login('vivek');
    const mail = { name: 'mail.pdf', type: 'application/pdf', dataUrl: 'data:application/pdf;base64,' + btoa('%PDF-1.4 price') };
    const r = await api.reopen('REQ-2611-014-M1', { reason: 'cost', notes: 'Customer price 21,500 is too high', attachment: mail });
    const fid = r.reopens![0].attachment!.id;
    for (const who of ['vivek_kam', 'satbir']) {
      await api.login(who);
      const seen = (await api.requests()).find((x) => x.id === 'REQ-2611-014-M1')!;
      expect(JSON.stringify(seen), who).not.toMatch(/21,?500/);
      expect(seen.reopens![0].attachment).toBeUndefined();
      await expect(api.file(fid)).rejects.toMatchObject({ status: 403 });
    }
  });

  it('Admin cannot edit critical components; one with live adjustments keeps its scope; old versions cannot be re-sent', async () => {
    const api = mk();
    await api.login('admin');
    await expect(api.saveCritical({ label: 'X', slots: ['svc'] })).rejects.toMatchObject({ status: 403 });
    await expect(api.removeCritical('CC-CP')).rejects.toMatchObject({ status: 403 });
    await api.login('vivek');
    const cp = (await api.mdm()).critical.find((c) => c.id === 'CC-CP')!;
    await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC' });
    await expect(api.saveCritical({ ...cp, slots: ['ifm'] })).rejects.toMatchObject({ status: 409 });
    await expect(api.saveCritical({ ...cp, active: false })).rejects.toMatchObject({ status: 409 });
    await expect(api.sendMail('VER-1000', { to: ['buyer@daikin.example'], cc: [] })).rejects.toMatchObject({ status: 409 }); // not the latest
    await api.reopen('REQ-2611-014-M1', { reason: 'spec', notes: 'x' });
    await expect(api.sendMail('VER-1002', { to: ['buyer@daikin.example'], cc: [] })).rejects.toMatchObject({ status: 409 }); // reopened
    await expect(api.requestSpecChange('REQ-2611-014-M1', { key: 'evWall', text: 'Customer pays 21,500 a unit' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('quality review fixes', () => {
  it('History split counts a price adjustment as rate, not scope', async () => {
    const api = mk();
    await api.login('vivek');
    const id = 'REQ-2611-017-M1';
    await keepAndStart(api, id, 'AICM').catch(() => undefined);
    const v1 = await saveAtServerTotal(api, id, { period: 'Q4 2026' });
    await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC' });
    const v2 = await saveAtServerTotal(api, id, { period: 'Q1 2027' });
    expect(v2.adj?.length).toBe(1);
    expect(v2.total).toBeGreaterThan(v1.total);
    const split = splitChange(v1, v2);
    expect(Math.abs(split.scope)).toBeLessThan(1);
    expect(Math.round(split.rate)).toBe(Math.round(v2.total - v1.total));
  });

  it('adding models is all-or-nothing: a bad item leaves no orphan model', async () => {
    const api = mk();
    await api.login('satbir');
    await expect(api.addModels('REQ-2611-026', [{ code: 'X1', criteria: {} }, { code: 'bad#', criteria: {} }])).rejects.toMatchObject({ status: 400 });
    expect((await api.models()).models.some((m) => m.code === 'X1')).toBe(false);
    expect((await api.addModels('REQ-2611-026', [{ code: 'X1', criteria: {} }]))[0].status).toBe('RND');
  });
});

describe('quality review fixes (2)', () => {
  it('adjustments: a window with no whole quarter is refused; a replaced one has no impact', async () => {
    const api = mk();
    await api.login('vivek');
    await expect(api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-02', reason: 'GMCC' })).rejects.toMatchObject({ status: 400 });
    const old = await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 4, from: '2027-01', to: '2027-03', reason: 'GMCC' });
    const now = await api.saveAdjustment({ component: 'CC-CP', dir: 'up', unit: 'pct', amount: 2, from: '2027-01', to: '2027-03', reason: 'GMCC revised' });
    const st = await api.adjustments();
    expect(st.impacts.map((i) => i.id)).toEqual([now.id]);
    expect(st.list.map((a) => a.id)).toContain(old.id);
  });

  it("a model's Activity includes its customer request's logged / allocated / models-added events", async () => {
    const api = mk();
    await api.login('satbir');
    const [m] = await api.addModels('REQ-2611-026', [{ criteria: {} }]);
    const list = await api.activity({ model: m.model, group: 'REQ-2611-026' });
    expect(list.some((e) => e.kind === 'models')).toBe(true);
    expect(list.some((e) => e.kind === 'request')).toBe(true);
  });
});
