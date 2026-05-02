import '../env.js';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { Hono } from 'hono';
import { queryLatestBalances } from '../lib/balances.js';
import { getPool } from '../lib/db.js';
import { parseSmsRequest } from './schema.js';

const app = new Hono();

app.post('/sms', async (c) => {
  let raw: unknown;
  try {
    raw = await c.req.json();
  } catch {
    const text = await c.req.text().catch(() => '<unreadable>');
    console.log('[sms] non-JSON body received:', text);
    return c.json({ error: 'invalid JSON' }, 400);
  }

  // Log every payload so we always have visibility into what the forwarder sends.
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

// Blink balance ingest. The phone's MacroDroid macro POSTs the FULL screen-content
// dictionary captured by `Read Screen Contents`. We parse it server-side because the
// balance view has no stable testID — MacroDroid falls back to positional `index:N`
// keys which shift between runs as notifications / overlays come and go.
//
// Heuristic: among entries whose `text` starts with `$` (after stripping the RTL mark
// and whitespace), pick the one with the largest bounds height — the prominent balance
// display renders in much larger type than the small change-amount labels around it.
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

  // Strip $ and , so the body is just the numeric balance.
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

// Temporary debug endpoint: accepts ANY body and dumps it to /tmp/finances-debug.log.
// Used during MacroDroid development to inspect screen-content dictionaries that are
// too big to view in a phone notification. Remove once Blink scraping is wired up.
app.post('/debug', async (c) => {
  const text = await c.req.text();
  const stamp = new Date().toISOString();
  const entry = `\n=== ${stamp} ===\n${text}\n`;
  console.log(`[debug] received ${text.length} bytes`);
  const fs = await import('node:fs/promises');
  await fs.appendFile('/tmp/finances-debug.log', entry);
  return c.json({ ok: true, bytes: text.length });
});

// Serve the built frontend (run `pnpm --filter @finances/frontend build` first).
// This is the LAST middleware so it doesn't shadow explicit /api/* and /sms routes above.
// Path is relative to where the backend runs (cwd = packages/backend/).
app.use(
  '/*',
  serveStatic({
    root: '../frontend/dist',
    rewriteRequestPath: (p) => (p === '/' ? '/index.html' : p),
  }),
);

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`webhook listening on http://0.0.0.0:${info.port}`);
});
