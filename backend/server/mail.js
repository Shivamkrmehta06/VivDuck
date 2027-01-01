// Sends the email codes, through Gmail. MAIL_USER is the Gmail address and
// MAIL_APP_PASSWORD an app password made for it (not the account's password).
import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

const SUBJECT = {
  register: 'confirm your email',
  login: 'finish signing in',
  reset: 'choose a new password',
};

/**
 * { send({ to, code, purpose }), secret }. Without the Gmail settings, codes
 * are printed in the terminal on a local computer, and null is returned on a
 * server: signing in must not skip the check because a setting is missing.
 */
export function makeMailer(env = process.env) {
  const user = env.MAIL_USER?.trim();
  const pass = env.MAIL_APP_PASSWORD?.replace(/\s/g, '');
  if (!user || !pass) {
    if (env.VERCEL || env.RENDER || env.NODE_ENV === 'production') return null;
    return {
      secret: crypto.randomBytes(32).toString('hex'),
      send: async ({ to, code, purpose }) => console.log(`[mail] not set up, so here is the code for ${to} (${purpose}): ${code}`),
    };
  }
  const transport = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: { user, pass },
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    secret: pass,
    send: (m) => transport.sendMail({ from: { name: 'VivDuck', address: user }, ...message(m) }),
  };
}

/** Says nothing the person typed (like a name), so it can't carry someone else's message. */
export function message({ to, code, purpose }) {
  const why = SUBJECT[purpose];
  const note = "It works once, for 10 minutes. If you didn't ask for it, you can ignore this email. Never share the code with anyone.";
  return {
    to: { name: '', address: to },
    subject: `${code} is your VivDuck code`,
    text: `Use this code to ${why} on VivDuck:\n\n${code}\n\n${note}\n`,
    html: `<div style="font-family:Arial,sans-serif;max-width:440px;margin:auto;padding:24px;color:#111827">
<p style="font-size:20px;font-weight:bold;margin:0 0 16px">Viv<span style="color:#E8692C">Duck</span></p>
<p>Use this code to ${why}:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;background:#FEF4DC;border-radius:12px;padding:16px;text-align:center">${code}</p>
<p style="color:#5B6475;font-size:14px">${note}</p>
</div>`,
  };
}
