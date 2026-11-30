/* Criteria master data (MDM): the lists R&D picks from when adding a model or looking for a similar one.
   Pure data and helpers; no imports from seed, so seed models can be tagged with these ids. */
import type { Criteria, CriterionKey, MdmList, MdmValue } from './types';

export interface CriterionDef { key: CriterionKey; label: string; short: string }
/** In the order the finder and the add-model form show them. */
export const CRITERIA: CriterionDef[] = [
  { key: 'capacity', label: 'Capacity', short: 'Capacity' },
  { key: 'star', label: 'Star rating', short: 'Star' },
  { key: 'type', label: 'Type', short: 'Type' },
  { key: 'tech', label: 'Compressor technology', short: 'Technology' },
  { key: 'iduCh', label: 'Chassis IDU', short: 'IDU' },
  { key: 'oduCh', label: 'Chassis ODU', short: 'ODU' },
  { key: 'compressor', label: 'Compressor code', short: 'Compressor' },
  { key: 'ifm', label: 'Indoor motor', short: 'IDU motor' },
  { key: 'ofm', label: 'Outdoor motor', short: 'ODU motor' },
];
export const CRITERION_KEYS = CRITERIA.map((c) => c.key);
export const criterionLabel = (k: CriterionKey) => CRITERIA.find((c) => c.key === k)?.label ?? k;

/** Stable value id. The label can be edited later; the id never changes, so old records keep pointing at it. */
export const valueId = (key: CriterionKey, label: string) => key + ':' + label;

const vals = (key: CriterionKey, rows: (string | [string, string])[]): MdmValue[] =>
  rows.map((r) => { const [label, meta] = Array.isArray(r) ? r : [r, undefined]; return { id: valueId(key, label), label, ...(meta ? { meta } : {}), active: true }; });

/** Compressor codes in the approved-parts master, plus one the review named that isn't on a seeded model yet. */
export const SEED_COMPRESSORS = ['KSN89D21UEZ31', 'KSN89D49UFZ31', 'KSN98D21UEZ3', 'KSN108D31UFZ31', 'KSN108D49UFZ31', 'KSN120D43UFZ31', 'KSN133D63UFZ3'];
export const SEED_IFM = ['WELLING CU ZKFP-57-8-6 Copper', 'WELLING ZKFP-40-8-6'];
export const SEED_OFM = ['WELLING ZKSP-165-8-1', 'WELLING ZKSP-120-8-1'];

export function seedMdm(): MdmList[] {
  return [
    { key: 'capacity', label: 'Capacity', values: vals('capacity', [['9K', '0.75 TR'], ['12K', '1.0 TR'], ['18K', '1.5 TR'], ['22K', '2.0 TR'], ['24K', '2.0 TR']]) },
    { key: 'star', label: 'Star rating', values: vals('star', ['3', '4', '5']) },
    { key: 'type', label: 'Type', values: vals('type', ['Split', 'Window']) },
    { key: 'tech', label: 'Compressor technology', values: vals('tech', ['Inverter', 'Fixed speed']) },
    { key: 'iduCh', label: 'Chassis IDU', values: vals('iduCh', ['i2', 'i3', 'i4']) },
    { key: 'oduCh', label: 'Chassis ODU', values: vals('oduCh', ['A20', 'A20-A', 'A22+Ext', 'A24', 'A28']) },
    { key: 'compressor', label: 'Compressor code', values: vals('compressor', SEED_COMPRESSORS) },
    { key: 'ifm', label: 'Indoor motor', values: vals('ifm', SEED_IFM) },
    { key: 'ofm', label: 'Outdoor motor', values: vals('ofm', SEED_OFM) },
  ];
}

/** Criteria tags for a seeded model, from its master fields (motors follow the same rule as the model's spec). */
export function criteriaOfModel(m: { k: string; star: number; idu: string; odu: string; compressor: string }): Criteria {
  return {
    capacity: valueId('capacity', m.k), star: valueId('star', String(m.star)), type: valueId('type', 'Split'), tech: valueId('tech', 'Inverter'),
    iduCh: valueId('iduCh', m.idu), oduCh: valueId('oduCh', m.odu), compressor: valueId('compressor', m.compressor),
    ifm: valueId('ifm', m.k === '12K' ? SEED_IFM[1] : SEED_IFM[0]), ofm: valueId('ofm', m.k === '22K' ? SEED_OFM[0] : SEED_OFM[1]),
  };
}

export const findValue = (lists: MdmList[], key: CriterionKey, id: string | undefined): MdmValue | undefined =>
  id ? lists.find((l) => l.key === key)?.values.find((v) => v.id === id) : undefined;
/** Dropdown options: active values only. A value already on the record stays listed (marked inactive) so it isn't lost. */
export function optionsFor(lists: MdmList[], key: CriterionKey, current?: string): MdmValue[] {
  const all = lists.find((l) => l.key === key)?.values ?? [];
  return all.filter((v) => v.active || v.id === current);
}
/** "18K (1.5 TR)". */
export const valueText = (v: MdmValue | undefined, fallback = '—') => (v ? v.label + (v.meta ? ' (' + v.meta + ')' : '') : fallback);
/** Label of a stored value id, also when the value has since been removed from the list. */
export function labelOf(lists: MdmList[], key: CriterionKey, id: string | undefined): string {
  if (!id) return '';
  return findValue(lists, key, id)?.label ?? id.slice(key.length + 1);
}

/** Model ids (seed and custom) using each value, so a used value can't be deleted. */
export function usage(models: { id: string; criteria: Criteria }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  models.forEach((m) => Object.values(m.criteria ?? {}).forEach((id) => { if (id) out.set(id, [...(out.get(id) ?? []), m.id]); }));
  return out;
}
