import { Hono, type Context } from 'hono';
import { getBoss } from '../lib/queue.js';
import { QUEUE_NAME } from '../lib/runs.js';

export const jobsRouter = new Hono();

async function readJobIds(c: Context): Promise<string[] | { error: string }> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return { error: 'invalid JSON' };
  }
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const jobIds = raw.jobIds;
  if (
    !Array.isArray(jobIds) ||
    jobIds.length === 0 ||
    !jobIds.every((id): id is string => typeof id === 'string')
  ) {
    return { error: 'jobIds must be a non-empty string array' };
  }
  return jobIds;
}

jobsRouter.post('/retry', async (c) => {
  const ids = await readJobIds(c);
  if (!Array.isArray(ids)) return c.json(ids, 400);
  await getBoss().retry(QUEUE_NAME, ids);
  return c.json({ ok: true, retried: ids.length });
});

jobsRouter.post('/cancel', async (c) => {
  const ids = await readJobIds(c);
  if (!Array.isArray(ids)) return c.json(ids, 400);
  await getBoss().cancel(QUEUE_NAME, ids);
  return c.json({ ok: true, cancelled: ids.length });
});
