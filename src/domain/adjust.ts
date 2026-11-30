/* Critical-component price adjustments. Pure.
   - An adjustment is per critical component (its part categories) or per part code: up or down, ₹ per unit or %,
     effective from–to (months), with a reason. Nothing is edited in place: cancel and enter a new one (history kept).
   - Costing prices "for" a quarter. An adjustment applies when its window covers that whole quarter. If several cover
     it for the same component and part code, the most recently entered wins.
   - Costing price = LBP ± the adjustment, shown separately. The LBP stays the base and is never changed. */
import type { AdjustRule, CriticalComponent, PartSlot, PriceAdjustment } from './types';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const isMonth = (s: unknown): s is string => typeof s === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

/** "Q1 2027" → ['2027-01', '2027-03']. */
export function periodMonths(p: string): [string, string] | null {
  const m = /^Q([1-4]) (\d{4})$/.exec(p);
  if (!m) return null;
  const q = Number(m[1]), y = m[2];
  const a = (q - 1) * 3 + 1, b = a + 2;
  return [y + '-' + String(a).padStart(2, '0'), y + '-' + String(b).padStart(2, '0')];
}
/** The quarter after the one `isoDate` is in (quotes are priced for the next quarter). */
export function nextQuarter(isoDate: string): string {
  const y = Number(isoDate.slice(0, 4)), q = Math.floor((Number(isoDate.slice(5, 7)) - 1) / 3) + 1;
  return q === 4 ? 'Q1 ' + (y + 1) : 'Q' + (q + 1) + ' ' + y;
}
/** The quarter `isoDate` is in, then the next four (the "Price for" choices). */
export function pricePeriods(isoDate: string): string[] {
  const y = Number(isoDate.slice(0, 4)), q = Math.floor((Number(isoDate.slice(5, 7)) - 1) / 3) + 1;
  return Array.from({ length: 5 }, (_, i) => { const k = q - 1 + i; return 'Q' + ((k % 4) + 1) + ' ' + (y + Math.floor(k / 4)); });
}
/** "Jan–Mar 2027", "Nov 2026–Feb 2027". */
export function windowText(from: string, to: string): string {
  const [fy, fm] = [from.slice(0, 4), Number(from.slice(5, 7))], [ty, tm] = [to.slice(0, 4), Number(to.slice(5, 7))];
  if (from === to) return MON[fm - 1] + ' ' + fy;
  return fy === ty ? MON[fm - 1] + '–' + MON[tm - 1] + ' ' + ty : MON[fm - 1] + ' ' + fy + '–' + MON[tm - 1] + ' ' + ty;
}
/** "+4% Jan–Mar 2027", "−₹150 Jan–Mar 2027". */
export function adjText(a: Pick<PriceAdjustment, 'dir' | 'unit' | 'amount' | 'from' | 'to'>): string {
  const sign = a.dir === 'up' ? '+' : '−';
  const amt = a.unit === 'pct' ? a.amount + '%' : '₹' + a.amount.toLocaleString('en-IN');
  return sign + amt + ' ' + windowText(a.from, a.to);
}

export const covers = (a: Pick<PriceAdjustment, 'from' | 'to'>, period: string): boolean => {
  const pm = periodMonths(period);
  return !!pm && a.from <= pm[0] && a.to >= pm[1];
};

/** Whether a from–to window fully covers at least one calendar quarter (otherwise it can never apply). */
export function coversAnyQuarter(from: string, to: string): boolean {
  for (let y = Number(from.slice(0, 4)); y <= Number(to.slice(0, 4)); y++) for (let q = 1; q <= 4; q++) if (covers({ from, to }, 'Q' + q + ' ' + y)) return true;
  return false;
}

/** Adjustments in force for a period: not cancelled, window covers the period, latest entered per component + part code. */
export function activeAdjustments(list: PriceAdjustment[], period: string): PriceAdjustment[] {
  const best = new Map<string, PriceAdjustment>();
  list.filter((a) => !a.cancelled && covers(a, period)).forEach((a) => {
    const k = a.component + '|' + (a.pc ?? '');
    const cur = best.get(k);
    if (!cur || a.t > cur.t || (a.t === cur.t && a.id > cur.id)) best.set(k, a);
  });
  return [...best.values()];
}

/** Engine rules for a period. A part-code rule beats a category rule of the same component on that part. */
export function rulesFor(list: PriceAdjustment[], critical: CriticalComponent[], period: string): AdjustRule[] {
  return activeAdjustments(list, period).flatMap((a) => {
    const c = critical.find((x) => x.id === a.component);
    if (!c || !c.active) return [];
    const value = (a.dir === 'up' ? 1 : -1) * a.amount;
    return [{ id: a.id, label: c.label + ' ' + adjText(a), slots: a.pc ? [] : c.slots, ...(a.pc ? { pc: a.pc } : c.pc ? { pc: c.pc } : {}), unit: a.unit, value }];
  }).sort((x, y) => (x.pc ? 0 : 1) - (y.pc ? 0 : 1));
}

/** The rule for a priced line (part code first, then category), if any. */
export function ruleFor(rules: AdjustRule[] | undefined, slot: PartSlot | undefined, partCode: string | undefined): AdjustRule | undefined {
  if (!rules?.length) return undefined;
  return rules.find((r) => r.pc && partCode && r.pc === partCode) ?? rules.find((r) => !r.pc && slot && r.slots.includes(slot));
}
/** ₹ change on a unit price. A decrease never takes the price below zero. */
export function adjDelta(base: number, r: Pick<AdjustRule, 'unit' | 'value'>): number {
  const d = r.unit === 'pct' ? (base * r.value) / 100 : r.value;
  return Math.max(-base, d);
}
