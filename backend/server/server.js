import './env.js';
import { createApp, seedStore } from './app.js';
import { openStore } from './store.js';
import { createEngine } from '../ai/index.js';

const PORT = process.env.PORT ?? 8000;
const engine = createEngine();
const store = await openStore();
await seedStore(store);
const app = createApp({ engine, store });

const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`VivDuck listening on http://0.0.0.0:${PORT}`);
  console.log(
    {
      gemini: `AI: Gemini (${engine.model})`,
      offline: 'AI: offline keyword grader (OFFLINE_GRADER=true)',
      not_configured: 'AI: NOT CONFIGURED. Set LLM_API_KEY; grading returns 503 until then.',
    }[engine.mode],
  );
  console.log(`Data: ${{ postgres: 'Postgres (DATABASE_URL)', file: store.file, memory: 'in memory only (set DATA_DIR or DATABASE_URL to keep it)' }[store.kind]}`);
});

for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(async () => {
      await store.close();
      process.exit(0);
    });
    setTimeout(() => store.close().finally(() => process.exit(0)), 3000).unref();
  });
}
