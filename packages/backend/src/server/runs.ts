import { Hono } from 'hono';
import { allScrapers } from '../lib/runScrapers.js';
import { createRun, getInFlightProviders, getRun, listRuns } from '../lib/runs.js';
import type { TriggeredBy } from '@finances/shared';

const KNOWN_PROVIDERS = new Set(allScrapers.map((s) => s.name));
const TRIGGERED_BY_VALUES: TriggeredBy[] = ['manual', 'retry', 'single', 'cron'];

export const runsRouter = new Hono();

runsRouter.post('/', async (c) => {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    body = {};
  }
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;

  let providers: string[];
  if (raw.providers === undefined) {
    providers = allScrapers.map((s) => s.name);
  } else if (
    Array.isArray(raw.providers) &&
    raw.providers.every((p): p is string => typeof p === 'string')
  ) {
    providers = raw.providers;
  } else {
    return c.json({ error: 'providers must be a string array or omitted' }, 400);
  }
  for (const p of providers) {
    if (!KNOWN_PROVIDERS.has(p)) {
      return c.json({ error: `unknown provider: ${p}` }, 400);
    }
  }
  if (providers.length === 0) {
    return c.json({ error: 'providers must not be empty' }, 400);
  }

  const triggeredByRaw = raw.triggeredBy ?? 'manual';
  if (!TRIGGERED_BY_VALUES.includes(triggeredByRaw as TriggeredBy)) {
    return c.json({ error: `triggeredBy must be one of: ${TRIGGERED_BY_VALUES.join(', ')}` }, 400);
  }
  const triggeredBy = triggeredByRaw as TriggeredBy;

  const inFlight = await getInFlightProviders(providers);
  if (inFlight.length > 0) {
    const names = inFlight.map((p) => p.provider).sort();
    const runId = inFlight[0]!.runId;
    return c.json(
      {
        error: `already in progress: ${names.join(', ')}`,
        conflictingProviders: names,
        runId,
      },
      409,
    );
  }

  const runId = await createRun({ providers, triggeredBy });
  return c.json({ runId }, 201);
});

runsRouter.get('/', async (c) => {
  const limitRaw = c.req.query('limit');
  const limit = limitRaw ? Math.max(1, Math.min(200, parseInt(limitRaw, 10) || 50)) : 50;
  const runs = await listRuns(limit);
  return c.json({ runs });
});

runsRouter.get('/:id', async (c) => {
  const id = parseInt(c.req.param('id'), 10);
  if (isNaN(id)) return c.json({ error: 'invalid id' }, 400);
  const run = await getRun(id);
  if (!run) return c.json({ error: 'run not found' }, 404);
  return c.json({ run });
});
