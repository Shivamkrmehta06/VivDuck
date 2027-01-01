// The API as one Vercel function (see vercel.json). Vercel serves the web build
// itself; everywhere else server.js runs the same app.
import { attachDatabasePool, waitUntil } from '@vercel/functions';

import { createApp, seedStore } from './app.js';
import { databaseUrl, openStore } from './store.js';

async function start() {
  if (!databaseUrl()) {
    // Without one, accounts and vivas would vanish between requests.
    console.error('DATABASE_URL is not set. Add a Postgres database to this Vercel project, then redeploy.');
    return (_req, res) => {
      res.statusCode = 503;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: 'This server has no database yet. Ask the admin to add one.' }));
    };
  }
  const store = await openStore();
  attachDatabasePool(store.pool);
  await seedStore(store);
  if (!process.env.TEACHER_INVITE_CODE) console.warn('TEACHER_INVITE_CODE is not set: anyone can register as a teacher.');
  return createApp({ store, publicDir: null, background: waitUntil });
}

export default await start();
