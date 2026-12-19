import { log } from './logger.ts';

export type JobState = 'pending' | 'completed' | 'dead_letter';

export interface BackgroundJob {
  id: string;
  name: string;
  attempts: number;
  maxAttempts: number;
  nextRunAtMs: number;
  state: JobState;
  lastError?: string;
  createdAt: string;
  completedAt?: string;
}

export class BoundedJobQueue {
  private readonly jobs = new Map<string, BackgroundJob>();
  private readonly handlers = new Map<string, () => Promise<void>>();
  private readonly maxJobs = 200;

  enqueue(name: string, handler: () => Promise<void>, maxAttempts = 3): BackgroundJob {
    const id = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const job: BackgroundJob = {
      id,
      name,
      attempts: 0,
      maxAttempts: Math.max(1, Math.min(5, maxAttempts)),
      nextRunAtMs: Date.now(),
      state: 'pending',
      createdAt: new Date().toISOString(),
    };
    this.jobs.set(id, job);
    this.handlers.set(id, handler);
    this.trimIfNeeded();
    return job;
  }

  async processDue(): Promise<{ processed: number; completed: number; retried: number; deadLettered: number }> {
    const now = Date.now();
    let processed = 0;
    let completed = 0;
    let retried = 0;
    let deadLettered = 0;

    for (const job of this.jobs.values()) {
      if (job.state !== 'pending' || job.nextRunAtMs > now) continue;
      const handler = this.handlers.get(job.id);
      if (!handler) continue;

      processed += 1;
      job.attempts += 1;
      try {
        await handler();
        job.state = 'completed';
        job.completedAt = new Date().toISOString();
        this.handlers.delete(job.id);
        completed += 1;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Job failed';
        job.lastError = msg;
        if (job.attempts >= job.maxAttempts) {
          job.state = 'dead_letter';
          this.handlers.delete(job.id);
          deadLettered += 1;
          log('warn', 'job.dead_letter', { jobId: job.id, name: job.name, attempts: job.attempts, error: msg });
        } else {
          const backoffMs = Math.min(30_000, 500 * 2 ** (job.attempts - 1)) + Math.floor(Math.random() * 200);
          job.nextRunAtMs = Date.now() + backoffMs;
          retried += 1;
        }
      }
    }

    return { processed, completed, retried, deadLettered };
  }

  getStats() {
    let pending = 0;
    let completed = 0;
    let deadLetter = 0;
    for (const j of this.jobs.values()) {
      if (j.state === 'pending') pending += 1;
      else if (j.state === 'completed') completed += 1;
      else deadLetter += 1;
    }
    return { pending, completed, deadLetter, totalTracked: this.jobs.size };
  }

  private trimIfNeeded(): void {
    if (this.jobs.size <= this.maxJobs) return;
    for (const [id, job] of this.jobs.entries()) {
      if (job.state !== 'pending') {
        this.jobs.delete(id);
        this.handlers.delete(id);
      }
      if (this.jobs.size <= this.maxJobs) break;
    }
  }
}
