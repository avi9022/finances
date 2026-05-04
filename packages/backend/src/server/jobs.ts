import { Hono } from 'hono';
import { getBoss } from '../lib/queue.js';
import { QUEUE_NAME } from '../lib/runs.js';

export const jobsRouter = new Hono();

jobsRouter.post('/retry', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'invalid JSON' }, 400);
  }
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const jobIds = raw.jobIds;
  if (
    !Array.isArray(jobIds) ||
    jobIds.length === 0 ||
    !jobIds.every((id): id is string => typeof id === 'string')
  ) {
    return c.json({ error: 'jobIds must be a non-empty string array' }, 400);
  }

  const boss = getBoss();
  await boss.retry(QUEUE_NAME, jobIds);
  return c.json({ ok: true, retried: jobIds.length });
});
