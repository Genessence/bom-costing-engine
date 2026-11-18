/* Development timeline (Schedule tab): Proto Assy → … → MP. Pure date maths on ISO dates (local, no time zone shifts). */
import { MILESTONE_GAPS, MILESTONES, SCHEDULE_DATES, TODAY } from './seed';
import type { Milestone } from './types';

export function addDays(s: string, n: number): string {
  const [y, m, d] = s.split('-').map(Number);
  const dt = new Date(y, m - 1, d + n);
  const p = (x: number) => String(x).padStart(2, '0');
  return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
}
export function daysBetween(a: string, b: string): number {
  const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86400000);
}
export const isIsoDate = (s: unknown): s is string =>
  typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;

/** Default plan from a Proto Assy date, using the sheet's gaps. Known dates (from the Schedule) win and later gaps run from them. */
export function planFrom(start: string, known: string[] = []): Milestone[] {
  const out: Milestone[] = [];
  MILESTONES.forEach((name, i) => {
    const date = known[i] || (i === 0 ? start : addDays(out[i - 1].date, MILESTONE_GAPS[i]));
    out.push({ name, date, done: false });
  });
  return out;
}
export function scheduleTimeline(modelId: string): Milestone[] | null {
  const known = SCHEDULE_DATES[modelId];
  if (!known) return null;
  // Rows with a date in the Schedule are treated as done; the rest are projected with the default gaps.
  return planFrom(known[0], known).map((m, i) => ({ ...m, done: i < known.length }));
}
/** Moving one milestone moves every later milestone by the same number of days. */
export function moveMilestone(ms: Milestone[], i: number, date: string): Milestone[] {
  const shift = daysBetween(ms[i].date, date);
  return ms.map((m, j) => (j < i ? m : j === i ? { ...m, date } : { ...m, date: addDays(m.date, shift) }));
}
export const isLate = (m: Milestone, today = TODAY) => !m.done && m.date < today;
