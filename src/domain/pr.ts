/* Purchase Requisition (PR) rates: what purchasing actually raised PRs at, per part code. Compressors are priced
   from their PR rate for a quarter (latest by default), and price spikes are read only from PR lines: the latest
   PR rate against the average of the earlier ones. Costing only. */
import { quarterOf, quartersBetween } from './cpLibrary';

export interface PrLine { id: string; pc: string; vendor: string; date: string; qty: number; rate: number; note?: string; /** Added by "Simulate spike" (demo). */ test?: boolean }
export interface QuarterRate { quarter: string; rate: number; qty: number; lines: number }

export const SPIKE_PCT = 0.1;

/** Qty-weighted average PR rate per quarter, oldest first. */
export function quarterRates(lines: PrLine[], pc: string): QuarterRate[] {
  const by = new Map<string, { v: number; q: number; n: number }>();
  lines.filter((l) => l.pc === pc && l.qty > 0).forEach((l) => {
    const k = quarterOf(l.date);
    const a = by.get(k) ?? { v: 0, q: 0, n: 0 };
    a.v += l.rate * l.qty; a.q += l.qty; a.n++;
    by.set(k, a);
  });
  return [...by.entries()].map(([quarter, a]) => ({ quarter, rate: a.v / a.q, qty: a.q, lines: a.n }))
    .sort((a, b) => quartersBetween(b.quarter, a.quarter));
}
export function quartersOf(lines: PrLine[]): string[] {
  return [...new Set(lines.map((l) => quarterOf(l.date)))].sort((a, b) => quartersBetween(b, a));
}
/** Rate per part code for a quarter; a code with no PR in that quarter uses its latest earlier quarter. */
/** The quarter a part code's rate actually comes from for `quarter` (it may be an earlier one). */
export function rateQuarterFor(lines: PrLine[], pc: string, quarter?: string): string | undefined {
  const qs = quarterRates(lines, pc).filter((q) => !quarter || quartersBetween(q.quarter, quarter) >= 0);
  return qs[qs.length - 1]?.quarter;
}
export function ratesFor(lines: PrLine[], quarter?: string): Record<string, number> {
  const out: Record<string, number> = {};
  [...new Set(lines.map((l) => l.pc))].forEach((pc) => {
    const qs = quarterRates(lines, pc).filter((q) => !quarter || quartersBetween(q.quarter, quarter) >= 0);
    if (qs.length) out[pc] = qs[qs.length - 1].rate;
  });
  return out;
}

export interface Spike { pc: string; latest: PrLine; prevAvg: number; pct: number; dir: 'up' | 'down' | null }
/** Latest PR line vs the qty-weighted average of the earlier lines for the same part code. ≥ +10% is a spike (red), ≤ −10% a drop (green). */
export function spikeFor(lines: PrLine[], pc: string): Spike | null {
  // Stable sort by date: on the same date the line entered later (array order) counts as the latest.
  const ls = lines.filter((l) => l.pc === pc && l.qty > 0).sort((a, b) => a.date.localeCompare(b.date));
  if (ls.length < 2) return null;
  const latest = ls[ls.length - 1];
  const prev = ls.slice(0, -1);
  // Qty-weighted, the same basis as the quarter rates quotes use.
  const prevAvg = prev.reduce((a, b) => a + b.rate * b.qty, 0) / prev.reduce((a, b) => a + b.qty, 0);
  const pct = (latest.rate - prevAvg) / prevAvg;
  return { pc, latest, prevAvg, pct, dir: pct >= SPIKE_PCT - 1e-9 ? 'up' : pct <= -SPIKE_PCT + 1e-9 ? 'down' : null };
}
export function spikes(lines: PrLine[]): Spike[] {
  return [...new Set(lines.map((l) => l.pc))].map((pc) => spikeFor(lines, pc)).filter((s): s is Spike => !!s).sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct));
}

export interface WhereUsed { model: string; code: string; name: string; qty: number; impact: number; volume: number; total: number; source: 'model' | 'request'; ref: string }
/** Every model / request BOM that uses the part code, the impact per set of the latest move and the total at forecast volume. */
export function whereUsed(s: Spike, users: { model: string; code: string; name: string; qty: number; volume: number; source: 'model' | 'request'; ref: string }[]): WhereUsed[] {
  const delta = s.latest.rate - s.prevAvg;
  return users.map((u) => ({ ...u, impact: delta * u.qty, total: delta * u.qty * u.volume })).sort((a, b) => Math.abs(b.total) - Math.abs(a.total));
}
