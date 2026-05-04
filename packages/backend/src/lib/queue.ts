import { PgBoss } from 'pg-boss';
import { requireEnv } from '../env.js';

let boss: PgBoss | null = null;

export function getBoss(): PgBoss {
  if (!boss) throw new Error('pg-boss not started; call startBoss() first');
  return boss;
}

export async function startBoss(): Promise<PgBoss> {
  if (boss) return boss;
  const instance = new PgBoss(requireEnv('DATABASE_URL'));
  await instance.start();
  boss = instance;
  return instance;
}

export async function stopBoss(): Promise<void> {
  if (!boss) return;
  await boss.stop({ graceful: true, timeout: 30_000 });
  boss = null;
}
