import { isSafeExternalUrl } from './envCheck.ts';
import { log } from './logger.ts';

export type TrafficProviderMode = 'LIVE_PROVIDER' | 'SIMULATED' | 'UNAVAILABLE';

export interface TrafficEstimate {
  provider: TrafficProviderMode;
  multiplier: number;
  congestionLabel: 'Light' | 'Moderate' | 'Heavy' | 'Gridlock';
  corridorIncidents: string[];
  fetchedAt: string;
  note: string;
}

export class TrafficService {
  private readonly cache = new Map<string, { value: TrafficEstimate; expiresAt: number }>();
  private readonly cacheTtlMs = 60_000;

  isConfigured(): boolean {
    const url = process.env.TRAFFIC_PROVIDER_URL?.trim();
    return Boolean(url && isSafeExternalUrl(url));
  }

  getStatus() {
    const rawUrl = process.env.TRAFFIC_PROVIDER_URL?.trim() || '';
    const configured = Boolean(rawUrl);
    const validUrl = configured && isSafeExternalUrl(rawUrl);
    return {
      configured,
      validUrl,
      provider: validUrl ? 'LIVE_PROVIDER' : 'SIMULATED',
      cacheEntries: this.cache.size,
      note: !configured
        ? 'TRAFFIC_PROVIDER_URL unset — using simulated corridor traffic multiplier.'
        : !validUrl
          ? 'TRAFFIC_PROVIDER_URL rejected by URL safety guard — falling back to simulated multiplier.'
          : 'Configured for live traffic provider polling with 60 s cache and local fallback.',
    };
  }

  async estimateCorridorTraffic(
    from: [number, number],
    to: [number, number],
    fallbackMultiplier: number,
  ): Promise<TrafficEstimate> {
    const cacheKey = `${from[0].toFixed(3)},${from[1].toFixed(3)}->${to[0].toFixed(3)},${to[1].toFixed(3)}`;
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const urlStr = process.env.TRAFFIC_PROVIDER_URL?.trim();
    if (!urlStr || !isSafeExternalUrl(urlStr)) {
      return this.simulated(fallbackMultiplier, urlStr ? 'Traffic provider URL blocked by safety policy.' : 'Simulated traffic multiplier (no live provider configured).');
    }

    try {
      const target = new URL(urlStr);
      target.searchParams.set('fromLat', String(from[0]));
      target.searchParams.set('fromLng', String(from[1]));
      target.searchParams.set('toLat', String(to[0]));
      target.searchParams.set('toLng', String(to[1]));

      const headers: Record<string, string> = { Accept: 'application/json' };
      const apiKey = process.env.TRAFFIC_PROVIDER_KEY?.trim();
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2500);
      const res = await fetch(target.toString(), { headers, signal: controller.signal });
      clearTimeout(timer);

      if (!res.ok) {
        log('warn', 'traffic.provider_error', { status: res.status });
        return this.unavailable(fallbackMultiplier, `Traffic provider returned HTTP ${res.status}.`);
      }

      const data = (await res.json()) as {
        multiplier?: number;
        congestionLevel?: string;
        incidents?: string[];
      };
      const mult = Number.isFinite(Number(data.multiplier))
        ? Math.max(0.7, Math.min(3.0, Number(data.multiplier)))
        : fallbackMultiplier;

      const estimate: TrafficEstimate = {
        provider: 'LIVE_PROVIDER',
        multiplier: Number(mult.toFixed(2)),
        congestionLabel: this.labelFromMultiplier(mult),
        corridorIncidents: Array.isArray(data.incidents) ? data.incidents.slice(0, 5).map(String) : [],
        fetchedAt: new Date().toISOString(),
        note: 'Live traffic multiplier from configured provider.',
      };
      this.cache.set(cacheKey, { value: estimate, expiresAt: Date.now() + this.cacheTtlMs });
      return estimate;
    } catch (err) {
      log('warn', 'traffic.provider_unreachable', { error: err instanceof Error ? err.message : 'Network error' });
      return this.unavailable(fallbackMultiplier, 'Live traffic provider unreachable — using fallback estimate.');
    }
  }

  private labelFromMultiplier(mult: number): TrafficEstimate['congestionLabel'] {
    if (mult >= 1.85) return 'Gridlock';
    if (mult >= 1.45) return 'Heavy';
    if (mult >= 1.15) return 'Moderate';
    return 'Light';
  }

  private simulated(multiplier: number, note: string): TrafficEstimate {
    return {
      provider: 'SIMULATED',
      multiplier,
      congestionLabel: this.labelFromMultiplier(multiplier),
      corridorIncidents: [],
      fetchedAt: new Date().toISOString(),
      note,
    };
  }

  private unavailable(multiplier: number, note: string): TrafficEstimate {
    return {
      provider: 'UNAVAILABLE',
      multiplier,
      congestionLabel: this.labelFromMultiplier(multiplier),
      corridorIncidents: [],
      fetchedAt: new Date().toISOString(),
      note,
    };
  }
}
