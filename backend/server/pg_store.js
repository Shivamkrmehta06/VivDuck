// The store on Postgres, for hosts with no disk and several servers at once
// (Vercel). Same methods as Store in store.js; each record is one jsonb row.
import crypto from 'node:crypto';
import pg from 'pg';

const SCHEMA = `
  begin;
  select pg_advisory_xact_lock(825531);
  create table if not exists users (id text primary key, email text not null unique, data jsonb not null);
  create table if not exists tokens (token text primary key, user_id text not null references users (id) on delete cascade);
  create index if not exists tokens_user on tokens (user_id);
  create table if not exists questions (id text primary key, data jsonb not null);
  create table if not exists sessions (id text primary key, user_id text, data jsonb not null, lock_key text, lock_until bigint);
  create index if not exists sessions_user on sessions (user_id);
  create table if not exists sheets (id text primary key, data jsonb not null);
  create table if not exists codes (id text primary key, email text not null, purpose text not null, created bigint not null, expires bigint not null, tries int not null default 0, used boolean not null default false, data jsonb not null);
  create index if not exists codes_email on codes (email, purpose);
  commit;
`;

/** jsonb refuses NUL characters and half emoji, which pasted text can contain. */
const json = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'string' ? x.replaceAll('\0', '').toWellFormed() : x));

export function connectPg(url) {
  const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 5000, connectionTimeoutMillis: 10_000 });
  // An idle connection the database closed; the pool opens a new one.
  pool.on('error', (e) => console.error('[store] idle database connection lost:', e.message));
  const store = new PgStore({ query: (q, p) => pool.query(q, p), exec: (q) => pool.query(q), close: () => pool.end() });
  store.pool = pool;
  return store;
}

export class PgStore {
  /** [db] is { query(sql, params) -> { rows }, exec(sql), close() }. */
  constructor(db) {
    this.db = db;
    this.kind = 'postgres';
    this._ready = null;
  }

  /** Creates the tables before the first query; tried again if that failed. */
  _init() {
    this._ready ??= this.db.exec(SCHEMA).catch((e) => {
      this._ready = null;
      throw e;
    });
    return this._ready;
  }
  async _rows(sql, params = []) {
    await this._init();
    return (await this.db.query(sql, params)).rows;
  }
  async _one(sql, params) {
    return (await this._rows(sql, params))[0]?.data ?? null;
  }
  async _all(sql, params) {
    return (await this._rows(sql, params)).map((r) => r.data);
  }

  async close() {
    await this.db.close();
  }

  // Users & tokens
  userByEmail(email) {
    return this._one('select data from users where email = $1', [email.toLowerCase()]);
  }
  userByToken(token) {
    return this._one('select u.data from tokens t join users u on u.id = t.user_id where t.token = $1', [token]);
  }
  addUser(user) {
    return this._one('insert into users (id, email, data) values ($1, $2, $3::jsonb) on conflict (email) do nothing returning data', [
      user.id,
      user.email,
      json(user),
    ]);
  }
  patchUser(id, fields) {
    return this._one('update users set data = data || $2::jsonb where id = $1 returning data', [id, json(fields)]);
  }
  async addToken(token, userId) {
    await this._rows('insert into tokens (token, user_id) values ($1, $2)', [token, userId]);
  }
  async dropTokens(userId, keep = null) {
    await this._rows('delete from tokens where user_id = $1 and token is distinct from $2::text', [userId, keep]);
  }

  // Email codes (codes.js)
  async addCode(c, since) {
    await this._rows('delete from codes where created < $1', [since]);
    await this._rows('insert into codes (id, email, purpose, created, expires, data) values ($1, $2, $3, $4, $5, $6::jsonb)', [
      c.id,
      c.email,
      c.purpose,
      c.created,
      c.expires,
      json(c),
    ]);
  }
  code(id) {
    return this._one("select data || jsonb_build_object('tries', tries, 'used', used) as data from codes where id = $1", [id]);
  }
  async countCodes(email, purpose, since) {
    const rows = await this._rows('select count(*)::int as n from codes where email = $1 and purpose = $2 and created >= $3', [email, purpose, since]);
    return rows[0].n;
  }
  tryCode(id, maxTries, now) {
    return this._one(
      "update codes set tries = tries + 1 where id = $1 and not used and tries < $2 and expires > $3 returning data || jsonb_build_object('tries', tries) as data",
      [id, maxTries, now],
    );
  }
  async useCode(id) {
    return (await this._rows('update codes set used = true where id = $1 and not used returning id', [id])).length > 0;
  }

  // Questions
  question(id) {
    return this._one('select data from questions where id = $1', [id]);
  }
  putQuestion(q) {
    return this._one('insert into questions (id, data) values ($1, $2::jsonb) on conflict (id) do update set data = excluded.data returning data', [
      q.id,
      json(q),
    ]);
  }
  questions() {
    return this._all('select data from questions');
  }

  // Sessions
  session(id) {
    return this._one('select data from sessions where id = $1', [id]);
  }
  async addSession(s) {
    await this._rows('insert into sessions (id, user_id, data) values ($1, $2, $3::jsonb) on conflict (id) do nothing', [
      s.id,
      s.user_id ?? null,
      json(s),
    ]);
    return s;
  }
  async patchSession(id, fields, { ifNull = null } = {}) {
    const updated = await this._one(
      'update sessions set data = data || $2::jsonb where id = $1 and ($3::text is null or data ->> $3::text is null) returning data',
      [id, json(fields), ifNull],
    );
    return updated ?? this.session(id);
  }
  sessions() {
    return this._all('select data from sessions');
  }
  sessionsOf(userId) {
    return this._all('select data from sessions where user_id = $1', [userId]);
  }
  async lockSession(id, ms) {
    const key = crypto.randomUUID();
    const now = Date.now();
    const got = await this._rows(
      'update sessions set lock_key = $2, lock_until = $3 where id = $1 and (lock_until is null or lock_until <= $4) returning id',
      [id, key, now + ms, now],
    );
    return got.length ? key : null;
  }
  async unlockSession(id, key) {
    await this._rows('update sessions set lock_key = null, lock_until = null where id = $1 and lock_key = $2', [id, key]);
  }

  // Answer sheets
  sheet(id) {
    return this._one('select data from sheets where id = $1', [id]);
  }
  putSheet(s) {
    return this._one('insert into sheets (id, data) values ($1, $2::jsonb) on conflict (id) do update set data = excluded.data returning data', [
      s.id,
      json(s),
    ]);
  }
  sheets() {
    return this._all('select data from sheets');
  }
}
