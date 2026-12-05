import { describe, expect, it } from 'vitest';
import { diffCount, diffRevisions, isChanged, liveChanges, snapshot } from './revisions';

const base = { spec: { iseer: '5.1', noise: '42', iEva: 'secret', cdFpi: '18' }, changes: [{ id: 'c', label: 'Panel', from: 'A', to: 'B', cost: -210 }], parts: [{ id: 'p', pc: '', desc: 'Bracket', make: '', qty: 1, price: 50 }] };

describe('revisions', () => {
  it('a revision never holds internal rows or prices', () => {
    const r = snapshot(base, 1, 'satbir', '2026-11-10 10:00');
    expect(r.spec).not.toHaveProperty('iEva');
    expect(r.changes[0]).not.toHaveProperty('cost');
    expect(r.parts[0]).not.toHaveProperty('price');
  });
  it('compares two revisions: changed fields only, plus list changes', () => {
    const a = snapshot(base, 1, 'satbir', '2026-11-10 10:00');
    const b = snapshot({ ...base, spec: { ...base.spec, iseer: '5.25', iEva: 'other' }, parts: [{ ...base.parts[0], qty: 2 }, { id: 'q', pc: '', desc: 'Strip', make: '', qty: 1 }] }, 2, 'satbir', '2026-11-10 12:00');
    const d = diffRevisions(a, b);
    expect(d.fields.map((f) => [f.k, f.from, f.to])).toEqual([['iseer', '5.1', '5.25']]);
    expect(d.parts.added.map((p) => p.desc)).toEqual(['Strip']);
    expect(d.parts.changed).toHaveLength(1);
    expect(diffCount(d)).toBe(3);
  });
  it('live changes are saved edits since the last revision, newest per field', () => {
    const rev = snapshot(base, 1, 'satbir', '2026-11-10 10:00');
    const live = liveChanges({ spec: { ...base.spec, noise: '40' }, revisions: [rev], specLog: [
      { t: '2026-11-09 09:00', who: 'satbir', k: 'iseer', from: '5', to: '5.1' },
      { t: '2026-11-10 11:00', who: 'satbir', k: 'noise', from: '42', to: '41' },
      { t: '2026-11-10 11:05', who: 'satbir', k: 'noise', from: '41', to: '40' },
      { t: '2026-11-10 11:06', who: 'vivek', k: 'iEva', from: 'a', to: 'b' },
    ] });
    expect(live).toEqual({ noise: { from: '42', to: '40', who: 'satbir', t: '2026-11-10 11:05' } });
  });
  it('after a submit (no edits since the last revision) highlights what that revision changed', () => {
    const r0 = snapshot(base, 1, 'satbir', '2026-11-10 10:00');
    const r1 = snapshot({ ...base, spec: { ...base.spec, noise: '40' } }, 2, 'satbir', '2026-11-10 12:00');
    const log = [{ t: '2026-11-10 11:00', who: 'satbir', k: 'noise', from: String(base.spec.noise ?? ''), to: '40' }];
    expect(liveChanges({ spec: r1.spec, revisions: [r0, r1], specLog: log })).toEqual({ noise: { from: String(base.spec.noise ?? ''), to: '40', who: 'satbir', t: '2026-11-10 11:00' } });
    // Rev 1: against the spec as logged.
    expect(Object.keys(liveChanges({ spec: { ...base.spec, noise: '40' }, revisions: [snapshot({ ...base, spec: { ...base.spec, noise: '40' } }, 1, 'satbir', '2026-11-10 12:00')], specLog: log }))).toEqual(['noise']);
  });
  it('the Changed badge shows until the viewer opens the latest revision', () => {
    const revs = [snapshot(base, 1, 's', 't1'), snapshot(base, 2, 's', 't2')];
    expect(isChanged({ revisions: revs, seenRev: 1 })).toBe(true);
    expect(isChanged({ revisions: revs, seenRev: 2 })).toBe(false);
  });
});
