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
    customerRequests: () => send('GET', '/api/customer-requests'),
    createRequest: (data) => send('POST', '/api/requests', data),
    allocateRequest: (id, assignee) => send('PATCH', `/api/customer-requests/${enc(id)}/allocate`, { assignee }),
    addModels: (id, models) => send('POST', `/api/customer-requests/${enc(id)}/models`, { models }),
    file: (id) => send('GET', `/api/files/${enc(id)}`),
    mdm: () => send('GET', '/api/mdm'),
    saveMdmValue: (key, v) => send('PUT', `/api/mdm/${enc(key)}/values`, v),
    deleteMdmValue: (key, id) => send('DELETE', `/api/mdm/${enc(key)}/values/${enc(id)}`),
    saveCritical: (c) => send('PUT', '/api/mdm/critical', c),
    removeCritical: (id) => send('DELETE', `/api/mdm/critical/${enc(id)}`),
    saveModelCriteria: (id, criteria) => send('PUT', `/api/models/${enc(id)}/criteria`, { criteria }),
    similarModels: (criteria, opts) => send('POST', '/api/models/similar', { criteria, ...opts }),
    referenceSpec: (id) => send('GET', `/api/models/${enc(id)}/spec`),
    requestSpecChange: (id, input) => send('POST', `/api/requests/${enc(id)}/change-requests`, input),
    activity: (f) => send('GET', '/api/activity?' + new URLSearchParams(Object.entries(f ?? {}).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, Array.isArray(v) ? v.join(',') : String(v)])).toString()),
    adjustments: () => send('GET', '/api/costing/adjustments'),
    saveAdjustment: (input) => send('POST', '/api/costing/adjustments', input),
    cancelAdjustment: (id) => send('POST', `/api/costing/adjustments/${enc(id)}/cancel`, {}),
    markFinal: (id, replace) => send('POST', `/api/costing/versions/${enc(id)}/final`, { replace: !!replace }),
    reopen: (id, input) => send('POST', `/api/requests/${enc(id)}/reopen`, input),
    allocate: (id, assignee) => send('PATCH', `/api/requests/${enc(id)}/allocate`, { assignee }),
    allocateCosting: (id, coster) => send('PATCH', `/api/requests/${enc(id)}/costing-owner`, { coster }),
    bomMaster: () => send('GET', '/api/bom-master'),
    fetchBomFromSap: () => send('POST', '/api/bom-master/sap-sync'),
    saveBomCell: (item, col, value) => send('PATCH', `/api/bom-master/${enc(item)}`, { col, value }),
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
