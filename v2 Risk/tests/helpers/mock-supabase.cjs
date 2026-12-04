// Preload (node --require) that replaces server/supabaseClient.js with an
// in-memory fake, so the API can be exercised end-to-end with no real database.
const path = require('path');
const serverDir = path.resolve(__dirname, '../../server');
const target = path.join(serverDir, 'supabaseClient.js');

const db = { users: [], assessments: [], payment_sessions: [], pdf_reports: [] };
const storageObjects = [];
let seq = 1;

function query(table) {
  const state = { filters: [], op: 'select', payload: null, single: false, limitN: null };
  const run = () => {
    const rows = db[table] || [];
    const match = (r) => state.filters.every(([k, v]) => String(r[k]) === String(v));
    if (state.op === 'insert') {
      const inserted = state.payload.map((p) => ({ id: seq++, ...p, created_at: new Date().toISOString() }));
      rows.push(...inserted);
      return { data: state.single ? inserted[0] : inserted, error: null };
    }
    if (state.op === 'update') {
      rows.filter(match).forEach((r) => Object.assign(r, state.payload));
      return { data: null, error: null };
    }
    let out = rows.filter(match);
    if (state.limitN != null) out = out.slice(0, state.limitN);
    if (state.single) return out.length ? { data: out[0], error: null } : { data: null, error: { message: 'not found' } };
    return { data: out, error: null };
  };
  const b = {
    select() { return b; },
    insert(p) { state.op = 'insert'; state.payload = p; return b; },
    update(p) { state.op = 'update'; state.payload = p; return b; },
    eq(k, v) { state.filters.push([k, v]); return b; },
    order() { return b; },
    limit(n) { state.limitN = n; return b; },
    single() { state.single = true; return b; },
    then(res, rej) { return Promise.resolve(run()).then(res, rej); },
  };
  return b;
}

const fake = {
  from: query,
  storage: {
    from: (bucket) => ({
      upload: async (p) => { storageObjects.push({ bucket, path: p }); return { error: null }; },
      getPublicUrl: (p) => ({ data: { publicUrl: `https://fake.storage/${bucket}/${p}` } }),
    }),
  },
  __db: db,
  __storage: storageObjects,
};

require.cache[target] = { id: target, filename: target, loaded: true, exports: fake, children: [], paths: [] };
