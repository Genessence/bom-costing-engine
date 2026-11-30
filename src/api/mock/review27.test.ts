/* 27 Nov review (Amber): model selection by R&D, criteria master data, similar models, optional reference,
   Costing read-only specs, spec-change emails, activity, new-part pricing, critical-component adjustments,
   customer-approved versions and the reopen loop. */
import { describe, expect, it } from 'vitest';
import { createMockClient } from './mockClient';
import { freshDB } from './db';
import { CRITERION_KEYS, labelOf, optionsFor, valueId } from '../../domain/criteria';
import { MODELS } from '../../domain/seed';

const mk = () => createMockClient({ db: freshDB(), persist: false, latency: () => 0 });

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
    await api.login('rahul');
    await expect(api.mdm()).rejects.toMatchObject({ status: 403 });
    await api.login('ritika');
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
    await api.login('ritika');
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
    await api.login('ritika');
    const [r] = await api.addModels('REQ-2611-026', [{ criteria: {
      capacity: valueId('capacity', '18K'), star: valueId('star', '5'), type: valueId('type', 'Split'), tech: valueId('tech', 'Inverter'),
      iduCh: valueId('iduCh', 'i2'), oduCh: valueId('oduCh', 'A24'), compressor: valueId('compressor', 'KSN108D49UFZ31'),
      ifm: valueId('ifm', 'WELLING CU ZKFP-57-8-6 Copper'), ofm: valueId('ofm', 'WELLING ZKSP-120-8-1'),
    } }]);
    expect(r.spec).toMatchObject({ ton: '1.5T', star: '5S', cat: 'SAC', iduCh: 'i2', oduCh: 'A24', cpModel: 'KSN108D49UFZ31', cpPc: 'CMP-GMCC-108B', ifmPc: 'IFM-WEL-57CU', ofmPc: 'OFM-WEL-120', baseModel: '' });
    expect((await api.models()).models.find((m) => m.id === r.model)).toMatchObject({ code: 'DA-NEW-18K-5S', k: '18K', star: 5, custom: true });
  });
});
