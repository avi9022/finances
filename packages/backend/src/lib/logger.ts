import { getPool } from './db.js';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogContext = {
  runId?: number;
  jobId?: string;
  source?: string;
};

export class Logger {
  constructor(private readonly ctx: LogContext = {}) {}

  child(extra: LogContext): Logger {
    return new Logger({ ...this.ctx, ...extra });
  }

  debug(message: string, data?: object): Promise<void> {
    return this.write('debug', message, data);
  }
  info(message: string, data?: object): Promise<void> {
    return this.write('info', message, data);
  }
  warn(message: string, data?: object): Promise<void> {
    return this.write('warn', message, data);
  }
  error(message: string, data?: object): Promise<void> {
    return this.write('error', message, data);
  }

  private async write(level: LogLevel, message: string, data?: object): Promise<void> {
    const ctxStr = [
      this.ctx.source && `src=${this.ctx.source}`,
      this.ctx.runId && `run=${this.ctx.runId}`,
      this.ctx.jobId && `job=${this.ctx.jobId.slice(0, 8)}`,
    ]
      .filter(Boolean)
      .join(' ');
    const dataStr = data ? ' ' + JSON.stringify(serializeData(data)) : '';
    console.log(`[${level}] ${ctxStr ? ctxStr + ' ' : ''}${message}${dataStr}`);

    try {
      const pool = getPool();
      await pool.query(
        `INSERT INTO logs (level, message, run_id, job_id, source, data)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          level,
          message,
          this.ctx.runId ?? null,
          this.ctx.jobId ?? null,
          this.ctx.source ?? null,
          data ? JSON.stringify(serializeData(data)) : null,
        ],
      );
    } catch (e) {
      console.error('logger DB insert failed:', e);
    }
  }
}

function serializeData(data: object): object {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (v instanceof Error) {
      out[k] = { name: v.name, message: v.message, stack: v.stack };
    } else {
      out[k] = v;
    }
  }
  return out;
}

export const rootLogger = new Logger();
