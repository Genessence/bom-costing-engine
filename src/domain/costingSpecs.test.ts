import { describe, expect, it } from 'vitest';
import { autoCostingSpecs, CS_KEYS, costingSpecRows, costingSpecSides, sameContent } from './costingSpecs';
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
    const differ = CS_KEYS.filter((k) => !sameContent(auto[k], amber[k] ?? '', k));
    expect(differ).toEqual(['iEva', 'iCond']);
    // and the only difference in those two is the wall (IGT) value
    const noWall = (x: string) => x.replace(/[\d.]*\s*TBD\s*IGT|[\d.]+\s*IGT/i, 'IGT');
    expect(sameContent(noWall(auto.iEva), noWall(amber.iEva), 'iEva')).toBe(true);
    expect(sameContent(noWall(auto.iCond), noWall(amber.iCond), 'iCond')).toBe(true);
  });
  it('a partial TBD, swapped fields or a dropped field are real differences', () => {
    expect(sameContent('3R, 9.52mm, 30HP, 17FPI, TBD IGT, 1200mm', auto.iCond, 'iCond')).toBe(false);
    expect(sameContent('1/4", 5/8"', '5/8", 1/4"', 'iSvc')).toBe(false);
    expect(sameContent('2R, 7mm, 19FPI, 0.21IGT, 902mm', auto.iEva, 'iEva')).toBe(false);
    expect(sameContent('R32', 'R32 – 950 gm', 'iRf')).toBe(false);
    expect(sameContent('Welling-  BLDC ZKSP-165-8-1', 'WELLING ZKSP-165-8-1', 'iOfm')).toBe(true);
    expect(sameContent('Details (No of Blades, Part Code)', 'TBD blades, TBD', 'iFan')).toBe(true);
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
  it('splits into the model on top, IDU parts on one side and ODU parts on the other', () => {
    const sides = costingSpecSides(amber);
    expect(sides.model.k).toBe('iModel');
    expect(sides.idu.map((r) => r.label)).toEqual(['Chassis IDU', 'Evaporator', 'IDU Motor', 'IDU Controller']);
    expect(sides.odu.map((r) => r.label)).toEqual(['Chassis ODU', 'Condenser', 'Compressor', 'ODU Motor', 'Fan', 'ODU Controller', 'Capillary / EEV', 'Service Valve', 'Refrigerant']);
    // every Amber row appears exactly once (the controller row on the ODU side), and row ids are unique
    const ids = [sides.model, ...sides.idu, ...sides.odu].map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(CS_KEYS.every((k) => [sides.model, ...sides.idu, ...sides.odu].some((r) => r.k === k && r.id === (k === 'iCtl' ? 'iCtlOdu' : k)))).toBe(true);
    // the IDU controller comes from the IDU controller fields, jumping to them
    const idc = sides.idu.at(-1)!;
    expect(idc.value).toBe([amber.ctlIduMake, amber.ctlIduDesc].filter(Boolean).join(' ') || 'TBD');
    expect(idc.source[0]).toBe('ctlIduDesc');
    // the ODU controller is Amber's Controller row
    expect(sides.odu.find((r) => r.id === 'iCtlOdu')!.value).toBe('Megmeet ON Board reactor 680mfd');
    // a stored override of Amber's Controller row shows on the ODU side, flagged
    const over = costingSpecSides({ ...amber, iCtl: 'Something else entirely' }).odu.find((r) => r.id === 'iCtlOdu')!;
    expect(over).toMatchObject({ value: 'Something else entirely', overridden: true });
  });
  it('a blank ODU controller is a TBD on the ODU side, never the IDU board', () => {
    const odc = costingSpecSides({ ...amber, iCtl: '', ctlOduMake: '', ctlOduDesc: '', ctlIduMake: 'Megmeet', ctlIduDesc: 'IDU board' }).odu.find((r) => r.id === 'iCtlOdu')!;
    expect(odc).toMatchObject({ value: 'TBD', placeholder: true });
  });
  it('a blank IDU controller is a TBD on the IDU side', () => {
    const idc = costingSpecSides({ ...amber, ctlIduMake: '', ctlIduDesc: '' }).idu.at(-1)!;
    expect(idc).toMatchObject({ value: 'TBD', placeholder: true });
  });
});
