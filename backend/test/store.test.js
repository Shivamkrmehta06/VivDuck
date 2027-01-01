// What several servers sharing one store rely on, on both stores.
import { test } from 'node:test';
import assert from 'node:assert/strict';

import { boot, newStore, ANSWER } from './helpers.js';

const NO_SEED = { samples: false, demoAccounts: false };
const SESSION = { student_name: 'Alice', question_id: 'binary_search', answer_text: ANSWER };
const REPLY = { text: 'It would throw away the wrong half.' };

for (const kind of ['memory', 'pg']) {
  /** Two app instances on one store, like two servers. */
  async function two(fn) {
    const store = await newStore(kind);
    const a = await boot({ store, seed: NO_SEED });
    const b = await boot({ store, seed: NO_SEED });
    try {
      await fn(a.call, b.call, store, a);
    } finally {
      await a.close();
      await b.close();
      await store.close();
    }
  }

  test(`${kind}: accounts and vivas carry on on another server`, () =>
    two(async (a, b, _store, { withCode }) => {
      const reg = await withCode('/auth/register', { name: 'Al', email: 'Al@Example.com', password: 'long-enough', role: 'student' });
      assert.equal(reg.status, 201);
      assert.equal((await b('GET', '/auth/me', undefined, reg.body.token)).body.user.name, 'Al');
      const s = await a('POST', '/sessions', SESSION, reg.body.token);
      assert.equal((await b('POST', `/sessions/${s.body.session_id}/turn`, REPLY)).body.round, 1);
      assert.equal((await a('POST', `/sessions/${s.body.session_id}/turn`, REPLY)).body.round, 2);
      assert.equal((await b('POST', `/sessions/${s.body.session_id}/turn`, REPLY)).body.done, true);
      const [r1, r2] = await Promise.all([a, b].map((c) => c('GET', `/sessions/${s.body.session_id}/report`)));
      assert.equal(r1.status, 200);
      assert.deepEqual(r1.body, r2.body);
    }));

  test(`${kind}: an email registers once, even at the same moment`, () =>
    two(async (a, b, _store, { mails }) => {
      const body = { name: 'Al', email: 'al@example.com', password: 'long-enough', role: 'student' };
      const codes = [];
      for (let i = 0; i < 2; i++) {
        const { challenge_id } = (await a('POST', '/auth/register', body)).body;
        codes.push({ challenge_id, code: mails.at(-1).code });
      }
      const got = await Promise.all([a, b].map((c, i) => c('POST', '/auth/verify', codes[i])));
      assert.deepEqual(got.map((r) => r.status).sort(), [201, 409]);
    }));

  test(`${kind}: replies sent together don't both count`, () =>
    two(async (a, b, store) => {
      const { session_id: id } = (await a('POST', '/sessions', SESSION)).body;
      const key = await store.lockSession(id, 60_000);
      assert.equal((await b('POST', `/sessions/${id}/turn`, REPLY)).status, 409);
      await store.unlockSession(id, key);

      const got = await Promise.all([a, b].map((c) => c('POST', `/sessions/${id}/turn`, REPLY)));
      const ok = got.filter((r) => r.status === 200);
      assert.equal((await store.session(id)).replies.length, ok.length);
      assert.equal(new Set(ok.map((r) => r.body.round)).size, ok.length);
    }));

  test(`${kind}: a lock runs out, and its old holder can't release the new one`, () =>
    two(async (a, _b, store) => {
      const { session_id: id } = (await a('POST', '/sessions', SESSION)).body;
      const old = await store.lockSession(id, -1);
      const key = await store.lockSession(id, 60_000);
      assert.ok(old && key);
      await store.unlockSession(id, old);
      assert.equal(await store.lockSession(id, 60_000), null);
      await store.unlockSession(id, key);
      assert.ok(await store.lockSession(id, 60_000));
    }));

  test(`${kind}: a teacher score and a report saved together both stay; the first report wins`, () =>
    two(async (a, _b, store) => {
      const { session_id: id } = (await a('POST', '/sessions', SESSION)).body;
      await Promise.all([
        store.patchSession(id, { report: { n: 1 } }, { ifNull: 'report' }),
        store.patchSession(id, { teacher_score: 70 }),
      ]);
      const after = await store.patchSession(id, { report: { n: 2 } }, { ifNull: 'report' });
      assert.deepEqual([after.report, after.teacher_score], [{ n: 1 }, 70]);
    }));

  test(`${kind}: pasted text with NUL or half an emoji is accepted`, () =>
    two(async (a) => {
      const r = await a('POST', '/sessions', { ...SESSION, answer_text: `${ANSWER} \u0000 \ud83d` });
      assert.equal(r.status, 201);
    }));
}
