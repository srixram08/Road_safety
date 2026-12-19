export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAtMs: number;
}

export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, number[]>();
  private lastPruneMs = Date.now();
  readonly backend: 'memory' | 'redis-pending';

  constructor() {
    this.backend = process.env.REDIS_URL?.trim() ? 'redis-pending' : 'memory';
  }

  check(key: string, maxRequests: number, windowMs: number): RateLimitResult {
    const now = Date.now();
    if (now - this.lastPruneMs > 60_000) {
      this.prune(now, windowMs);
    }
    const existing = (this.buckets.get(key) ?? []).filter((ts) => now - ts < windowMs);
    if (existing.length >= maxRequests) {
      this.buckets.set(key, existing);
      const oldest = existing[0] ?? now;
      return {
        allowed: false,
        limit: maxRequests,
        remaining: 0,
        resetAtMs: oldest + windowMs,
      };
    }
    existing.push(now);
    this.buckets.set(key, existing);
    return {
      allowed: true,
      limit: maxRequests,
      remaining: Math.max(0, maxRequests - existing.length),
      resetAtMs: (existing[0] ?? now) + windowMs,
    };
  }

  private prune(now: number, maxAgeMs: number): void {
    this.lastPruneMs = now;
    for (const [key, hits] of this.buckets.entries()) {
      const kept = hits.filter((ts) => now - ts < maxAgeMs);
      if (kept.length === 0) this.buckets.delete(key);
      else this.buckets.set(key, kept);
    }
  }

  getStats() {
    return {
      backend: this.backend,
      activeKeys: this.buckets.size,
      note:
        this.backend === 'redis-pending'
          ? 'REDIS_URL detected; attach Redis client adapter for multi-node distributed counters.'
          : 'Single-node sliding-window memory limiter with automatic bucket pruning.',
    };
  }
}
