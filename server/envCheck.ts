export interface EnvCheckSummary {
  nodeEnv: string;
  integrations: {
    mqttBroker: boolean;
    deviceIngestKey: boolean;
    trafficProvider: boolean;
    emailProvider: boolean;
    smsProvider: boolean;
    pushProvider: boolean;
    redisUrl: boolean;
    objectStorageUrl: boolean;
  };
  warnings: string[];
}

export function evaluateEnvironment(): EnvCheckSummary {
  const integrations = {
    mqttBroker: Boolean(process.env.MQTT_BROKER_URL?.trim()),
    deviceIngestKey: Boolean(process.env.DEVICE_INGEST_KEY?.trim()),
    trafficProvider: Boolean(process.env.TRAFFIC_PROVIDER_URL?.trim()),
    emailProvider: Boolean(process.env.EMAIL_WEBHOOK_URL?.trim() || process.env.SMTP_HOST?.trim()),
    smsProvider: Boolean(process.env.SMS_PROVIDER_URL?.trim()),
    pushProvider: Boolean(process.env.PUSH_WEBHOOK_URL?.trim() || process.env.PUSH_VAPID_KEY?.trim()),
    redisUrl: Boolean(process.env.REDIS_URL?.trim()),
    objectStorageUrl: Boolean(process.env.OBJECT_STORAGE_URL?.trim()),
  };

  const warnings: string[] = [];
  if (!integrations.mqttBroker) warnings.push('MQTT_BROKER_URL unset: using HTTPS ingestion fallback.');
  if (!integrations.deviceIngestKey) warnings.push('DEVICE_INGEST_KEY unset: telemetry requires Firebase ID token.');
  if (!integrations.trafficProvider) warnings.push('TRAFFIC_PROVIDER_URL unset: traffic ETA uses simulated multiplier.');
  if (!integrations.emailProvider && !integrations.smsProvider && !integrations.pushProvider) {
    warnings.push('No external notification gateways configured: only live WebSocket in-app delivery is active.');
  }
  if (!integrations.redisUrl) warnings.push('REDIS_URL unset: single-node in-memory locks/rate-limits active.');
  if (!integrations.objectStorageUrl) warnings.push('OBJECT_STORAGE_URL unset: validated Citizen SOS photos stored inline (<350 KB).');

  return {
    nodeEnv: process.env.NODE_ENV || 'development',
    integrations,
    warnings,
  };
}

/**
 * Validates external outbound URLs to prevent SSRF attacks against loopback,
 * link-local metadata endpoints, and private RFC1918 networks.
 */
export function isSafeExternalUrl(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;
  if (host === 'localhost' || host.endsWith('.local') || host === '::1' || host === '0.0.0.0') return false;

  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
  }
  if (host.startsWith('fc') || host.startsWith('fd') || host.startsWith('fe80')) return false;
  return true;
}
