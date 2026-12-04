import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { QUESTION_POOL, DOMAINS } from '../client/src/utils/riskEngine.js';

const require = createRequire(import.meta.url);
const SERVER_Q = require('../server/questions.js');

test('TC-Q-01 client pool covers exactly the 18 declared domains', () => {
  assert.equal(DOMAINS.length, 18);
  assert.deepEqual(Object.keys(QUESTION_POOL).sort(), DOMAINS.map(d => d.id).sort());
});

test('TC-Q-02 every client domain has 11-12 non-empty questions', () => {
  for (const [id, qs] of Object.entries(QUESTION_POOL)) {
    assert.ok(qs.length >= 11 && qs.length <= 12, `${id} has ${qs.length}`);
    qs.forEach(q => assert.ok(typeof q === 'string' && q.trim().length > 10, `${id}: empty/short question`));
  }
});

test('TC-Q-03 no duplicate question text anywhere in the client pool', () => {
  const all = Object.values(QUESTION_POOL).flat().map(s => s.trim().toLowerCase());
  assert.equal(new Set(all).size, all.length);
});

test('TC-Q-04 client pool size is 215 (strategic has 11, all others 12)', () => {
  assert.equal(Object.values(QUESTION_POOL).flat().length, 215);
});

test('TC-Q-05 server fixed bank has the same 18 domains and 80 questions', () => {
  assert.deepEqual(Object.keys(SERVER_Q).sort(), DOMAINS.map(d => d.id).sort());
  assert.equal(Object.values(SERVER_Q).flat().length, 80);
});

test('TC-Q-06 server bank per-domain counts match the specification (2-5)', () => {
  const expected = { strategic:4, financial:5, compliance:5, operational:5, cybersecurity:5, hr:5, capital_markets:5,
    founder:5, reputation:5, esg:5, supply_chain:5, ai_compliance:5, market:4, climate:4, investment:4, external:4,
    cyber_physical:3, polycrisis:2 };
  for (const [k, n] of Object.entries(expected)) assert.equal(SERVER_Q[k].length, n, k);
});

test('TC-Q-07 questions are statements answerable on an agree/disagree scale (no question marks)', () => {
  const all = [...Object.values(QUESTION_POOL).flat(), ...Object.values(SERVER_Q).flat()];
  assert.deepEqual(all.filter(q => q.includes('?')), []);
});

test('TC-Q-08 no question is double-barrelled with "and" + "or" overload (readability heuristic, <=40 words)', () => {
  const long = Object.values(QUESTION_POOL).flat().filter(q => q.split(/\s+/).length > 40);
  assert.deepEqual(long, []);
});
