/* "Fill spec from this model": copy a reference model's customer spec values into a new spec. Pure.
   Blank cells are filled; a cell already filled with a different value is a conflict and is only overwritten
   when the engineer confirms. Internal costing rows, computed rows and the reference pick itself are never copied. */
import { ALL_ROWS } from './engine';
import type { Spec } from './types';

/** Customer rows R&D fills (what can be copied from a reference). */
export const PREFILL_KEYS = ALL_ROWS.filter((r) => !r.sec.internal && r.kind !== 'computed' && r.k !== 'baseModel' && r.k !== 'model').map((r) => r.k);

export interface PrefillPlan {
  /** key → value to write. */
  fields: Record<string, string>;
  /** Keys written (blank before, or overwritten after confirmation). */
  filled: string[];
  /** Keys already filled with a different value (left alone unless `overwrite`). */
  conflicts: string[];
}

const blank = (v: string | undefined) => v == null || v.trim() === '';

export function prefillSpec(cur: Spec, ref: Spec, overwrite = false): PrefillPlan {
  const fields: Record<string, string> = {}, filled: string[] = [], conflicts: string[] = [];
  PREFILL_KEYS.forEach((k) => {
    const v = ref[k];
    if (blank(v) || (cur[k] ?? '') === v) return;
    if (!blank(cur[k])) { conflicts.push(k); if (!overwrite) return; }
    fields[k] = v!;
    filled.push(k);
  });
  return { fields, filled, conflicts };
}
