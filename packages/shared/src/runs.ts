export type RunStatus = 'running' | 'complete';
export type JobState = 'created' | 'active' | 'retry' | 'completed' | 'failed' | 'cancelled';
export type TriggeredBy = 'manual' | 'retry' | 'single' | 'cron';

export type RunSummary = {
  id: number;
  triggeredBy: TriggeredBy;
  createdAt: string;
  finishedAt: string | null;
  status: RunStatus;
  total: number;
  succeeded: number;
  failed: number;
  pending: number;
};

export type JobSummary = {
  id: string;
  provider: string;
  state: JobState;
  retryCount: number;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
  currentStep: string | null;
  stepUpdatedAt: string | null;
};

export type RunDetail = RunSummary & { jobs: JobSummary[] };
