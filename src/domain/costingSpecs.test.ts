import { describe, expect, it } from 'vitest';
import { autoCostingSpecs, CS_KEYS, costingSpecRows, sameContent } from './costingSpecs';
import { SAMPLE_22K_SPEC } from './seed';

describe('Costing Specifications shorthand', () => {
  const amber = SAMPLE_22K_SPEC;
  const auto = autoCostingSpecs(amber);
  it('follows the agreed formats', () => {
    expect(auto.iEva).toBe('2R, 7mm, 18HP, 19FPI, 0.21IGT, 902mm');
    expect(auto.iComp).toBe(amber.cpModel);
    expect(auto.iCtl).toBe('Megmeet ON Board reactor 680mfd');
    expect(auto.iSvc).toBe('5/8", 1/4"');
    expect(auto.iRf).toBe('R32 – TBD gm');
    expect(auto.iFan).toBe('TBD blades, TBD');
  });
  it('for the 22K matches Amber\'s rows 106–119 except the 0.21 / 0.24 wall thickness', () => {
    const differ = CS_KEYS.filter((k) => !sameContent(auto[k], amber[k] ?? ''));
    expect(differ).toEqual(['iEva', 'iCond']);
    // and the only difference in those two is the wall (IGT) value
    const noWall = (x: string) => x.replace(/[\d.]*\s*TBD\s*IGT|[\d.]+\s*IGT/i, 'IGT');
    expect(sameContent(noWall(auto.iEva), noWall(amber.iEva))).toBe(true);
    expect(sameContent(noWall(auto.iCond), noWall(amber.iCond))).toBe(true);
  });
  it('flags overrides, the wall mismatch and TBD placeholders', () => {
    const rows = costingSpecRows(amber);
    const by = Object.fromEntries(rows.map((r) => [r.k, r]));
    expect(by.iEva).toMatchObject({ overridden: true, mismatch: 'Evaporator wall 0.21 in the spec vs 0.24 here' });
    expect(by.iCond.mismatch).toMatch(/blank in the spec but 0.24/);
    expect(by.iComp.overridden).toBe(false);
    expect(by.iRf.placeholder).toBe(true);
    expect(by.iFan.placeholder).toBe(true);
    expect(by.iModel).toMatchObject({ overridden: false, placeholder: false });
    // an empty stored value shows the shorthand, not overridden
    expect(costingSpecRows({ ...amber, iEva: '' }).find((r) => r.k === 'iEva')).toMatchObject({ value: auto.iEva, overridden: false, mismatch: undefined });
  });
});
