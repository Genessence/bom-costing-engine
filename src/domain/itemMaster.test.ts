import { describe, expect, it } from 'vitest';
import { matchPart, searchItems } from './itemMaster';

describe('SAP item master fuzzy match', () => {
  it.each([
    ['ODU motor mtg brkt', 'ITM-200101'],
    ['Cu suction pipe assy 12.7', 'ITM-300203'],
    ['Wifi module for smart AC', 'ITM-600501'],
  ])('"%s" matches %s', (desc, pc) => {
    expect(searchItems(desc)[0].item.pc).toBe(pc);
    expect(matchPart({ pc: '', desc })).toMatchObject({ match: 'matched', pc });
  });
  it('leaves an unknown description unmatched', () => {
    expect(matchPart({ pc: '', desc: 'Decorative chrome strip for front panel' }).match).toBe('unmatched');
  });
  it('looks up a typed part code instead of matching', () => {
    expect(matchPart({ pc: 'itm-500411', desc: 'anything' })).toMatchObject({ match: 'code', pc: 'ITM-500411' });
    expect(matchPart({ pc: 'ZZ-404', desc: 'Wifi module' }).match).toBe('unknown-code');
    expect(matchPart({ pc: 'VL-FAS', desc: '' }, (pc) => pc === 'VL-FAS').match).toBe('code');
  });
});
