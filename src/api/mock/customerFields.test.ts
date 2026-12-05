/* 5 Dec: Costing ticks which fields of the customer sheet are sent. Unticked fields are left out of the emailed
   attachment and the export, and the send records them. */
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { createMockClient } from './mockClient';
import { freshDB } from './db';
import { cleanOmit, customerRows, sentRows } from '../../domain/engine';
import { FEATURE_PRICES, SAMPLE_22K_SPEC } from '../../domain/seed';
import { buildStyledXlsx } from '../../lib/styledXlsx';
import { fallbackLayout } from '../../domain/amber/layout';

const mk = () => createMockClient({ db: freshDB(), persist: false, latency: () => 0 });

describe('customer sheet field selection', () => {
  const keys = customerRows(SAMPLE_22K_SPEC).map((r) => r.k);
  it('validates the fields to leave out: known customer fields only, never all of them', () => {
    expect(cleanOmit(SAMPLE_22K_SPEC, undefined)).toEqual([]);
    expect(cleanOmit(SAMPLE_22K_SPEC, ['noise', 'noise'])).toEqual(['noise']);
    expect(cleanOmit(SAMPLE_22K_SPEC, ['iEva'])).toMatch(/not a field of the customer sheet/); // an internal row
    expect(cleanOmit(SAMPLE_22K_SPEC, 'noise')).toMatch(/list/);
    expect(cleanOmit(SAMPLE_22K_SPEC, keys)).toMatch(/at least one/);
    expect(sentRows(SAMPLE_22K_SPEC, ['noise']).map((r) => r.k)).toEqual(keys.filter((k) => k !== 'noise'));
  });

  it('the export leaves out a row whose fields are all unticked', () => {
    const xml = (omit?: string[]) => strFromU8(unzipSync(buildStyledXlsx({ layout: fallbackLayout(), spec: SAMPLE_22K_SPEC, changes: [], parts: [], customer: true, pictures: {}, omit }))['xl/worksheets/sheet1.xml']);
    expect(xml()).toMatch(/ISEER/);
    expect(xml(['iseer'])).not.toMatch(/ISEER/);
  });

  it('the send records the fields left out, sizes the attachment, and refuses an empty sheet', async () => {
    const api = mk();
    await api.login('vivek');
    const rm = 'REQ-2611-017-M1';
    const cur = (await api.requests()).find((x) => x.id === rm)!;
    const payload = { input: { spec: cur.spec, changes: cur.changes, parts: cur.parts }, snap: freshDB().manual, lpp: {}, features: FEATURE_PRICES, priceMode: 'lpp' as const, material: 1, source: 'AICM' as const, basis: 'Q3-2026', note: '' };
    const err = await api.saveVersion(rm, { ...payload, total: 1 }).then(() => null, (e: Error) => e);
    const v = await api.saveVersion(rm, { ...payload, total: Number(/₹([\d,]+)/.exec(err!.message)![1].replace(/,/g, '')) });
    const all = customerRows(v.input.spec).map((r) => r.k);
    await expect(api.sendMail(v.id, { to: ['buyer@voltas.example'], cc: [], omit: all })).rejects.toMatchObject({ status: 400 });
    await expect(api.sendMail(v.id, { to: ['buyer@voltas.example'], cc: [], omit: ['iComp'] })).rejects.toMatchObject({ status: 400 });
    const sent = await api.sendMail(v.id, { to: ['buyer@voltas.example'], cc: [], omit: ['noise', 'power'] });
    expect(sent.shares!.at(-1)!.omit).toEqual(['noise', 'power']);
    const mail = (await api.outbox()).find((m) => m.kind === 'quote' && m.rm === rm)!;
    expect(mail.attachment!.rows).toBe(all.length - 2);
    expect((await api.audit())[0].a).toMatch(/2 fields left out/);
    // the KAM sees it went out, never which fields or prices
    await api.login('vivek_kam');
    expect(JSON.stringify((await api.requests()).find((x) => x.id === rm)!.shared)).not.toMatch(/omit/);
  });
});
