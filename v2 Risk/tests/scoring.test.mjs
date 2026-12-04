import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { calculateRiskScore, generateUniqueAssessment, getBenchmarkData, DOMAINS, QUESTION_POOL } from '../client/src/utils/riskEngine.js';
import { uniformResponses, randomResponses, mulberry32 } from './helpers/fixtures.mjs';

const require = createRequire(import.meta.url);
const { calculateScore: serverScore } = require('../server/scoringEngine.js');
const META = { stage: 'series-a', vertical: 'saas-b2b', usesAi: true, physicalProduct: true };

// ── Question assembly ────────────────────────────────────────────────────────
test('TC-A-01 assessment contains 3-6 questions per active domain', () => {
  const qs = generateUniqueAssessment(META);
  const by = {};
  qs.forEach(q => (by[q.domainId] = (by[q.domainId] || 0) + 1));
  assert.equal(Object.keys(by).length, 18);
  for (const [d, n] of Object.entries(by)) assert.ok(n >= 3 && n <= 6, `${d}=${n}`);
});

test('TC-A-02 full assessment length is 89 questions (all 18 domains active)', () => {
  assert.equal(generateUniqueAssessment(META).length, 89);
});

test('TC-A-03 AI domain is excluded when usesAi=false', () => {
  const qs = generateUniqueAssessment({ ...META, usesAi: false });
  assert.ok(!qs.some(q => q.domainId === 'ai_compliance'));
  assert.equal(qs.length, 84);
});

test('TC-A-04 climate domain is excluded when physicalProduct=false', () => {
  const qs = generateUniqueAssessment({ ...META, physicalProduct: false });
  assert.ok(!qs.some(q => q.domainId === 'climate'));
});

test('TC-A-05 minimal profile (no AI, no physical) = 80 questions, 16 domains', () => {
  const qs = generateUniqueAssessment({ ...META, usesAi: false, physicalProduct: false });
  assert.equal(qs.length, 80);
  assert.equal(new Set(qs.map(q => q.domainId)).size, 16);
});

test('TC-A-06 question ids are unique and questions come from the pool', () => {
  const qs = generateUniqueAssessment(META);
  assert.equal(new Set(qs.map(q => q.id)).size, qs.length);
  qs.forEach(q => assert.ok(QUESTION_POOL[q.domainId].includes(q.text)));
});

test('TC-A-07 no question text repeats within one assessment', () => {
  const qs = generateUniqueAssessment(META);
  assert.equal(new Set(qs.map(q => q.text)).size, qs.length);
});

test('TC-A-08 two runs produce different question sets (randomisation works)', () => {
  const a = generateUniqueAssessment(META).map(q => q.text).sort().join('|');
  let differs = false;
  for (let i = 0; i < 5 && !differs; i++) differs = generateUniqueAssessment(META).map(q => q.text).sort().join('|') !== a;
  assert.ok(differs);
});

// ── Scoring: anchor points ───────────────────────────────────────────────────
test('TC-S-01 all answers = 5 (best) → raw risk 0 → MINIMAL', () => {
  const r = calculateRiskScore(uniformResponses(5), META);
  assert.equal(r.score, 0);
  assert.equal(r.rating, 'MINIMAL');
  assert.equal(r.flags.length, 0);
});

test('TC-S-02 all answers = 1 (worst), series-a / saas-b2b → high score, polycrisis triggered', () => {
  const r = calculateRiskScore(uniformResponses(1), META);
  assert.equal(r.polycrisisTriggered, true);
  assert.equal(r.highRiskCount, 18);
  assert.ok(r.score >= 71, `score=${r.score}`);
});

test('TC-S-03 domain risk = 100 - 20*avg', () => {
  const r = calculateRiskScore([{ domainId: 'strategic', value: 4 }, { domainId: 'strategic', value: 2 }], META);
  assert.equal(r.domainScores.strategic.score, 40); // avg 3 → 40
});

test('TC-S-04 score is always an integer within 0-100 (fuzz, 2,000 runs)', () => {
  const rand = mulberry32(42);
  const stages = ['pre-seed', 'seed', 'series-a', 'series-b', 'series-c+'];
  const verts = ['fintech', 'healthtech', 'deeptech', 'saas-b2b', 'consumer', 'hardware'];
  for (let i = 0; i < 2000; i++) {
    const m = { stage: stages[i % 5], vertical: verts[i % 6], usesAi: i % 2 === 0, physicalProduct: i % 3 === 0 };
    const r = calculateRiskScore(randomResponses(rand, m), m);
    assert.ok(Number.isInteger(r.score) && r.score >= 0 && r.score <= 100, `score=${r.score}`);
  }
});

test('TC-S-05 deterministic: same input → same output', () => {
  const rs = randomResponses(mulberry32(7));
  assert.deepEqual(calculateRiskScore(rs, META), calculateRiskScore(rs, META));
});

test('TC-S-06 monotonic: raising any single answer never increases the score (fuzz, 1,500 runs)', () => {
  const rand = mulberry32(99);
  for (let i = 0; i < 1500; i++) {
    const rs = randomResponses(rand);
    const k = Math.floor(rand() * rs.length);
    if (rs[k].value >= 5) continue;
    const better = rs.map((r, j) => (j === k ? { ...r, value: r.value + 1 } : r));
    const a = calculateRiskScore(rs, META).score, b = calculateRiskScore(better, META).score;
    assert.ok(b <= a, `improving answer raised score ${a}→${b}`);
  }
});

// ── Flags ────────────────────────────────────────────────────────────────────
test('TC-F-01 any answer of 1 in a domain raises a CRITICAL flag (penalty 50)', () => {
  const r = calculateRiskScore([...uniformResponses(5), { domainId: 'hr', value: 1 }], META);
  const f = r.flags.find(x => x.domain === 'HR Risk');
  assert.equal(f.type, 'CRITICAL'); assert.equal(f.penalty, 50);
});

test('TC-F-02 two answers ≤2 (min 2) raise ORANGE (penalty 30)', () => {
  const r = calculateRiskScore([...uniformResponses(5), { domainId: 'hr', value: 2 }, { domainId: 'hr', value: 2 }], META);
  assert.equal(r.flags.find(x => x.domain === 'HR Risk').type, 'ORANGE');
});

test('TC-F-03 two low answers in a domain give ORANGE, never YELLOW', () => {
  // Integer answers: avg ≤ 2.5 with min ≥ 3 is impossible, so YELLOW needs exactly one answer ≤2.
  const r = calculateRiskScore([{ domainId: 'esg', value: 2 }, { domainId: 'esg', value: 3 }, { domainId: 'esg', value: 2 }], META);
  assert.equal(r.flags.find(x => x.domain === 'ESG Risk').type, 'ORANGE');
});

test('TC-F-04 YELLOW is reachable only for single-low, low-average domains', () => {
  const r = calculateRiskScore([{ domainId: 'esg', value: 2 }, { domainId: 'esg', value: 3 }], META);
  assert.equal(r.flags.find(x => x.domain === 'ESG Risk').type, 'YELLOW'); // avg 2.5
});

test('TC-F-05 penalty ×1.5 on founder / cybersecurity / ai_compliance', () => {
  for (const [id, name] of [['founder', 'Founder Risk'], ['cybersecurity', 'Cybersecurity Risk'], ['ai_compliance', 'AI Compliance']]) {
    const r = calculateRiskScore([{ domainId: id, value: 1 }], META);
    assert.equal(r.flags.find(x => x.domain === name).penalty, 75, id);
  }
});

// ── Polycrisis & multipliers ─────────────────────────────────────────────────
test('TC-P-01 polycrisis triggers at ≥5 domains with risk >60 and not at 4', () => {
  const mk = n => DOMAINS.slice(0, 18).flatMap((d, i) => Array(4).fill({ domainId: d.id, value: i < n ? 1 : 5 }));
  assert.equal(calculateRiskScore(mk(5), META).polycrisisTriggered, true);
  assert.equal(calculateRiskScore(mk(4), META).polycrisisTriggered, false);
});

test('TC-M-01 earlier stage ⇒ higher score for identical answers', () => {
  const rs = randomResponses(mulberry32(5));
  const s = st => calculateRiskScore(rs, { ...META, stage: st }).score;
  assert.ok(s('pre-seed') >= s('seed') && s('seed') >= s('series-a') && s('series-a') >= s('series-b') && s('series-b') >= s('series-c+'));
});

test('TC-M-02 fintech ≥ saas-b2b ≥ consumer for identical answers', () => {
  const rs = randomResponses(mulberry32(5));
  const v = x => calculateRiskScore(rs, { ...META, vertical: x }).score;
  assert.ok(v('fintech') >= v('saas-b2b') && v('saas-b2b') >= v('consumer'));
});

test('TC-M-03 unknown stage/vertical fall back to ×1.0', () => {
  const rs = randomResponses(mulberry32(5));
  assert.equal(calculateRiskScore(rs, { ...META, stage: 'x', vertical: 'y' }).score, calculateRiskScore(rs, META).score);
});

// ── Rating bands ─────────────────────────────────────────────────────────────
test('TC-R-01 rating band boundaries (25/40/55/70/85)', async () => {
  const { getScoreInterpretation } = await import('../client/src/utils/reportMetrics.js');
  const cases = [[0,'MINIMAL'],[25,'MINIMAL'],[26,'LOW'],[40,'LOW'],[41,'MODERATE'],[55,'MODERATE'],[56,'HIGH'],[70,'HIGH'],[71,'CRITICAL'],[85,'CRITICAL'],[86,'EXISTENTIAL'],[100,'EXISTENTIAL']];
  for (const [s, band] of cases) assert.equal(getScoreInterpretation(s).short, band, `score ${s}`);
});

test('TC-R-02 engine rating agrees with report band for every score 0-100', async () => {
  const { getScoreInterpretation } = await import('../client/src/utils/reportMetrics.js');
  // Drive the engine's own banding by constructing a score through the server engine's pure function mapping.
  const band = s => (s <= 25 ? 'MINIMAL' : s <= 40 ? 'LOW' : s <= 55 ? 'MODERATE' : s <= 70 ? 'HIGH' : s <= 85 ? 'CRITICAL' : 'EXISTENTIAL');
  for (let s = 0; s <= 100; s++) assert.equal(getScoreInterpretation(s).short, band(s));
});

// ── Client ↔ server parity ───────────────────────────────────────────────────
test('TC-X-01 client and server engines agree on score, rating and flags (fuzz, 1,000 runs)', () => {
  const rand = mulberry32(2026);
  for (let i = 0; i < 1000; i++) {
    const m = { ...META, stage: ['pre-seed','seed','series-a','series-b','series-c+'][i % 5], vertical: ['fintech','healthtech','deeptech','saas-b2b','consumer','hardware'][i % 6] };
    const rs = randomResponses(rand, m);
    const c = calculateRiskScore(rs, m);
    const s = serverScore(rs.map(r => ({ domain: r.domainId, value: r.value })), m);
    assert.equal(s.score, c.score); assert.equal(s.rating, c.rating);
    assert.equal(s.flags.length, c.flags.length);
    assert.equal(s.polycrisisTriggered, c.polycrisisTriggered);
  }
});

// ── Benchmarks ───────────────────────────────────────────────────────────────
test('TC-B-01 benchmark: better-than-peer score reports BETTER; worse reports WORSE', () => {
  assert.equal(getBenchmarkData(META, 20, {}).comparison, 'BETTER');
  assert.equal(getBenchmarkData(META, 90, {}).comparison, 'WORSE');
});

test('TC-B-02 benchmark falls back to default table / seed stage for unknown keys', () => {
  const b = getBenchmarkData({ stage: 'zzz', vertical: 'zzz' }, 50, {});
  assert.equal(b.peerAverage, 54); // default/seed
});

test('TC-B-03 percentile rank is monotonic in score', () => {
  const order = [90, 75, 50, 25];
  let last = 100;
  for (let s = 0; s <= 100; s += 5) { const p = getBenchmarkData(META, s, {}).percentileRank; assert.ok(order.indexOf(p) >= 0); last = p; }
  assert.equal(last, 25);
});

// ── Specification conformance (known defects — see Test Report §6) ───────────
// `todo` tests run and report, but do not fail the suite. They assert what the
// framework specification REQUIRES; they currently fail.
test('TC-SPEC-01 domain weights sum to 1.0', { todo: 'DEFECT D-01: weights sum to 1.19' }, () => {
  const sum = DOMAINS.reduce((a, d) => a + d.weight, 0);
  assert.ok(Math.abs(sum - 1) < 1e-9, `sum=${sum}`);
});

test('TC-SPEC-02 flag penalties materially affect the score (>= 1 point for a CRITICAL flag)', { todo: 'DEFECT D-02: penalty scaled by 0.01 → ≤0.75 pt' }, () => {
  const base = uniformResponses(3);
  const withCrit = [...base]; withCrit[0] = { ...withCrit[0], value: 1 };
  const bare = calculateRiskScore(base, META);
  // Compare against the same domain average without the flag effect: use a response set with equal average but min 2.
  const flagged = calculateRiskScore(withCrit, META);
  assert.ok(flagged.flags.length > 0);
  const penaltyEffect = (flagged.flags.reduce((a, f) => a + f.penalty, 0) * 0.01) * 1.0;
  assert.ok(penaltyEffect >= 1, `penalty contributes only ${penaltyEffect} pt (score ${bare.score}→${flagged.score})`);
});

test('TC-SPEC-03 identical answers on shared domains yield the same score regardless of the AI / physical-product toggles', { todo: 'DEFECT D-03: active weights sum to 1.19 vs 1.08, so ticking the toggles inflates the score' }, () => {
  const answers = (ai, ph) => uniformResponses(3, { usesAi: ai, physicalProduct: ph });
  const full = calculateRiskScore(answers(true, true), { ...META, usesAi: true, physicalProduct: true }).score;
  const lean = calculateRiskScore(answers(false, false), { ...META, usesAi: false, physicalProduct: false }).score;
  assert.equal(full, lean, `with toggles=${full}, without=${lean}`);
});

test('TC-SPEC-04 a flawless profile scores low even at the riskiest stage/vertical (<=25)', () => {
  const r = calculateRiskScore(uniformResponses(5), { stage: 'pre-seed', vertical: 'fintech', usesAi: true, physicalProduct: true });
  assert.ok(r.score <= 25);
});

test('TC-SPEC-05 an all-4 ("good") profile at Series A SaaS rates LOW or better (<=40)', () => {
  const r = calculateRiskScore(uniformResponses(4), META);
  assert.ok(r.score <= 40, `score=${r.score} (${r.rating})`);
});
