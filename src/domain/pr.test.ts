import { describe, expect, it } from 'vitest';
import { quarterRates, ratesFor, spikeFor, spikes, whereUsed, type PrLine } from './pr';
import { quoteModel, rates } from './engine';
import { FEATURE_PRICES, MODELS, SAP_LPP } from './seed';
import { SEED_MANUAL } from '../state/session';
import { snapshotFrom } from './engine';
import { usersOf } from './whereUsed';
import type { Request } from './types';

const L = (id: string, pc: string, date: string, rate: number, qty = 100): PrLine => ({ id, pc, vendor: 'V', date, qty, rate });

describe('Purchase Requisition rates', () => {
  const lines = [L('1', 'CMP-A', '2026-02-01', 8000, 100), L('2', 'CMP-A', '2026-03-01', 8300, 300), L('3', 'CMP-A', '2026-08-01', 8600), L('4', 'CMP-B', '2026-02-01', 7000)];
  it('averages a quarter by quantity and orders quarters oldest first', () => {
    expect(quarterRates(lines, 'CMP-A')).toEqual([{ quarter: 'Q1 2026', rate: 8225, qty: 400, lines: 2 }, { quarter: 'Q3 2026', rate: 8600, qty: 100, lines: 1 }]);
  });
  it('uses the latest quarter by default and the latest earlier quarter when a code has no PR in the chosen one', () => {
    expect(ratesFor(lines)).toEqual({ 'CMP-A': 8600, 'CMP-B': 7000 });
    expect(ratesFor(lines, 'Q2 2026')).toEqual({ 'CMP-A': 8225, 'CMP-B': 7000 });
    expect(ratesFor(lines, 'Q4 2025')).toEqual({});
  });
  it('flags +10% and above red, −10% and below green, from PR lines only', () => {
    const at = (r: number) => spikeFor([L('a', 'P', '2026-01-01', 100), L('b', 'P', '2026-02-01', 100), L('c', 'P', '2026-03-01', r)], 'P')!;
    expect(at(110).dir).toBe('up');
    expect(at(109.9).dir).toBeNull();
    expect(at(90).dir).toBe('down');
    expect(at(90.1).dir).toBeNull();
    expect(at(125).pct).toBeCloseTo(0.25);
    expect(spikeFor([L('a', 'P', '2026-01-01', 100)], 'P')).toBeNull();
    expect(spikes([L('a', 'P', '2026-01-01', 100), L('b', 'P', '2026-02-01', 150), L('c', 'Q', '2026-01-01', 100), L('d', 'Q', '2026-02-01', 95)]).map((s) => s.pc)).toEqual(['P', 'Q']);
  });
  it('where-used: impact per set = move × qty, total = impact × forecast volume', () => {
    const s = spikeFor([L('a', 'P', '2026-01-01', 100), L('b', 'P', '2026-02-01', 120), L('c', 'P', '2026-03-01', 132)], 'P')!;
    const w = whereUsed(s, [{ model: 'M1', code: 'A', name: 'A', qty: 1, volume: 1000, source: 'model', ref: 'M1' }, { model: 'M2', code: 'B', name: 'B', qty: 2, volume: 600, source: 'model', ref: 'M2' }]);
    expect(w.map((x) => [x.code, x.impact, x.total])).toEqual([['A', 22, 22000], ['B', 44, 26400]].sort((a, b) => (b[2] as number) - (a[2] as number)));
    expect(w.reduce((a, b) => a + b.total, 0)).toBe(48400);
  });
  it('the spike baseline is qty-weighted and same-date lines keep entry order', () => {
    const s = spikeFor([L('z9', 'P', '2026-01-01', 100, 900), L('a1', 'P', '2026-01-01', 200, 100), L('b', 'P', '2026-02-01', 121, 100)], 'P')!;
    expect(s.prevAvg).toBeCloseTo(110, 6);
    expect(s.dir).toBe('up');
    expect(spikeFor([L('9', 'P', '2026-01-01', 100), L('10', 'P', '2026-01-01', 150)], 'P')!.latest.id).toBe('10');
  });
  it('where-used counts each model\'s volume once', () => {
    const s = spikeFor([L('a', 'OFM-WEL-120', '2026-01-01', 100), L('b', 'OFM-WEL-120', '2026-02-01', 120)], 'OFM-WEL-120')!;
    const req = { id: 'R', model: 'M-VL18', status: 'COSTING', spec: { ofmPc: 'OFM-WEL-120' }, parts: [] } as unknown as Request;
    const users = usersOf('OFM-WEL-120', [req, { ...req, id: 'R2' }]);
    expect(new Set(users.map((u) => u.model)).size).toBe(users.length);
    expect(whereUsed(s, users).length).toBe(users.length);
  });
  it('prices the compressor from its PR rate when one is given, else from the landed rate', () => {
    const snap = snapshotFrom('aicm', SEED_MANUAL);
    const ctx = { snap, lpp: SAP_LPP, features: FEATURE_PRICES };
    const m = MODELS.find((x) => x.id === 'M-VL18')!;
    const a = quoteModel(m, ctx), cpA = a.lines.find((l) => l.type === 'cp')!;
    expect(cpA.prRate).toBeUndefined();
    expect(cpA.cost).toBeCloseTo(rates(snap).CP * (cpA.cpFactor ?? 1), 6);
    const b = quoteModel(m, { ...ctx, pr: { [cpA.partCode!]: 9999 } }), cpB = b.lines.find((l) => l.type === 'cp')!;
    expect(cpB).toMatchObject({ cost: 9999, prRate: true });
    expect(b.total).toBeGreaterThan(a.total);
  });
});
