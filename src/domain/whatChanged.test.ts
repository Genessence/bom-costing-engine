import { describe, expect, it } from 'vitest';
import { whatChanged } from './whatChanged';
import { snapshot } from './revisions';

describe('what changed', () => {
  it('merges status, revisions, grouped edits and remarks, newest first', () => {
    const base = { spec: { iseer: '5.1', noise: '42' }, changes: [], parts: [] };
    const ev = whatChanged({
      hist: [{ t: '2026-11-09 10:00', who: 'vivek_kam', a: 'Logged request', n: '' }],
      revisions: [snapshot(base, 1, 'satbir', '2026-11-09 16:40'), snapshot({ ...base, spec: { iseer: '5.2', noise: '39' } }, 2, 'satbir', '2026-11-10 12:15')],
      specLog: [{ t: '2026-11-10 11:00:05', who: 'satbir', k: 'iseer', from: '5.1', to: '5.2' }, { t: '2026-11-10 11:00:40', who: 'satbir', k: 'noise', from: '42', to: '39' }],
      remarks: [{ id: 'r', t: '2026-11-10 12:30', who: 'vivek_kam', text: 'Please confirm', key: 'noise' }],
    });
    expect(ev.map((e) => e.kind)).toEqual(['remark', 'revision', 'edit', 'revision', 'status']);
    expect(ev[2]).toMatchObject({ title: 'Edited 2 fields' });
    expect(ev[1].detail[0]).toBe('2 changes from Rev 1');
  });
});
