import { PGlite } from '@electric-sql/pglite';

import { createApp, seedStore } from '../server/app.js';
import { Store } from '../server/store.js';
import { PgStore } from '../server/pg_store.js';
import { createEngine } from '../ai/index.js';

/** The stores tests run on: TEST_STORE=pg uses Postgres (PGlite, inside Node). */
export async function newStore(kind = process.env.TEST_STORE) {
  return kind === 'pg' ? new PgStore(await PGlite.create()) : new Store(null);
}

/** Boots the app on a free port. llm = null uses the offline grader. */
export async function boot({ llm = null, seed = { samples: true, demoAccounts: true }, teacherInviteCode = null, store = null, mailer, now } = {}) {
  const own = !store;
  store ??= await newStore();
  await seedStore(store, seed);
  /** Every email sent: { to, code, purpose }. */
  const mails = [];
  if (mailer === undefined) mailer = { secret: 'test', send: async (m) => void mails.push(m) };
  const app = createApp({ engine: createEngine({ llm, offline: true }), store, publicDir: null, limits: { aiPerMinute: 1000, emailsPerMinute: 1000 }, teacherInviteCode, mailer, now });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body, token) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() };
  };
  const close = async () => {
    await new Promise((r) => server.close(r));
    if (own) await store.close();
  };
  /** Registers or logs in, then enters the emailed code. */
  const withCode = async (path, body) => {
    const asked = await call('POST', path, body);
    if (asked.status !== 202) return asked;
    return call('POST', '/auth/verify', { challenge_id: asked.body.challenge_id, code: mails.at(-1).code });
  };
  return { store, call, withCode, mails, close };
}

export const ANSWER =
  'Binary search only works on a sorted list. It looks at the middle element and compares it with the target. If the target is bigger it throws away the left half, otherwise the right half. It keeps halving until it finds the value or there is nothing left, so it takes about log n steps.';
