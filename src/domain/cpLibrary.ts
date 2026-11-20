/* Change point price library (Costing only): every price Costing put on a change point, by field + from + to,
   so the next quote for the same change starts from the last price. Approved once the quote is sent. */
import type { ChangePoint } from './types';

export interface CpPrice {
  id: string; key: string; label: string; from: string; to: string;
  model: string; rm: string; date: string; quarter: string; price: number; by: string; approved: boolean;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
export const cpKey = (c: Pick<ChangePoint, 'label' | 'from' | 'to'>) => [c.label, c.from, c.to].map(norm).join('|');

/** "2026-11-11" → "Q4 2026" (calendar quarters, as the quote history uses). */
export const quarterOf = (date: string) => 'Q' + (Math.floor((Number(date.slice(5, 7)) - 1) / 3) + 1) + ' ' + date.slice(0, 4);
const qIndex = (q: string) => { const m = q.match(/^Q(\d) (\d{4})$/); return m ? Number(m[2]) * 4 + Number(m[1]) - 1 : 0; };
/** Whole quarters between two quarter labels (b after a is positive). */
export const quartersBetween = (a: string, b: string) => qIndex(b) - qIndex(a);
export const CURRENT_QUARTER = 'Q4 2026';

/** Every price for this change, newest first. */
export function historyFor(lib: CpPrice[], c: Pick<ChangePoint, 'label' | 'from' | 'to'>): CpPrice[] {
  const k = cpKey(c);
  // Newest date first; on the same date the later entry (array order = order entered) wins. Ids are not compared.
  return lib.map((e, i) => ({ e, i })).filter(({ e }) => e.key === k).sort((a, b) => b.e.date.localeCompare(a.e.date) || b.i - a.i).map(({ e }) => e);
}
/** The price to start from: the newest approved price, else the newest one; with how stale it is. */
export function lastPrice(lib: CpPrice[], c: Pick<ChangePoint, 'label' | 'from' | 'to'>, now = CURRENT_QUARTER): (CpPrice & { stale: boolean; age: number }) | null {
  const h = historyFor(lib, c);
  const e = h.find((x) => x.approved) ?? h[0];
  if (!e) return null;
  const age = quartersBetween(e.quarter, now);
  return { ...e, age, stale: age > 1 };
}
