import { describe, expect, it } from 'vitest';
import { cpKey, historyFor, lastPrice, quarterOf, type CpPrice } from './cpLibrary';

const e = (id: string, date: string, price: number, approved: boolean, label = 'Front panel'): CpPrice => ({ id, key: cpKey({ label, from: 'Generic', to: 'Brand' }), label, from: 'Generic', to: 'Brand', model: 'M-VL18', rm: 'R', date, quarter: quarterOf(date), price, by: 'vivek', approved });

describe('change point price library', () => {
  it('matches on field + from + to, ignoring case and spacing', () => {
    expect(cpKey({ label: ' Front  Panel', from: 'generic', to: 'BRAND ' })).toBe(cpKey({ label: 'front panel', from: 'Generic', to: 'Brand' }));
  });
  it('pre-fills the newest approved price and lists history newest first', () => {
    const lib = [e('1', '2026-04-10', -190, true), e('2', '2026-08-02', -205, true), e('3', '2026-11-05', -230, false), e('4', '2026-08-02', 99, true, 'Other')];
    const c = { label: 'Front panel', from: 'Generic', to: 'Brand' };
    expect(historyFor(lib, c).map((x) => x.id)).toEqual(['3', '2', '1']);
    expect(lastPrice(lib, c)).toMatchObject({ id: '2', price: -205, quarter: 'Q3 2026', age: 1, stale: false });
  });
  it('on the same date the entry made later wins, whatever its id', () => {
    const lib = [e('CPL-99999', '2026-11-11', -200, true), e('CPL-100000', '2026-11-11', -215, true)];
    expect(lastPrice(lib, { label: 'Front panel', from: 'Generic', to: 'Brand' })!.price).toBe(-215);
  });
  it('warns when the price is more than one quarter old', () => {
    expect(lastPrice([e('1', '2026-04-10', -190, true)], { label: 'Front panel', from: 'Generic', to: 'Brand' })).toMatchObject({ quarter: 'Q2 2026', age: 2, stale: true });
    expect(lastPrice([], { label: 'x', from: '', to: '' })).toBeNull();
  });
});
