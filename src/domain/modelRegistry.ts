/* Client-side model lookup: the seeded models plus the ones R&D added on requests, as the API returned them
   (registered by the session after GET /api/models). Unknown ids get a placeholder so a screen never crashes. */
import { MODELS } from './seed';
import type { Model } from './types';

const extra = new Map<string, Model>();
export function registerModels(list: Model[]): void {
  list.forEach((m) => { if (m.custom) extra.set(m.id, m); });
}
const stub = (id: string): Model => ({
  id, brand: '—', series: '', name: id, code: id, k: '', tr: 0, star: 0, iseer: 0, type: 'Inverter Cool only', capFL: 0, idu: '', odu: '', compressor: '',
  base: null, features: [], changes: [], parts: [], criteria: {}, custom: true,
  coil: { evRows: '', evHp: 0, evLen: 0, evFpi: 0, evWall: 0, cdRows: '', cdHp: 0, cdLen: '', cdFpi: 0, cdWall: 0, liqDia: 0, gasDia: 0, svc: '' },
});
/** Seed model, R&D-added model, or a placeholder. */
export const findModel = (id: string): Model => MODELS.find((m) => m.id === id) ?? extra.get(id) ?? stub(id);
export const knownModel = (id: string): Model | undefined => MODELS.find((m) => m.id === id) ?? extra.get(id);
export const customModels = (): Model[] => [...extra.values()];
