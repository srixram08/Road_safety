import type {
  NotificationCategory,
  NotificationChannel,
  NotificationDeliveryState,
  NotificationItem,
  NotificationProviderStatus,
  UserRole,
} from '../src/types/ecosystem.ts';
import { isSafeExternalUrl } from './envCheck.ts';
import { log } from './logger.ts';
import type { DurableStore } from './store.ts';

export interface ChannelDispatchInput {
  severity: NotificationItem['severity'];
  title: string;
  message: string;
  category: NotificationCategory;
  channel: NotificationChannel;
  incidentId?: string;
  targetId?: string;
  recipientRole?: UserRole;
  dedupKey?: string;
}

export interface NotificationChannelProvider {
  readonly channel: NotificationChannel;
  readonly providerName: string;
  isConfigured(): boolean;
  send(item: NotificationItem): Promise<{ state: NotificationDeliveryState; error?: string; receiptId?: string }>;
}

class InAppWebSocketProvider implements NotificationChannelProvider {
  readonly channel: NotificationChannel = 'in_app';
  readonly providerName = 'WebSocket Live Hub';
  private readonly broadcastFn: (type: string, payload: unknown) => void;

  constructor(broadcastFn: (type: string, payload: unknown) => void) {
    this.broadcastFn = broadcastFn;
  }

  isConfigured(): boolean {
    return true;
  }

  async send(item: NotificationItem): Promise<{ state: NotificationDeliveryState; receiptId: string }> {
    this.broadcastFn('notification:push', item);
    return { state: 'Delivered', receiptId: `ws-${item.id}` };
  }
}

class WebhookEnvProvider implements NotificationChannelProvider {
  readonly channel: NotificationChannel;
  readonly providerName: string;
  private readonly urlEnvKeys: string[];
  private readonly authEnvKey?: string;

  constructor(
    channel: NotificationChannel,
    providerName: string,
    urlEnvKeys: string[],
    authEnvKey?: string,
  ) {
    this.channel = channel;
    this.providerName = providerName;
    this.urlEnvKeys = urlEnvKeys;
    this.authEnvKey = authEnvKey;
  }

  private resolveUrl(): string | null {
    for (const k of this.urlEnvKeys) {
      const val = process.env[k]?.trim();
      if (val && isSafeExternalUrl(val)) return val;
    }
    return null;
  }

  isConfigured(): boolean {
    return Boolean(this.resolveUrl());
  }

  async send(item: NotificationItem): Promise<{ state: NotificationDeliveryState; error?: string; receiptId?: string }> {
    const endpoint = this.resolveUrl();
    if (!endpoint) {
      return {
        state: 'Provider Unavailable',
        error: `No valid HTTPS provider URL configured (${this.urlEnvKeys.join(' / ')}).`,
      };
    }

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      const authVal = this.authEnvKey ? process.env[this.authEnvKey]?.trim() : '';
      if (authVal) headers.Authorization = `Bearer ${authVal}`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          id: item.id,
          channel: item.channel,
          category: item.category,
          severity: item.severity,
          title: item.title,
          message: item.message,
          incidentId: item.incidentId,
          recipientRole: item.recipientRole,
          timestamp: item.timestamp,
        }),
        signal: controller.signal,
      });
      clearTimeout(timer);

      if (!res.ok) {
        return { state: 'Failed', error: `Provider HTTP ${res.status}` };
      }
      const receiptHeader = res.headers.get('x-message-id') || res.headers.get('x-request-id') || undefined;
      return { state: 'Delivered', receiptId: receiptHeader || `http-${res.status}-${Date.now().toString(36)}` };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Outbound provider error';
      log('warn', 'notification.provider_error', { channel: this.channel, error: msg });
      return { state: 'Retrying', error: msg };
    }
  }
}

export class NotificationService {
  private readonly store: DurableStore;
  private readonly providers: Map<NotificationChannel, NotificationChannelProvider>;
  private readonly dedupCache = new Map<string, number>();
  private readonly dedupWindowMs = 60_000;

  constructor(store: DurableStore, broadcastFn: (type: string, payload: unknown) => void) {
    this.store = store;
    this.providers = new Map<NotificationChannel, NotificationChannelProvider>([
      ['in_app', new InAppWebSocketProvider(broadcastFn)],
      ['email', new WebhookEnvProvider('email', 'Email Webhook / Relay', ['EMAIL_WEBHOOK_URL'], 'EMAIL_PROVIDER_KEY')],
      ['sms', new WebhookEnvProvider('sms', 'SMS Gateway Webhook', ['SMS_PROVIDER_URL'], 'SMS_PROVIDER_KEY')],
      ['push', new WebhookEnvProvider('push', 'Web Push Webhook', ['PUSH_WEBHOOK_URL'], 'PUSH_PROVIDER_KEY')],
    ]);
  }

  getProviderStatuses(): NotificationProviderStatus[] {
    return Array.from(this.providers.values()).map((p) => ({
      channel: p.channel,
      configured: p.isConfigured(),
      providerName: p.providerName,
      statusLabel: p.isConfigured() ? 'LIVE' : 'UNAVAILABLE',
    }));
  }

  dispatch(input: ChannelDispatchInput): NotificationItem | null {
    const now = Date.now();
    if (input.dedupKey) {
      const prev = this.dedupCache.get(input.dedupKey);
      if (prev && now - prev < this.dedupWindowMs) {
        return null;
      }
      this.dedupCache.set(input.dedupKey, now);
    }

    const provider = this.providers.get(input.channel) ?? this.providers.get('in_app')!;
    const item: NotificationItem = {
      id: `ntf-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date(now).toISOString(),
      severity: input.severity,
      title: input.title.slice(0, 140),
      message: input.message.slice(0, 400),
      incidentId: input.incidentId,
      read: false,
      channel: input.channel,
      category: input.category,
      // Never mark external notifications as Delivered until provider confirms HTTP 2xx
      deliveryState:
        input.channel === 'in_app'
          ? 'Delivered'
          : provider.isConfigured()
            ? 'Queued'
            : 'Provider Unavailable',
      retryCount: 0,
      dedupKey: input.dedupKey,
      recipientRole: input.recipientRole,
      targetId: input.targetId,
    };

    this.store.db.snapshot.notifications = [item, ...this.store.db.snapshot.notifications].slice(0, 80);
    this.store.schedulePersist();

    if (input.channel === 'in_app') {
      void provider.send(item);
    } else if (provider.isConfigured()) {
      void provider.send(item).then((res) => {
        item.deliveryState = res.state;
        this.store.schedulePersist();
      });
    }

    return item;
  }

  dispatchMultiChannel(
    input: Omit<ChannelDispatchInput, 'channel'>,
    channels: NotificationChannel[] = ['in_app'],
  ): NotificationItem[] {
    const results: NotificationItem[] = [];
    for (const channel of channels) {
      const res = this.dispatch({
        ...input,
        channel,
        dedupKey: input.dedupKey ? `${input.dedupKey}:${channel}` : undefined,
      });
      if (res) results.push(res);
    }
    return results;
  }

  async retryPending(): Promise<{ retried: number; delivered: number; failed: number; unavailable: number }> {
    let retried = 0;
    let delivered = 0;
    let failed = 0;
    let unavailable = 0;
    for (const item of this.store.db.snapshot.notifications) {
      if (item.deliveryState === 'Retrying' || item.deliveryState === 'Failed' || item.deliveryState === 'Queued') {
        retried += 1;
        item.retryCount = (item.retryCount ?? 0) + 1;
        const provider = this.providers.get(item.channel ?? 'in_app');
        if (!provider || !provider.isConfigured()) {
          item.deliveryState = 'Provider Unavailable';
          unavailable += 1;
          continue;
        }
        const outcome = await provider.send(item);
        item.deliveryState = outcome.state;
        if (outcome.state === 'Delivered') delivered += 1;
        else if (outcome.state === 'Provider Unavailable') unavailable += 1;
        else failed += 1;
      }
    }
    if (retried > 0) this.store.schedulePersist();
    return { retried, delivered, failed, unavailable };
  }
}
