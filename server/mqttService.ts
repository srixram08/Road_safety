import mqtt from 'mqtt';
import type { MqttClient } from 'mqtt';
import type { MqttStatus } from '../src/types/ecosystem.ts';

const TELEMETRY_TOPIC = 'rapidresqx/devices/+/telemetry';
const EVENTS_TOPIC = 'rapidresqx/devices/+/events';
const STATUS_TOPIC = 'rapidresqx/devices/+/status';

export interface MqttHandlers {
  onTelemetry: (deviceId: string, payload: Record<string, unknown>) => void;
  onEvent: (deviceId: string, payload: Record<string, unknown>) => void;
  onStatus: (deviceId: string, payload: Record<string, unknown>) => void;
}

export class MqttBridgeService {
  private client: MqttClient | null = null;
  private seenKeys = new Set<string>();
  private status: MqttStatus;

  constructor() {
    const brokerUrl = process.env.MQTT_BROKER_URL?.trim() || '';
    this.status = {
      configured: Boolean(brokerUrl),
      connected: false,
      brokerLabel: brokerUrl || 'Not configured (set MQTT_BROKER_URL)',
      subscribedTopics: [TELEMETRY_TOPIC, EVENTS_TOPIC, STATUS_TOPIC],
      lastMessageAt: null,
      messagesReceived: 0,
      duplicatesDropped: 0,
      error: brokerUrl ? null : 'MQTT_BROKER_URL is unset — HTTPS ingestion remains active.',
    };
  }

  getStatus(): MqttStatus {
    return { ...this.status };
  }

  start(handlers: MqttHandlers): void {
    const brokerUrl = process.env.MQTT_BROKER_URL?.trim();
    if (!brokerUrl) {
      this.status.configured = false;
      this.status.connected = false;
      return;
    }

    try {
      this.client = mqtt.connect(brokerUrl, {
        clientId: process.env.MQTT_CLIENT_ID?.trim() || `rapidresqx-${Math.random().toString(16).slice(2, 8)}`,
        username: process.env.MQTT_USERNAME?.trim() || undefined,
        password: process.env.MQTT_PASSWORD || undefined,
        reconnectPeriod: 5000,
        connectTimeout: 8000,
      });

      this.client.on('connect', () => {
        this.status.connected = true;
        this.status.error = null;
        this.client?.subscribe([TELEMETRY_TOPIC, EVENTS_TOPIC, STATUS_TOPIC], { qos: 1 }, (err) => {
          if (err) {
            this.status.error = `Subscription error: ${err.message}`;
          }
        });
      });

      this.client.on('close', () => {
        this.status.connected = false;
      });

      this.client.on('error', (err) => {
        this.status.connected = false;
        this.status.error = err.message;
      });

      this.client.on('message', (topic, buffer) => {
        const parts = topic.split('/');
        if (parts.length !== 4 || parts[0] !== 'rapidresqx' || parts[1] !== 'devices') return;
        const deviceId = parts[2].replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        const channel = parts[3];
        if (!deviceId) return;

        let payload: Record<string, unknown>;
        try {
          payload = JSON.parse(buffer.toString('utf8')) as Record<string, unknown>;
        } catch {
          return;
        }

        const msgKey = `${deviceId}:${channel}:${String(payload.eventId || payload.timestamp || '')}`;
        if (payload.eventId || payload.timestamp) {
          if (this.seenKeys.has(msgKey)) {
            this.status.duplicatesDropped += 1;
            return;
          }
          this.seenKeys.add(msgKey);
          if (this.seenKeys.size > 1000) {
            const first = this.seenKeys.values().next().value;
            if (first) this.seenKeys.delete(first);
          }
        }

        this.status.messagesReceived += 1;
        this.status.lastMessageAt = new Date().toISOString();

        if (channel === 'telemetry') handlers.onTelemetry(deviceId, payload);
        else if (channel === 'events') handlers.onEvent(deviceId, payload);
        else if (channel === 'status') handlers.onStatus(deviceId, payload);
      });
    } catch (err) {
      this.status.connected = false;
      this.status.error = err instanceof Error ? err.message : 'Failed to initialize MQTT client.';
    }
  }

  stop(): void {
    this.client?.end(true);
    this.client = null;
    this.status.connected = false;
  }
}
