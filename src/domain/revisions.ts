/* Spec revisions: what changed between two submitted versions of a model's spec, and the live changes a KAM
   sees highlighted (saved edits since the last revision). Pure functions. */
import { cpKey } from './cpLibrary';
import { ALL_ROWS, INTERNAL_KEYS, specLabel } from './engine';
import type { ChangePoint, NewPart, Request, Revision, Spec } from './types';

const INTERNAL = new Set(INTERNAL_KEYS);
export interface FieldDiff { k: string; label: string; from: string; to: string }
export interface RevDiff { fields: FieldDiff[]; changes: { added: ChangePoint[]; removed: ChangePoint[] }; parts: { added: NewPart[]; removed: NewPart[]; changed: { from: NewPart; to: NewPart }[] } }

/** Customer-facing rows plus the base model; internal rows and prices are never part of a revision. */
export function snapshot(r: Pick<Request, 'spec' | 'changes' | 'parts'>, n: number, by: string, t: string, note?: string): Revision {
  const spec: Spec = {};
  Object.entries(r.spec).forEach(([k, v]) => { if (!INTERNAL.has(k)) spec[k] = v; });
  return {
    n, t, by, spec, note,
    changes: r.changes.map(({ cost: _c, ...c }) => c), // eslint-disable-line @typescript-eslint/no-unused-vars
    parts: r.parts.map(({ price: _p, priceBy: _b, priceAt: _a, ...p }) => p), // eslint-disable-line @typescript-eslint/no-unused-vars
  };
}

const npKey = (p: NewPart) => p.id;

export function diffSpecFields(a: Spec, b: Spec): FieldDiff[] {
  const keys = ALL_ROWS.map((r) => r.k).filter((k) => !INTERNAL.has(k)).concat('baseModel');
  return [...new Set(keys)].filter((k) => (a[k] ?? '') !== (b[k] ?? '')).map((k) => ({ k, label: specLabel(k), from: a[k] ?? '', to: b[k] ?? '' }));
}

/** Changed fields only, plus change points and new parts added, removed or edited. */
export function diffRevisions(a: Revision, b: Revision): RevDiff {
  const ak = new Set(a.changes.map(cpKey)), bk = new Set(b.changes.map(cpKey));
  const pa = new Map(a.parts.map((p) => [npKey(p), p])), pb = new Map(b.parts.map((p) => [npKey(p), p]));
  const same = (x: NewPart, y: NewPart) => x.desc === y.desc && x.pc === y.pc && x.qty === y.qty && x.make === y.make && (x.weight ?? null) === (y.weight ?? null) && (x.material ?? '') === (y.material ?? '');
  return {
    fields: diffSpecFields(a.spec, b.spec),
    changes: { added: b.changes.filter((c) => !ak.has(cpKey(c))), removed: a.changes.filter((c) => !bk.has(cpKey(c))) },
    parts: {
      added: b.parts.filter((p) => !pa.has(npKey(p))),
      removed: a.parts.filter((p) => !pb.has(npKey(p))),
      changed: b.parts.filter((p) => pa.has(npKey(p)) && !same(pa.get(npKey(p))!, p)).map((p) => ({ from: pa.get(npKey(p))!, to: p })),
    },
  };
}
export const diffCount = (d: RevDiff) => d.fields.length + d.changes.added.length + d.changes.removed.length + d.parts.added.length + d.parts.removed.length + d.parts.changed.length;

export interface LiveMark { from: string; to: string; who: string; t: string }
/** Fields changed since revision `idx` (-1: since the request was logged): value then → value now, who, when. */
function marksSince(r: Pick<Request, 'spec' | 'specLog' | 'revisions'>, idx: number): Record<string, LiveMark> {
  const last = idx >= 0 ? r.revisions[idx] : undefined;
  const since = last ? last.t : '';
  const out: Record<string, LiveMark> = {};
  r.specLog.forEach((l) => {
    if (l.t < since || INTERNAL.has(l.k) || l.k === 'changes' || l.k === 'parts') return;
    const base = last ? last.spec[l.k] ?? '' : out[l.k]?.from ?? String(l.from);
    const now = r.spec[l.k] ?? '';
    if (String(base) === String(now)) { delete out[l.k]; return; }
    out[l.k] = { from: String(base), to: String(now), who: l.who, t: l.t };
  });
  return out;
}

/**
 * The fields to highlight for watchers. While R&D has saved edits since the last revision, those edits (against
 * that revision). Once submitted (no edits since), what the latest revision changed against the one before it, or
 * against the spec as logged for Rev 1. So the KAM still sees the highlights after the engineer submits.
 */
export function liveChanges(r: Pick<Request, 'spec' | 'specLog' | 'revisions'>): Record<string, LiveMark> {
  const n = r.revisions.length;
  const now = marksSince(r, n - 1);
  if (Object.keys(now).length || n === 0) return now;
  return marksSince(r, n - 2);
}
/** What the highlights are measured from, for the "N fields changed since …" note. */
export function liveBaseline(r: Pick<Request, 'spec' | 'specLog' | 'revisions'>): string {
  const n = r.revisions.length;
  const idx = n && !Object.keys(marksSince(r, n - 1)).length ? n - 2 : n - 1;
  return idx >= 0 ? 'Rev ' + r.revisions[idx].n : 'the request was logged';
}

/** True when the latest revision is newer than the one this viewer last opened. */
export const isChanged = (r: Pick<Request, 'revisions' | 'seenRev'>) => r.revisions.length > 1 && (r.seenRev ?? 0) < r.revisions[r.revisions.length - 1].n;
