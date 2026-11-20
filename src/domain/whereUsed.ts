/* Where a part code is used: every brand model's BOM and every open request's spec / New Part List. */
import { SLOT_KEY, specFor } from './engine';
import { MODELS, volumeOf } from './seed';
import type { PartSlot, Request } from './types';

export interface PartUser { model: string; code: string; name: string; qty: number; volume: number; source: 'model' | 'request'; ref: string }

export function usersOf(pc: string, requests: Request[]): PartUser[] {
  const out: PartUser[] = [];
  const slots = Object.keys(SLOT_KEY) as PartSlot[];
  MODELS.filter((m) => m.brand !== 'Amber CBU').forEach((m) => {
    const sp = specFor(m);
    const qty = slots.filter((s) => sp[SLOT_KEY[s]] === pc).length + m.parts.filter((p) => p.pc === pc).reduce((a, p) => a + (p.qty ?? 1), 0);
    if (qty) out.push({ model: m.id, code: m.code, name: m.name, qty, volume: volumeOf(m.id), source: 'model', ref: m.id });
  });
  // One volume per model: an open request only adds a row when its model's own BOM doesn't already use the part
  // (and only once per model), so the forecast volume is never counted twice.
  const counted = new Set(out.map((u) => u.model));
  requests.filter((r) => r.status !== 'SENT').forEach((r) => {
    if (counted.has(r.model)) return;
    const m = MODELS.find((x) => x.id === r.model);
    const qty = slots.filter((s) => r.spec[SLOT_KEY[s]] === pc).length + r.parts.filter((p) => p.pc === pc).reduce((a, p) => a + p.qty, 0);
    if (qty) { counted.add(r.model); out.push({ model: r.model, code: m?.code ?? r.model, name: r.id + (m ? ', ' + m.name : ''), qty, volume: volumeOf(r.model), source: 'request', ref: r.id }); }
  });
  return out;
}
