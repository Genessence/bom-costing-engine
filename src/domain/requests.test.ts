import { describe, expect, it } from 'vitest';
import { groupRequests, rollupOf } from './requests';
import { SEED_REQUESTS } from './seed';
import type { Request } from './types';

const rq = (group: string, n: number, status: Request['status']) => ({ ...SEED_REQUESTS[0], id: group + '-M' + n, group, n, status }) as unknown as Request;

describe('multi-model roll-up', () => {
  it('counts approved models and takes the slowest status', () => {
    const r = rollupOf([rq('R', 1, 'APPROVED'), rq('R', 2, 'COSTED'), rq('R', 3, 'RND')]);
    expect(r).toMatchObject({ approved: 2, total: 3, status: 'RND', rollup: '2 of 3 models approved' });
  });
  it('a single-model request reads as its status', () => {
    expect(rollupOf([rq('R', 1, 'SUBMITTED')]).rollup).toBe('Awaiting head approval');
  });
  it('all sent', () => {
    expect(rollupOf([rq('R', 1, 'SENT'), rq('R', 2, 'SENT')]).rollup).toBe('All 2 models sent');
  });
  it('groups the seed: the Voltas request has 3 models in order', () => {
    const g = groupRequests(SEED_REQUESTS as unknown as Request[]).find((x) => x.id === 'REQ-2611-025')!;
    expect(g.models.map((m) => m.id)).toEqual(['REQ-2611-025-M1', 'REQ-2611-025-M2', 'REQ-2611-025-M3']);
    expect(g.rollup).toBe('1 of 3 models approved');
  });
});
