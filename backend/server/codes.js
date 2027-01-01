// The 6-digit codes sent by email (contract 12). One record per email sent,
// kept for an hour so they can be counted. Only a keyed hash of the code is
// stored.
import crypto from 'node:crypto';

export const CODE_MS = 10 * 60_000;
export const RESEND_MS = 60_000;
export const MAX_TRIES = 5;
export const MAX_PER_HOUR = 5;
const HOUR = 3_600_000;

export class CodeError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const WRONG = "That code isn't right. Check the newest email from VivDuck.";
const OVER = 'That code has expired or was already used. Ask for a new one.';

export function makeCodes({ store, mailer, background = () => {}, now = Date.now }) {
  const hash = (id, code) => crypto.createHmac('sha256', mailer.secret).update(`${id}:${code}`).digest('hex');

  function ready() {
    if (!mailer) throw new CodeError(503, "This server can't send emails yet, so nobody can sign in. Ask the admin to set up email.");
  }

  /**
   * Emails a new code. [to] is what it is for: { purpose, email, user_id?, pending? }.
   * A [decoy] looks the same from outside but sends nothing and never works.
   * A [quiet] one doesn't wait for the email, so timing gives nothing away.
   */
  async function start({ purpose, email, user_id = null, pending = null, decoy = false, quiet = false }) {
    ready();
    const at = now();
    // Counted per purpose: asking for resets can't use up someone's sign-ins.
    if ((await store.countCodes(email, purpose, at - HOUR)) >= MAX_PER_HOUR) {
      throw new CodeError(429, 'Too many codes for this email. Please try again in an hour.');
    }
    const id = `c_${crypto.randomBytes(18).toString('base64url')}`;
    const code = String(crypto.randomInt(1_000_000)).padStart(6, '0');
    await store.addCode(
      { id, purpose, email, user_id, pending, decoy, quiet, hash: decoy ? null : hash(id, code), tries: 0, used: false, created: at, expires: at + CODE_MS },
      at - HOUR,
    );
    if (!decoy) {
      const sent = mailer.send({ to: email, code, purpose });
      if (quiet) {
        background(sent.catch((e) => console.error('[mail] could not send:', e.message)));
      } else {
        try {
          await sent;
        } catch (e) {
          console.error('[mail] could not send:', e.message);
          await store.useCode(id);
          throw new CodeError(502, "We couldn't send the email. Check the address and try again in a minute.");
        }
      }
    }
    return { challenge_id: id, email };
  }

  /** The same again, with a new code; the old one stops working. */
  async function resend(id) {
    ready();
    const c = await store.code(id);
    if (!c || c.used || now() - c.created > HOUR) throw new CodeError(410, 'That took too long. Please start again.');
    const wait = Math.ceil((c.created + RESEND_MS - now()) / 1000);
    if (wait > 0) throw new CodeError(429, `Please wait ${wait} seconds before asking for a new code.`);
    const next = await start(c);
    await store.useCode(id);
    return next;
  }

  /** Uses up the code and returns its record, or throws. */
  async function finish(id, code, purposes) {
    ready();
    // Counted before it is checked, so guesses sent together all count.
    const c = await store.tryCode(id, MAX_TRIES, now());
    if (!c || !purposes.includes(c.purpose)) throw new CodeError(410, OVER);
    const got = Buffer.from(hash(id, code), 'hex');
    if (c.decoy || !crypto.timingSafeEqual(got, Buffer.from(c.hash, 'hex'))) {
      throw c.tries >= MAX_TRIES ? new CodeError(410, 'Too many wrong codes. Ask for a new one.') : new CodeError(401, WRONG);
    }
    if (!(await store.useCode(id))) throw new CodeError(410, OVER);
    return c;
  }

  return { start, resend, finish, ready };
}
