import fs from 'fs';
import path from 'path';
import { createSeedSnapshot } from '../src/lib/seedData.ts';
import type {
  DigitalTwinScenarioResult,
  EcosystemSnapshot,
  SensorTelemetry,
  ServerUserRoleRecord,
} from '../src/types/ecosystem.ts';

export interface PersistedDatabase {
  version: number;
  snapshot: EcosystemSnapshot;
  telemetryHistory: Record<string, SensorTelemetry[]>;
  simulationResults: DigitalTwinScenarioResult[];
  userRoles: Record<string, ServerUserRoleRecord>;
  processedEventIds: string[];
  savedAt: string;
}

const DEFAULT_DATA_DIR = path.resolve(process.cwd(), 'data');
const DEFAULT_STORE_PATH = path.resolve(DEFAULT_DATA_DIR, 'rapidresqx-store.json');

function buildInitialTelemetry(snapshot: EcosystemSnapshot): Record<string, SensorTelemetry[]> {
  const map: Record<string, SensorTelemetry[]> = {};
  for (const device of snapshot.devices) {
    const samples: SensorTelemetry[] = [];
    for (let i = 10; i >= 0; i--) {
      samples.push({
        deviceId: device.id,
        timestamp: new Date(Date.now() - i * 4000).toISOString(),
        accelX: Number((Math.sin(i) * 0.14).toFixed(2)),
        accelY: Number((Math.cos(i) * 0.11).toFixed(2)),
        accelZ: Number((1 + Math.sin(i * 0.7) * 0.05).toFixed(2)),
        peakG: Number((0.18 + Math.abs(Math.sin(i)) * 0.25).toFixed(2)),
        gyroX: Number((Math.sin(i) * 4).toFixed(1)),
        gyroY: Number((Math.cos(i) * 3.5).toFixed(1)),
        gyroZ: Number((Math.sin(i * 0.5) * 6).toFixed(1)),
        peakGyroDps: Number((6 + Math.abs(Math.cos(i)) * 9).toFixed(1)),
        speedKmh: device.status === 'Offline' ? 0 : 42 + (i % 4) * 3,
        lat: device.lat,
        lng: device.lng,
        filteredMagnitudeG: Number((0.16 + Math.abs(Math.sin(i)) * 0.18).toFixed(2)),
        anomalyScore: Number((0.08 + Math.abs(Math.sin(i)) * 0.1).toFixed(2)),
        eventType: 'Nominal',
      });
    }
    map[device.id] = samples;
  }
  return map;
}

export function createDefaultDb(): PersistedDatabase {
  const snapshot = createSeedSnapshot();
  return {
    version: 2,
    snapshot,
    telemetryHistory: buildInitialTelemetry(snapshot),
    simulationResults: [],
    userRoles: {
      'bootstrap-admin': {
        uid: 'bootstrap-admin',
        email: '71382502170.sriram@sritcbe.ac.in',
        displayName: 'Ecosystem Super Administrator',
        role: 'Super Administrator',
        updatedAt: new Date().toISOString(),
        updatedBy: 'System Bootstrap',
      },
    },
    processedEventIds: [],
    savedAt: new Date().toISOString(),
  };
}

export class DurableStore {
  private readonly filePath: string;
  private readonly baseDir: string;
  private data: PersistedDatabase;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(customFilePath?: string) {
    this.filePath = path.resolve(customFilePath || DEFAULT_STORE_PATH);
    this.baseDir = path.dirname(this.filePath);
    if (!this.filePath.startsWith(this.baseDir + path.sep)) {
      throw new Error('Invalid store file path.');
    }
    this.data = this.loadFromDisk();
  }

  private loadFromDisk(): PersistedDatabase {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedDatabase>;
        if (parsed && parsed.snapshot && Array.isArray(parsed.snapshot.incidents)) {
          return {
            version: 2,
            snapshot: parsed.snapshot,
            telemetryHistory: parsed.telemetryHistory ?? {},
            simulationResults: Array.isArray(parsed.simulationResults) ? parsed.simulationResults : [],
            userRoles: parsed.userRoles ?? {},
            processedEventIds: Array.isArray(parsed.processedEventIds) ? parsed.processedEventIds.slice(-500) : [],
            savedAt: parsed.savedAt ?? new Date().toISOString(),
          };
        }
      }
    } catch (err) {
      console.error('DurableStore recovery: failed to read store file, re-seeding cleanly.', err);
    }
    const fresh = createDefaultDb();
    this.data = fresh;
    this.persistNow();
    return fresh;
  }

  get db(): PersistedDatabase {
    return this.data;
  }

  reset(): void {
    this.data = createDefaultDb();
    this.persistNow();
  }

  hasProcessedEvent(eventId: string): boolean {
    return this.data.processedEventIds.includes(eventId);
  }

  markEventProcessed(eventId: string): void {
    if (!this.data.processedEventIds.includes(eventId)) {
      this.data.processedEventIds = [...this.data.processedEventIds, eventId].slice(-500);
    }
  }

  schedulePersist(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.persistNow();
    }, 120);
  }

  persistNow(): void {
    try {
      fs.mkdirSync(this.baseDir, { recursive: true });
      this.data.savedAt = new Date().toISOString();
      const tmpPath = `${this.filePath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmpPath, this.filePath);
    } catch (err) {
      console.error('DurableStore write failed:', err);
    }
  }
}
