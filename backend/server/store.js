// Where accounts, questions, vivas and answer sheets live. Two stores with the
// same async methods: Store (memory, flushed to one JSON file) and PgStore
// (pg_store.js). Records are handed out as copies: a change is only kept when
// it is put or patched back.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const EMPTY = () => ({ users: [], tokens: {}, sessions: {}, questions: {}, sheets: {}, codes: {} });
const copy = (v) => (v == null ? null : structuredClone(v));

/** Enough for a class on one server. With no DATA_DIR nothing touches disk. */
export class Store {
  constructor(dir = null) {
    this.file = dir ? path.join(dir, 'vivduck.json') : null;
    this.kind = this.file ? 'file' : 'memory';
    this.data = EMPTY();
    this.locks = new Map();
    this._timer = null;
    if (this.file && fs.existsSync(this.file)) {
      try {
        this.data = { ...EMPTY(), ...JSON.parse(fs.readFileSync(this.file, 'utf8')) };
      } catch (e) {
        console.error(`[store] could not read ${this.file}, starting empty:`, e.message);
      }
    }
  }

  /** Coalesces writes; the file is replaced atomically. */
  save() {
    if (!this.file || this._timer) return;
    this._timer = setTimeout(() => {
      this._timer = null;
      this.flush();
    }, 50);
  }

  flush() {
    if (!this.file) return;
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data));
    fs.renameSync(tmp, this.file);
  }

  async close() {
    this.flush();
  }

  // Users & tokens
  async userByEmail(email) {
    return copy(this.data.users.find((u) => u.email === email.toLowerCase()));
  }
  async userByToken(token) {
    const id = Object.hasOwn(this.data.tokens, token) ? this.data.tokens[token] : null;
    return id ? copy(this.data.users.find((u) => u.id === id)) : null;
  }
  /** The new user, or null when the email is already taken. */
  async addUser(user) {
    if (this.data.users.some((u) => u.email === user.email)) return null;
    this.data.users.push(copy(user));
    this.save();
    return user;
  }
  /** Changes only [fields] of a user. */
  async patchUser(id, fields) {
    const u = this.data.users.find((x) => x.id === id);
    if (!u) return null;
    Object.assign(u, copy(fields));
    this.save();
    return copy(u);
  }
  async addToken(token, userId) {
    this.data.tokens[token] = userId;
    this.save();
  }
  /** Signs a user out everywhere except [keep] (after a password change). */
  async dropTokens(userId, keep = null) {
    for (const [t, id] of Object.entries(this.data.tokens)) {
      if (id === userId && t !== keep) delete this.data.tokens[t];
    }
    this.save();
  }

  // Email codes (codes.js)
  /** Adds a code and forgets those made before [since]. */
  async addCode(c, since) {
    for (const old of Object.values(this.data.codes)) if (old.created < since) delete this.data.codes[old.id];
    this._put('codes', c);
  }
  async code(id) {
    return copy(this._get('codes', id));
  }
  async countCodes(email, purpose, since) {
    return Object.values(this.data.codes).filter((c) => c.email === email && c.purpose === purpose && c.created >= since).length;
  }
  /** Counts one try. The code as it now is, or null when it can't be tried any more. */
  async tryCode(id, maxTries, now) {
    const c = this._get('codes', id);
    if (!c || c.used || c.tries >= maxTries || c.expires <= now) return null;
    c.tries++;
    this.save();
    return copy(c);
  }
  /** Marks a code used. True for the one request that did it. */
  async useCode(id) {
    const c = this._get('codes', id);
    if (!c || c.used) return false;
    c.used = true;
    this.save();
    return true;
  }

  _get(table, id) {
    return Object.hasOwn(this.data[table], id) ? this.data[table][id] : null;
  }
  _put(table, record) {
    this.data[table][record.id] = copy(record);
    this.save();
    return record;
  }

  // Questions written by teachers or students (rubric + who/when)
  async question(id) {
    return copy(this._get('questions', id));
  }
  async putQuestion(q) {
    return this._put('questions', q);
  }
  async questions() {
    return copy(Object.values(this.data.questions));
  }

  // Sessions
  async session(id) {
    return copy(this._get('sessions', id));
  }
  /** Adds a session; one with the same id is left as it is. */
  async addSession(s) {
    if (!this._get('sessions', s.id)) this._put('sessions', s);
    return s;
  }
  /**
   * Changes only [fields], so two requests that change different things don't
   * undo each other. With [ifNull], only when that field is still empty.
   * Returns the session as it now is.
   */
  async patchSession(id, fields, { ifNull = null } = {}) {
    const s = this._get('sessions', id);
    if (!s) return null;
    if (!ifNull || s[ifNull] == null) {
      Object.assign(s, copy(fields));
      this.save();
    }
    return copy(s);
  }
  async sessions() {
    return copy(Object.values(this.data.sessions));
  }
  async sessionsOf(userId) {
    return copy(Object.values(this.data.sessions).filter((s) => s.user_id === userId));
  }
  /**
   * Claims a session for one request. Returns a key for unlockSession, or null
   * while another request has it. A lock runs out after [ms], so a request
   * that died can't block the viva for good.
   */
  async lockSession(id, ms) {
    const now = Date.now();
    const held = this.locks.get(id);
    if (held && held.until > now) return null;
    const key = crypto.randomUUID();
    this.locks.set(id, { key, until: now + ms });
    return key;
  }
  async unlockSession(id, key) {
    if (this.locks.get(id)?.key === key) this.locks.delete(id);
  }

  // Whole answer sheets a teacher scanned and graded
  async sheet(id) {
    return copy(this._get('sheets', id));
  }
  async putSheet(s) {
    return this._put('sheets', s);
  }
  async sheets() {
    return copy(Object.values(this.data.sheets));
  }
}

export const databaseUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL || null;

/** Postgres when DATABASE_URL is set, else the JSON file in DATA_DIR, else memory. */
export async function openStore() {
  const url = databaseUrl();
  if (!url) return new Store(process.env.DATA_DIR || null);
  const { connectPg } = await import('./pg_store.js');
  return connectPg(url);
}
