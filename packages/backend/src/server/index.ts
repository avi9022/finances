import '../env.js';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import {
  queryLatestBalances,
  queryMonthlyHistory,
  queryProviderHistory,
  queryProviderTransfers,
} from '../lib/balances.js';
import { getPool } from '../lib/db.js';
import { Logger, rootLogger } from '../lib/logger.js';
import { startBoss, stopBoss } from '../lib/queue.js';
import { registerWorker, scheduleCleanup, scheduleDailyScrape } from '../worker.js';
import { jobsRouter } from './jobs.js';
import { logsRouter } from './logs.js';
import { runsRouter } from './runs.js';
import { parseSmsRequest } from './schema.js';

const app = new Hono();

const httpLog = new Logger({ source: 'http' });
app.use('*', async (c, next) => {
  const start = Date.now();
  await next();
  const ms = Date.now() - start;
  const path = c.req.path;
  if (path.startsWith('/api/logs') && c.req.method === 'GET') return;
  await httpLog.info(`${c.req.method} ${path} → ${c.res.status}`, { ms });
});
void rootLogger;

app.post('/sms', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    const text = await c.req.text().catch(() => '<unreadable>');
    console.log('[sms] non-JSON body received:', text);
    return c.json({ error: 'invalid JSON' }, 400);
  }

  console.log('[sms] raw payload:', JSON.stringify(raw));

  const parsed = parseSmsRequest(raw);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }

  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO sms_messages (sender, body, raw_payload)
     VALUES ($1, $2, $3)
     RETURNING id`,
    [parsed.value.sender, parsed.value.body, JSON.stringify(raw)],
  );

  const id = result.rows[0]?.id;
  console.log(`[sms] inserted id=${id} sender=${parsed.value.sender}`);
  return c.json({ id }, 200);
});

app.get('/health', (c) => c.json({ ok: true }));

app.get('/api/balances', async (c) => {
  const result = await queryLatestBalances();
  return c.json(result);
});

app.get('/api/providers/:source/history', async (c) => {
  const source = decodeURIComponent(c.req.param('source'));
  const result = await queryProviderHistory(source);
  return c.json(result);
});

app.get('/api/providers/:source/transfers', async (c) => {
  const source = decodeURIComponent(c.req.param('source'));
  const result = await queryProviderTransfers(source);
  return c.json(result);
});

app.get('/api/history/monthly', async (c) => {
  const result = await queryMonthlyHistory();
  return c.json(result);
});

app.route('/api/runs', runsRouter);
app.route('/api/jobs', jobsRouter);
app.route('/api/logs', logsRouter);

app.post('/blink-balance', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    const text = await c.req.text().catch(() => '<unreadable>');
    console.log(`[blink] invalid JSON body (${text.length} bytes); first 200: ${text.slice(0, 200)}`);
    return c.json({ error: 'invalid JSON' }, 400);
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    console.log(`[blink] body parsed but not an object: ${typeof raw} ${JSON.stringify(raw).slice(0, 100)}`);
    return c.json({ error: 'body must be a JSON object (the screen dictionary)' }, 400);
  }
  const dict = raw as Record<string, unknown>;

  let bestText = '';
  let bestHeight = 0;
  for (const entry of Object.values(dict)) {
    if (entry === null || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const text = typeof e.text === 'string' ? e.text.replace(/[‎‏\s]/g, '') : '';
    if (!text.startsWith('$')) continue;
    const startY = typeof e.startY === 'number' ? e.startY : 0;
    const endY = typeof e.endY === 'number' ? e.endY : 0;
    const height = endY - startY;
    if (height > bestHeight) {
      bestHeight = height;
      bestText = text;
    }
  }

  if (bestText === '') {
    console.log('[blink] no $-prefixed entry found in dict; not stored');
    return c.json({ error: 'no balance-like entry found in screen dict' }, 422);
  }

  const numeric = bestText.replace(/[$,]/g, '');
  const pool = getPool();
  const result = await pool.query<{ id: string }>(
    `INSERT INTO sms_messages (sender, body, raw_payload)
     VALUES ($1, $2, $3)
     RETURNING id`,
    ['Blink-Balance', numeric, JSON.stringify({ extracted: bestText, height: bestHeight })],
  );
  console.log(`[blink] inserted id=${result.rows[0]?.id} balance=${numeric} (height=${bestHeight}px)`);
  return c.json({ id: result.rows[0]?.id, balance: numeric }, 200);
});

app.post('/debug', async (c) => {
  const text = await c.req.text();
  const stamp = new Date().toISOString();
  const entry = `\n=== ${stamp} ===\n${text}\n`;
  console.log(`[debug] received ${text.length} bytes`);
  const fs = await import('node:fs/promises');
  await fs.appendFile('/tmp/finances-debug.log', entry);
  return c.json({ ok: true, bytes: text.length });
});

app.use(
  '/*',
  serveStatic({
    root: '../frontend/dist',
    rewriteRequestPath: (p) => (p === '/' ? '/index.html' : p),
  }),
);

const boss = await startBoss();
await registerWorker(boss);
await scheduleCleanup(boss);
await scheduleDailyScrape(boss);

const port = Number(process.env.PORT ?? 8080);
const server = serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`webhook listening on http://0.0.0.0:${info.port}`);
});

const shutdown = async (signal: string) => {
  console.log(`Received ${signal}, shutting down gracefully...`);
  server.close();
  await stopBoss();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
