import 'dotenv/config';
import { serve } from '@hono/node-server';
import { Hono } from 'hono';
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

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port, hostname: '0.0.0.0' }, (info) => {
  console.log(`webhook listening on http://0.0.0.0:${info.port}`);
});
