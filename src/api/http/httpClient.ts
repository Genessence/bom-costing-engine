/* HTTP client for the future Express backend (REST contract in HANDOFF.md). Not used until
   VITE_API_MODE=http. Same ApiClient contract as the mock; identity travels as a bearer token. */
import type { ApiClient } from '../client';
import { ApiError } from '../client';
import { tracked } from '../inspector';

export function createHttpClient(baseUrl: string): ApiClient {
  let token: string | null = null;

  async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
    return tracked(method, path, async () => {
      const res = await fetch(baseUrl.replace(/\/$/, '') + path, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: 'Bearer ' + token } : {}),
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      const text = await res.text();
      let data: unknown = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = null; }
      if (!res.ok) {
        const msg = (data && typeof data === 'object' && 'message' in data && typeof data.message === 'string')
          ? data.message : res.status + ' ' + res.statusText;
        throw new ApiError(res.status, msg);
      }
      return data as T;
    });
  }
  const enc = encodeURIComponent;

  return {
    async login(userId) {
      const r = await send<Awaited<ReturnType<ApiClient['login']>>>('POST', '/api/auth/login', { userId });
      token = r.token;
      return r;
    },
    requests: () => send('GET', '/api/requests'),
    createRequest: (data) => send('POST', '/api/requests', data),
    allocate: (id, assignee) => send('PATCH', `/api/requests/${enc(id)}/allocate`, { assignee }),
    saveSpec: (id, patch) => send('PUT', `/api/requests/${enc(id)}/spec`, patch),
    saveInternal: (id, fields) => send('PUT', `/api/requests/${enc(id)}/spec/internal`, { fields }),
    saveCostEntries: (id, e) => send('PUT', `/api/costing/${enc(id)}/entries`, e),
    uploadPicture: (id, slot, dataUrl) => send('PUT', `/api/requests/${enc(id)}/pictures/${enc(slot)}`, { dataUrl }),
    searchItemMaster: (q) => send('GET', `/api/sap/items?q=${enc(q)}`),
    getItem: (pc) => send('GET', `/api/sap/items/${enc(pc)}`),
    recheckParts: (id) => send('POST', `/api/requests/${enc(id)}/parts/recheck`, {}),
    submitSpec: (id) => send('POST', `/api/requests/${enc(id)}/submit`, {}),
    decide: (id, ok, note) => send('POST', `/api/requests/${enc(id)}/${ok ? 'approve' : 'return'}`, { note }),
    startCosting: (id, source) => send('POST', `/api/costing/${enc(id)}/start`, { source }),
    chassis: (code) => send('GET', `/api/chassis/${enc(code)}`),
    models: () => send('GET', '/api/models'),
    saveTimeline: (modelId, ms) => send('PUT', `/api/models/${enc(modelId)}/timeline`, { milestones: ms }),
    parts: () => send('GET', '/api/parts'),
    featurePrices: () => send('GET', '/api/costing/feature-prices'),
    saveFeaturePrices: (p) => send('PUT', '/api/costing/feature-prices', p),
    commodities: (mode) => send('GET', `/api/commodities?source=${enc(mode)}`),
    syncAICM: () => send('POST', '/api/integrations/aicm/sync', {}),
    saveManual: (values) => send('PUT', '/api/commodities/manual', values),
    uploadManual: (fileName) => send('POST', '/api/commodities/manual/upload', { fileName }),
    saveVersion: (reqId, payload) => send('POST', `/api/costing/${enc(reqId)}/versions`, payload),
    versions: () => send('GET', '/api/costing/versions'),
    sapBom: (code) => send('GET', `/api/sap/bom/${enc(code)}?plant=1100&usage=1`),
    sapLpp: (materials) => send('GET', `/api/sap/lpp?material=${materials.map(enc).join(',')}`),
    scenarios: () => send('GET', '/api/simulations'),
    saveScenario: (sc) => send('POST', '/api/simulations', sc),
    sendMail: (versionId, input) => send('POST', '/api/mail/send', { versionId, ...input }),
    addRemark: (id, input) => send('POST', `/api/requests/${enc(id)}/remarks`, input),
    notifications: () => send('GET', '/api/notifications'),
    markRead: (ids) => send('POST', '/api/notifications/read', { ids }),
    markSeen: (id) => send('POST', `/api/requests/${enc(id)}/seen`, {}),
    outbox: () => send('GET', '/api/outbox'),
    cpLibrary: () => send('GET', '/api/costing/change-point-prices'),
    prLines: () => send('GET', '/api/costing/pr-lines'),
    brands: () => send('GET', '/api/brands'),
    brandSpecs: (id) => send('GET', '/api/brands/models/' + encodeURIComponent(id) + '/specs'),
    addPrLine: (input) => send('POST', '/api/costing/pr-lines', input),
    removeTestPrLines: () => send('DELETE', '/api/costing/pr-lines?test=1'),
    audit: () => send('GET', '/api/audit?limit=50'),
    resetDemo: () => send('POST', '/api/admin/reset-demo', {}),
  };
}
