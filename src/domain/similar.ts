/* "Find similar existing model": score models by how many of the picked criteria they match. Pure. */
import { CRITERION_KEYS } from './criteria';
import type { Criteria, CriterionKey } from './types';

export interface Candidate { id: string; criteria: Criteria; lastCosted?: string | null; code: string }
export interface Scored<T extends Candidate> { m: T; ticks: Partial<Record<CriterionKey, boolean>>; score: number; of: number }

/** Picked criteria only (blank = any). More criteria = better matches. */
export const pickedKeys = (c: Criteria): CriterionKey[] => CRITERION_KEYS.filter((k) => !!c[k]);

/**
 * Every candidate scored against the picked criteria, best first: most matches, then the most recently costed,
 * then the model code. Nothing is returned until at least one criterion is picked.
 */
export function scoreModels<T extends Candidate>(c: Criteria, list: T[], limit = 6): Scored<T>[] {
  const keys = pickedKeys(c);
  if (!keys.length) return [];
  return list.map((m) => {
    const ticks: Partial<Record<CriterionKey, boolean>> = {};
    keys.forEach((k) => { ticks[k] = m.criteria?.[k] === c[k]; });
    return { m, ticks, score: keys.filter((k) => ticks[k]).length, of: keys.length };
  }).filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || (b.m.lastCosted ?? '').localeCompare(a.m.lastCosted ?? '') || a.m.code.localeCompare(b.m.code))
    .slice(0, limit);
}
