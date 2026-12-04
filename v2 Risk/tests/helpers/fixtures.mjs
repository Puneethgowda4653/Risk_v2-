import { DOMAINS } from '../../client/src/utils/riskEngine.js';

// Build a response set where every active domain gets `n` answers of `value`.
export function uniformResponses(value, { perDomain = 4, usesAi = true, physicalProduct = true } = {}) {
  const out = [];
  for (const d of DOMAINS) {
    if (d.conditional === 'uses_ai' && !usesAi) continue;
    if (d.conditional === 'physical_product' && !physicalProduct) continue;
    for (let i = 0; i < perDomain; i++) out.push({ domainId: d.id, value });
  }
  return out;
}

// Deterministic PRNG so fuzz tests are reproducible.
export function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomResponses(rand, meta = { usesAi: true, physicalProduct: true }) {
  const out = [];
  for (const d of DOMAINS) {
    if (d.conditional === 'uses_ai' && !meta.usesAi) continue;
    if (d.conditional === 'physical_product' && !meta.physicalProduct) continue;
    const n = 3 + Math.floor(rand() * 4);
    for (let i = 0; i < n; i++) out.push({ domainId: d.id, value: 1 + Math.floor(rand() * 5) });
  }
  return out;
}
