// Email codes for signup, login and forgotten passwords (contract 12).
import test from 'node:test';
import assert from 'node:assert/strict';

import { boot } from './helpers.js';
import { makeMailer, message } from '../server/mail.js';

const MIN = 60_000;
const RIYA = { name: 'Riya', email: 'Riya@Example.com', password: 'first-pass', role: 'student' };
const LOGIN = { email: 'riya@example.com', password: 'first-pass' };
const not = (code) => (code === '000000' ? '111111' : '000000');

/** Boots with a clock the test can move. */
async function start(opts = {}) {
  const clock = { at: Date.now() };
  const app = await boot({ ...opts, now: () => clock.at });
  const verify = (challenge, code) => app.call('POST', '/auth/verify', { challenge_id: challenge.body.challenge_id, code });
  return { ...app, clock, verify };
}
const scenario = (name, run, opts) =>
  test(name, async () => {
    const app = await start(opts);
    try {
      await run(app);
    } finally {
      await app.close();
    }
  });

scenario('signing up makes the account only after the code', async ({ call, mails, store, verify }) => {
  const asked = await call('POST', '/auth/register', RIYA);
  assert.equal(asked.status, 202);
  assert.deepEqual(Object.keys(asked.body).sort(), ['challenge_id', 'email']);
  assert.equal(await store.userByEmail('riya@example.com'), null);
  assert.equal(mails[0].to, 'riya@example.com');
  assert.match(mails[0].code, /^\d{6}$/);
  assert.ok(!JSON.stringify(await store.code(asked.body.challenge_id)).includes(mails[0].code), 'the code itself is not stored');

  assert.equal((await verify(asked, not(mails[0].code))).status, 401);
  const done = await verify(asked, ` ${mails[0].code.slice(0, 3)} ${mails[0].code.slice(3)}`);
  assert.equal(done.status, 201);
  assert.equal(done.body.user.name, 'Riya');
  assert.equal((await call('GET', '/auth/me', undefined, done.body.token)).status, 200);
  assert.equal((await verify(asked, mails[0].code)).status, 410, 'a code works once');
  assert.equal((await call('POST', '/auth/register', RIYA)).status, 409);
});

scenario('two people signing up with one email: the first code wins', async ({ call, mails, verify }) => {
  const a = await call('POST', '/auth/register', RIYA);
  const b = await call('POST', '/auth/register', { ...RIYA, name: 'Someone else' });
  assert.equal((await verify(a, mails[0].code)).status, 201);
  assert.equal((await verify(b, mails[1].code)).status, 409);
});

scenario('logging in needs the password and then the code', async ({ call, withCode, mails, verify }) => {
  await withCode('/auth/register', RIYA);
  assert.equal((await call('POST', '/auth/login', { ...LOGIN, password: 'wrong-one' })).status, 401);
  assert.equal(mails.length, 1, 'a wrong password sends nothing');
  const asked = await call('POST', '/auth/login', LOGIN);
  assert.equal(asked.status, 202);
  assert.equal(asked.body.token, undefined);
  assert.equal((await verify(asked, mails.at(-1).code)).status, 200);

  const demo = await call('POST', '/auth/login', { email: 'student@vivduck.test', password: 'quack-quack-1' });
  assert.equal(demo.status, 200, 'demo logins skip the code');
});

scenario('a code stops after five tries or ten minutes', async ({ call, withCode, mails, verify, clock }) => {
  await withCode('/auth/register', RIYA);
  const a = await call('POST', '/auth/login', LOGIN);
  const code = mails.at(-1).code;
  const wrong = await Promise.all(Array.from({ length: 5 }, () => verify(a, not(code))));
  assert.deepEqual(wrong.map((r) => r.status).sort(), [401, 401, 401, 401, 410]);
  assert.equal((await verify(a, code)).status, 410, 'even the right code is too late');

  const b = await call('POST', '/auth/login', LOGIN);
  clock.at += 10 * MIN;
  assert.equal((await verify(b, mails.at(-1).code)).status, 410);
});

scenario('one code sent twice at once signs in once', async ({ call, withCode, mails, verify }) => {
  await withCode('/auth/register', RIYA);
  const a = await call('POST', '/auth/login', LOGIN);
  const both = await Promise.all([verify(a, mails.at(-1).code), verify(a, mails.at(-1).code)]);
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 410]);
});

scenario('a new code can be asked for after a minute, five an hour', async ({ call, mails, verify, clock }) => {
  const first = await call('POST', '/auth/register', RIYA);
  const again = (c) => call('POST', '/auth/resend', { challenge_id: c.body.challenge_id });
  assert.equal((await again(first)).status, 429);
  clock.at += MIN;
  let last = await again(first);
  assert.equal(last.status, 202);
  assert.equal((await verify(first, mails[0].code)).status, 410, 'the old code stops working');
  assert.equal((await again(first)).status, 410);
  for (let i = 0; i < 3; i++) {
    clock.at += MIN;
    last = await again(last);
  }
  clock.at += MIN;
  assert.equal((await again(last)).status, 429);
  assert.equal(mails.length, 5);
  assert.equal((await verify(last, mails[4].code)).status, 201, 'the newest still works');
});

scenario('a forgotten password is reset by code, and other devices are signed out', async ({ call, withCode, mails }) => {
  const old = (await withCode('/auth/register', RIYA)).body.token;
  const asked = await call('POST', '/auth/forgot', { email: 'RIYA@example.com' });
  assert.equal(asked.status, 202);
  const { code, purpose } = mails.at(-1);
  assert.equal(purpose, 'reset');
  const reset = (body) => call('POST', '/auth/reset', { challenge_id: asked.body.challenge_id, code, new_password: 'second-pass', ...body });
  assert.equal((await reset({ new_password: 'short' })).status, 400);
  assert.equal((await reset({ code: not(code) })).status, 401);
  const done = await reset();
  assert.equal(done.status, 200);
  assert.equal((await call('GET', '/auth/me', undefined, old)).status, 401);
  assert.equal((await call('GET', '/auth/me', undefined, done.body.token)).status, 200);
  assert.equal((await call('POST', '/auth/login', LOGIN)).status, 401);
  assert.equal((await withCode('/auth/login', { ...LOGIN, password: 'second-pass' })).status, 200);
});

scenario('a reset code does not sign in, and a login code does not reset', async ({ call, withCode, mails, verify }) => {
  await withCode('/auth/register', RIYA);
  const forgot = await call('POST', '/auth/forgot', { email: LOGIN.email });
  assert.equal((await verify(forgot, mails.at(-1).code)).status, 410);
  const login = await call('POST', '/auth/login', LOGIN);
  const r = await call('POST', '/auth/reset', { challenge_id: login.body.challenge_id, code: mails.at(-1).code, new_password: 'second-pass' });
  assert.equal(r.status, 410);
});

scenario('"forgot" does not tell who has an account', async ({ call, withCode, mails, clock }) => {
  await withCode('/auth/register', RIYA);
  const tryAll = async (email) => {
    const seen = [];
    const asked = await call('POST', '/auth/forgot', { email });
    const id = asked.body.challenge_id;
    seen.push(asked.status, Object.keys(asked.body).join(), id.length);
    const real = mails.at(-1).code;
    for (let i = 0; i < 6; i++) {
      const r = await call('POST', '/auth/reset', { challenge_id: id, code: not(real), new_password: 'second-pass' });
      seen.push(r.status, r.body.error);
    }
    clock.at += MIN;
    seen.push((await call('POST', '/auth/resend', { challenge_id: id })).status);
    for (let i = 0; i < 4; i++) seen.push((await call('POST', '/auth/forgot', { email })).status);
    return seen;
  };
  const known = await tryAll('riya@example.com');
  const sent = mails.length;
  assert.deepEqual(await tryAll('nobody@example.com'), known);
  assert.deepEqual(await tryAll('student@vivduck.test'), known, 'demo accounts cannot be reset');
  assert.equal(mails.length, sent, 'and nothing was sent');
  assert.equal((await call('POST', '/auth/login', LOGIN)).status, 202, 'using up the resets does not block signing in');
});

scenario(
  'without email set up, nobody gets in on a password alone',
  async ({ call, store }) => {
    for (const [path, body] of [
      ['/auth/register', RIYA],
      ['/auth/forgot', { email: LOGIN.email }],
      ['/auth/verify', { challenge_id: 'c_x', code: '123456' }],
    ]) {
      assert.equal((await call('POST', path, body)).status, 503, path);
    }
    assert.equal(await store.userByEmail(LOGIN.email), null);
  },
  { mailer: null },
);

const broken = { secret: 'x', send: async () => Promise.reject(new Error('down')) };
scenario('an email that cannot be sent is reported', async ({ call }) => {
  assert.equal((await call('POST', '/auth/register', RIYA)).status, 502);
  assert.equal((await call('POST', '/auth/forgot', { email: LOGIN.email })).status, 202);
}, { mailer: broken });

test('the mailer: terminal on a local computer, nothing on a server without settings', () => {
  assert.equal(makeMailer({ VERCEL: '1' }), null);
  assert.equal(makeMailer({ NODE_ENV: 'production' }), null);
  assert.equal(makeMailer({ VERCEL: '1', MAIL_USER: 'a@gmail.com' }), null);
  assert.ok(makeMailer({}));
  assert.equal(makeMailer({ VERCEL: '1', MAIL_USER: 'a@gmail.com', MAIL_APP_PASSWORD: 'ab cd' }).secret, 'abcd');
  const m = message({ to: 'a@b.co', code: '012345', purpose: 'login' });
  assert.ok(m.subject.includes('012345') && m.text.includes('012345') && m.html.includes('012345'));
});
