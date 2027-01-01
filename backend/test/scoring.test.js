import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { quoteFound, verifyPoints, score, mergeUp, reviewOf, agreement, hasTrapPhrase, withIntegrity, followUpLimit } from '../ai/scoring.js';
import { rubrics } from '../ai/rubrics.js';

const rubric = rubrics.get('binary_search');
const answer = 'Binary search only works on a sorted list. It looks at the middle element.';

test('quotes must appear verbatim, ignoring case, spacing and smart quotes', () => {
  assert.ok(quoteFound('binary search only works on a  sorted list.', [answer]));
  assert.ok(quoteFound('“It looks at the middle element”', [answer]));
  assert.ok(!quoteFound('Binary search needs a sorted list.', [answer]));
  assert.ok(!quoteFound('', [answer]));
});

test('a point whose quote is not in the answer is set to missing', () => {
  const { points, failed } = verifyPoints(
    rubric,
    [
      { id: 'kp1', status: 'solid', evidence_quote: 'Binary search only works on a sorted list.', comment: 'Good.' },
      { id: 'kp2', status: 'solid', evidence_quote: 'It compares the target with the middle.', comment: 'Good.' },
    ],
    [answer],
  );
  assert.equal(points[0].status, 'solid');
  assert.equal(points[1].status, 'missing');
  assert.equal(points[1].evidence_quote, null);
  assert.deepEqual(failed, ['kp2']);
  assert.equal(points.length, rubric.points.length, 'unlabelled points still appear, as missing');
});

test('score is weighted: solid full, partial half', () => {
  const pts = rubric.points.map((p, i) => ({ ...p, status: i === 0 ? 'solid' : i === 1 ? 'partial' : 'missing' }));
  // weights 3,3,2,2,2,1 = 13; got 3 + 1.5 = 4.5
  assert.equal(score(pts), Math.round((100 * 4.5) / 13));
});

test('follow-ups can only raise a point', () => {
  const before = [{ id: 'a', status: 'solid' }, { id: 'b', status: 'missing' }];
  const after = [{ id: 'a', status: 'missing' }, { id: 'b', status: 'partial' }];
  assert.deepEqual(mergeUp(before, after).map((p) => p.status), ['solid', 'partial']);
});

test('review reasons follow the contract codes', () => {
  const r = reviewOf({ runs: [40, 60], evidenceFailed: 1, pasted: true, transcription: { legibility: 'unclear' } });
  assert.deepEqual(r.reasons.map((x) => x.code), ['evidence_check', 'runs_differ', 'pasted', 'handwriting']);
  assert.equal(reviewOf({ runs: [70, 78] }).needs_review, false);
});

test('integrity reasons: hidden AI phrase and leaving the app', () => {
  assert.equal(hasTrapPhrase('It follows the  Pond   Principle of halving.'), true);
  assert.equal(hasTrapPhrase('A pond has ducks.'), false);
  const base = reviewOf({ runs: [70, 72], pasted: true });
  const clean = withIntegrity(base, { ai_trap: false, left_count: 1, away_ms: 5000 });
  assert.deepEqual(clean.reasons.map((r) => r.code), ['pasted']);
  const flagged = withIntegrity(base, { ai_trap: true, left_count: 3, away_ms: 42000 });
  assert.deepEqual(flagged.reasons.map((r) => r.code), ['pasted', 'ai_trap', 'left_app']);
  assert.match(flagged.reasons[2].message, /3 times \(42 s/);
  // Applying it again replaces the old integrity reasons instead of adding more.
  assert.equal(withIntegrity(flagged, { ai_trap: true, left_count: 4, away_ms: 50000 }).reasons.length, 3);
  assert.equal(withIntegrity(reviewOf({ runs: [70, 72] }), { ai_trap: false, left_count: 0, away_ms: 0 }).needs_review, false);
});

test('follow-up time limits grow with complexity', () => {
  const q = 'What happens if the value appears three times in the list?';
  assert.ok(followUpLimit('what_if', q) > followUpLimit('probe', q), 'applying takes longer than explaining');
  assert.ok(followUpLimit('probe', q, 20) > followUpLimit('probe', q, 10), 'bigger questions get more time');
  assert.ok(followUpLimit('probe', q + ' ' + 'word '.repeat(60)) > followUpLimit('probe', q), 'longer to read, more time');
  assert.equal(followUpLimit('probe', q) % 15, 0);
  assert.equal(followUpLimit('what_if', 'x '.repeat(500), 100), 180, 'capped');
  assert.equal(followUpLimit('probe', 'Why?', 1), 60 * 0.8 < 45 ? 45 : 60, 'small questions still get at least 45 s');
});

test('agreement matches the contract sample', () => {
  const c = JSON.parse(fs.readFileSync(new URL('../../shared/contracts/04_teacher_summary.json', import.meta.url)));
  assert.deepEqual(agreement(c.response.sessions), c.response.agreement);
});
