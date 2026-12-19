import express from 'express';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  assessIncidentPriority,
  computeHazardAwareLocalRoutes,
  ESP32_HARDWARE_GUIDE,
  ESP32_INTEGRATION_CONTRACT,
  evaluateBaselineAccidentModel,
  evaluateRouteHazardsAndClosures,
  evaluateSensorReading,
  haversineKm,
  optimizeDispatchCombinations,
  rankAmbulances,
  rankHospitals,
  runDigitalTwinComparison,
  sampleRoutePosition,
  validateEventTimestamp,
  validateGpsCoordinates,
} from '../src/lib/engines.ts';
import type {
  AmbulanceStatus,
  AuditLogEntry,
  DigitalTwinScenarioResult,
  FirstResponder,
  HazardZone,
  HospitalAcceptanceStatus,
  Incident,
  IncidentPriority,
  IncidentStatus,
  NotificationCategory,
  NotificationItem,
  RoadClosure,
  RouteOption,
  SensorDevice,
  UserRole,
} from '../src/types/ecosystem.ts';
import {
  createAuthMiddleware,
  createTelemetryAuthMiddleware,
  defaultTokenVerifier,
  requireRoles,
  resolveServerRole,
  type TokenVerifier,
  type VerifiedActor,
} from './auth.ts';
import { MqttBridgeService } from './mqttService.ts';
import { NotificationService } from './notificationService.ts';
import { DurableStore } from './store.ts';
import { evaluateEnvironment } from './envCheck.ts';
import { BoundedJobQueue } from './jobQueue.ts';
import { log } from './logger.ts';
import { computeHotspotTrends, MlModelRegistry, predictWithModel } from './mlPipeline.ts';
import { SlidingWindowRateLimiter } from './rateLimiter.ts';
import { TrafficService } from './trafficService.ts';

export interface CreateAppOptions {
  storePath?: string;
  tokenVerifier?: TokenVerifier;
  enableTicker?: boolean;
  enableMqtt?: boolean;
}

const VALID_ROLES: UserRole[] = [
  'Super Administrator',
  'Emergency Coordinator',
  'Ambulance Operator',
  'Hospital Administrator',
  'First Responder',
  'Vehicle User',
];

export function createRapidResQApp(options: CreateAppOptions = {}) {
  const store = new DurableStore(options.storePath);
  const verifier = options.tokenVerifier ?? defaultTokenVerifier;
  const mqttService = new MqttBridgeService();

  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  let simulationActive = false;

  const requireAuth = createAuthMiddleware(store, verifier);
  const requireTelemetryAuth = createTelemetryAuthMiddleware(store, verifier);

  const VALID_ACCIDENT_TYPES = [
    'Vehicle Collision',
    'Two-Wheeler / Pedestrian',
    'Rollover',
    'Multi-Vehicle Pileup',
    'Fire / Smoke',
    'Medical Distress / SOS',
  ] as const;

  const rateLimiter = new SlidingWindowRateLimiter();
  const jobQueue = new BoundedJobQueue();
  const trafficService = new TrafficService();
  const mlRegistry = new MlModelRegistry();

  function verifyImageMagicBytes(dataUrl: string): boolean {
    const match = dataUrl.match(/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return false;
    const mime = match[1];
    let buf: Buffer;
    try {
      buf = Buffer.from(match[2].slice(0, 64), 'base64');
    } catch {
      return false;
    }
    if (buf.length < 12) return false;
    if (mime === 'jpeg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
    if (mime === 'png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    if (mime === 'webp') {
      return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    }
    return false;
  }

  function makeTrackingCode(): string {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = 'RRX-';
    for (let i = 0; i < 6; i++) {
      out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  function broadcast(type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload, ts: new Date().toISOString() });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  }

  const notifications = new NotificationService(store, broadcast);
  const dispatchInFlight = new Set<string>();

  function appendAudit(
    actorName: string,
    actorRole: UserRole,
    actorId: string,
    action: string,
    targetId: string,
    summary: string,
  ) {
    const entry: AuditLogEntry = {
      id: `aud-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      actorName,
      actorRole,
      actorId,
      action,
      targetId,
      summary: summary.slice(0, 400),
    };
    store.db.snapshot.auditLogs = [entry, ...store.db.snapshot.auditLogs].slice(0, 150);
    store.schedulePersist();
    broadcast('audit:append', entry);
  }

  function recordDenied(actor: VerifiedActor, path: string, allowed: UserRole[]) {
    appendAudit(
      actor.displayName,
      actor.role,
      actor.uid,
      'AUTHZ_DENIED',
      path,
      `Denied ${actor.role} access to ${path} (requires: ${allowed.join(', ')}).`,
    );
  }

  function pushNotification(
    severity: NotificationItem['severity'],
    title: string,
    message: string,
    incidentId?: string,
    opts?: {
      category?: NotificationCategory;
      dedupKey?: string;
      recipientRole?: UserRole;
      targetId?: string;
    },
  ) {
    return notifications.dispatch({
      severity,
      title,
      message,
      incidentId,
      channel: 'in_app',
      category: opts?.category ?? 'control_room',
      dedupKey: opts?.dedupKey,
      recipientRole: opts?.recipientRole,
      targetId: opts?.targetId,
    });
  }

  function checkDisconnectedDevices(): SensorDevice[] {
    const now = Date.now();
    const newlyDisconnected: SensorDevice[] = [];
    for (const dev of store.db.snapshot.devices) {
      if (dev.mode !== 'Hardware' && dev.status !== 'Online') continue;
      const timeoutSec = dev.disconnectTimeoutSec ?? 90;
      const ageSec = (now - new Date(dev.lastSeenAt).getTime()) / 1000;
      if (ageSec > timeoutSec && !dev.disconnectedAlertSent) {
        dev.status = 'Offline';
        dev.disconnectedAlertSent = true;
        newlyDisconnected.push(dev);
        broadcast('device:update', dev);
        pushNotification(
          'warning',
          `Device Offline · ${dev.id}`,
          `${dev.vehicleLabel} has not reported a heartbeat for ${Math.round(ageSec)}s (timeout ${timeoutSec}s).`,
          undefined,
          { category: 'device_disconnect', dedupKey: `disc:${dev.id}`, targetId: dev.id },
        );
        appendAudit(
          'Watchdog Service',
          'Super Administrator',
          'system:watchdog',
          'DEVICE_DISCONNECTED',
          dev.id,
          `${dev.id} marked Offline after ${Math.round(ageSec)}s silence.`,
        );
      }
    }
    if (newlyDisconnected.length > 0) store.schedulePersist();
    return newlyDisconnected;
  }

  function nextIncidentId(): string {
    const existing = store.db.snapshot.incidents
      .map((inc) => parseInt(inc.id.replace(/\D/g, ''), 10))
      .filter((n) => !Number.isNaN(n));
    const max = existing.length ? Math.max(...existing) : 2403;
    return `INC-${max + 1}`;
  }

  async function computeRouteWithFallback(
    from: [number, number],
    to: [number, number],
    corridorName: string,
    avoidHazards = true,
  ): Promise<{
    fastest: RouteOption;
    alternative: RouteOption;
    alternatives: RouteOption[];
    trafficProvider: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE';
  }> {
    const trafficEstimate = await trafficService.estimateCorridorTraffic(
      from,
      to,
      store.db.snapshot.settings.trafficMultiplier,
    );
    const hazards = avoidHazards ? store.db.snapshot.hazards : [];
    const closures = avoidHazards ? (store.db.snapshot.roadClosures ?? []) : [];
    const local = computeHazardAwareLocalRoutes(
      from,
      to,
      trafficEstimate.multiplier,
      corridorName,
      hazards,
      closures,
    );
    const liveTrafficConfigured = trafficEstimate.provider === 'LIVE_PROVIDER';
    const trafficProvider: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE' = trafficEstimate.provider;

    if (!store.db.snapshot.settings.osrmEnabled) {
      return { ...local, trafficProvider };
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const url = `https://router.project-osrm.org/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&alternatives=true`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return { ...local, trafficProvider };
      const data = (await res.json()) as {
        routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
      };
      const routes = data.routes ?? [];
      if (!routes.length) return { ...local, trafficProvider };

      const toLatLng = (coords: [number, number][]): [number, number][] =>
        coords.map(([lng, lat]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))]);

      const osrmOptions: RouteOption[] = routes.slice(0, 3).map((r, idx) => {
        const coords = toLatLng(r.geometry.coordinates);
        const hEval = evaluateRouteHazardsAndClosures(coords, hazards, closures);
        const baseEta = (r.duration / 60) * Math.max(0.85, store.db.snapshot.settings.trafficMultiplier * 0.92);
        return {
          id: `rt-osrm-${idx}-${Date.now().toString(36)}`,
          label: idx === 0 ? 'Fastest Route' : idx === 1 ? 'Alternative Route' : 'Hazard-Avoidance Bypass',
          distanceKm: Number((r.distance / 1000).toFixed(2)),
          etaMinutes: Math.max(2, Math.round(baseEta + hEval.closurePenaltyMin)),
          trafficStatus: liveTrafficConfigured ? 'OSRM Live Geometry' : 'OSRM Live Geometry',
          coordinates: coords,
          source: 'OSRM',
          corridorName: idx === 0 ? corridorName : `${corridorName} (Alt ${idx})`,
          hazardsCrossed: hEval.hazardsCrossed,
          avoidsClosures: hEval.avoidsClosures,
          closurePenaltyMin: hEval.closurePenaltyMin,
          trafficProvider,
        };
      });

      const merged = osrmOptions.length >= 2 ? osrmOptions : [osrmOptions[0], local.alternative, local.alternatives[2]].filter(Boolean);
      merged.sort((a, b) => {
        if ((a.avoidsClosures ? 0 : 1) !== (b.avoidsClosures ? 0 : 1)) {
          return a.avoidsClosures ? -1 : 1;
        }
        return a.etaMinutes - b.etaMinutes;
      });
      merged.forEach((r, i) => {
        r.routeRank = i + 1;
      });

      return {
        fastest: merged[0],
        alternative: merged[1] ?? local.alternative,
        alternatives: merged,
        trafficProvider,
      };
    } catch {
      return { ...local, trafficProvider };
    }
  }

  function processTelemetrySample(deviceId: string, body: Record<string, unknown>, validatedTs?: string) {
    const snap = store.db.snapshot;
    const device = snap.devices.find((d) => d.id === deviceId);
    const thresholds = {
      impactThresholdG: device?.impactThresholdG ?? snap.settings.impactThresholdG,
      gyroThresholdDps: device?.gyroThresholdDps ?? snap.settings.gyroThresholdDps,
    };
    const history = store.db.telemetryHistory[deviceId] ?? [];
    const prevMag = history.length ? history[history.length - 1].filteredMagnitudeG : 0.15;

    const evaluated = evaluateSensorReading(
      {
        deviceId,
        accelX: Number(body.accelX || 0),
        accelY: Number(body.accelY || 0),
        accelZ: Number(body.accelZ ?? 1.0),
        gyroX: Number(body.gyroX || 0),
        gyroY: Number(body.gyroY || 0),
        gyroZ: Number(body.gyroZ || 0),
        speedKmh: Number(body.speedKmh || 0),
        lat: Number(body.lat ?? device?.lat ?? 11.0168),
        lng: Number(body.lng ?? device?.lng ?? 76.9685),
        prevMagnitudeG: prevMag,
        manualSos: Boolean(body.manualSos),
        calibration: device?.calibration,
        timestamp: validatedTs,
      },
      thresholds,
    );

    store.db.telemetryHistory[deviceId] = [...history, evaluated.telemetry].slice(-40);
    if (device) {
      const wasDisconnected = device.disconnectedAlertSent;
      device.lastSeenAt = evaluated.telemetry.timestamp;
      device.lat = evaluated.telemetry.lat;
      device.lng = evaluated.telemetry.lng;
      device.status = evaluated.triggerCandidate ? 'Alert' : 'Online';
      device.disconnectedAlertSent = false;
      if (wasDisconnected) {
        pushNotification(
          'success',
          `Device Reconnected · ${device.id}`,
          `${device.vehicleLabel} resumed live telemetry.`,
          undefined,
          { category: 'device_disconnect', dedupKey: `recon:${device.id}`, targetId: device.id },
        );
      }
      broadcast('device:update', device);
    }
    store.schedulePersist();
    broadcast('device:telemetry', evaluated.telemetry);
    return evaluated;
  }

  // Protected WebSocket upgrade handshake — verifies Firebase ID token via ?token=...
  server.on('upgrade', async (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws') return;

      const token = url.searchParams.get('token') || '';
      if (!token) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      const decoded = await verifier(token);
      if (!decoded?.uid) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      resolveServerRole(
        store,
        decoded.uid,
        String(decoded.email || ''),
        Boolean(decoded.email_verified),
        String(decoded.name || decoded.email || decoded.uid),
      );

      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    ws.send(JSON.stringify({ type: 'state:init', payload: store.db.snapshot, ts: new Date().toISOString() }));
  });

  // Live ambulance movement ticker (persists position updates cleanly)
  let ticker: ReturnType<typeof setInterval> | null = null;
  if (options.enableTicker !== false) {
    ticker = setInterval(() => {
      let moved = false;
      for (const amb of store.db.snapshot.ambulances) {
        if ((amb.status === 'En Route' || amb.status === 'Transporting Patient') && amb.activeRoute?.length) {
          const nextProgress = Math.min(1, (amb.routeProgress ?? 0) + 0.045);
          const [lat, lng] = sampleRoutePosition(amb.activeRoute, nextProgress);
          amb.lat = Number(lat.toFixed(6));
          amb.lng = Number(lng.toFixed(6));
          amb.routeProgress = nextProgress;
          amb.speedKmh = nextProgress >= 1 ? 0 : 46;
          amb.lastUpdatedAt = new Date().toISOString();
          moved = true;

          if (nextProgress >= 1 && amb.currentIncidentId) {
            const inc = store.db.snapshot.incidents.find((i) => i.id === amb.currentIncidentId);
            if (amb.status === 'En Route') {
              amb.status = 'At Incident';
              if (inc && inc.status === 'En Route') {
                inc.status = 'At Incident';
                inc.updatedAt = new Date().toISOString();
                inc.timeline.push({
                  id: `tl-${Date.now().toString(36)}`,
                  timestamp: inc.updatedAt,
                  actor: amb.callsign,
                  stage: 'At Incident',
                  detail: `${amb.callsign} arrived at scene.`,
                });
                broadcast('incident:upsert', inc);
                pushNotification('info', `On scene · ${inc.id}`, `${amb.callsign} arrived at ${inc.locationName}.`, inc.id);
              }
            } else if (amb.status === 'Transporting Patient') {
              amb.status = 'At Hospital';
              if (inc && inc.status === 'Transporting Patient') {
                inc.status = 'At Hospital';
                inc.updatedAt = new Date().toISOString();
                inc.timeline.push({
                  id: `tl-${Date.now().toString(36)}`,
                  timestamp: inc.updatedAt,
                  actor: amb.callsign,
                  stage: 'At Hospital',
                  detail: `${amb.callsign} delivered patient to matched hospital.`,
                });
                broadcast('incident:upsert', inc);
                pushNotification('success', `Hospital arrival · ${inc.id}`, `${amb.callsign} reached destination hospital.`, inc.id);
              }
            }
          }
          broadcast('ambulance:update', amb);
        }
      }
      checkDisconnectedDevices();
      void jobQueue.processDue();
      if (moved) {
        store.db.snapshot.lastServerSyncAt = new Date().toISOString();
        store.schedulePersist();
      }
    }, 2500);
  }

  // Optional real MQTT broker bridge
  if (options.enableMqtt !== false) {
    mqttService.start({
      onTelemetry: (deviceId, payload) => {
        processTelemetrySample(deviceId, payload);
      },
      onEvent: (deviceId, payload) => {
        const evaluated = processTelemetrySample(deviceId, payload);
        if (evaluated.triggerCandidate) {
          pushNotification('warning', `MQTT Alert · ${deviceId}`, evaluated.reason);
        }
      },
      onStatus: (deviceId, payload) => {
        const dev = store.db.snapshot.devices.find((d) => d.id === deviceId);
        if (dev) {
          dev.lastSeenAt = new Date().toISOString();
          if (payload.status === 'Online' || payload.status === 'Offline' || payload.status === 'Alert') {
            dev.status = payload.status;
          }
          store.schedulePersist();
          broadcast('device:update', dev);
        }
      },
    });
  }

  // ===================== PUBLIC STATUS ENDPOINTS =====================
  app.get('/api/health', (_req, res) => {
    const storeStats = store.getStats();
    res.json({
      ok: true,
      service: 'RapidResQ X API',
      authEnforced: true,
      persistentStore: storeStats.readable,
      activeClients: wss.clients.size,
      mqtt: mqttService.getStatus(),
      traffic: trafficService.getStatus(),
    });
  });

  app.get('/api/ready', (_req, res) => {
    const storeStats = store.getStats();
    const ready = storeStats.readable;
    res.status(ready ? 200 : 503).json({
      ready,
      storeReadable: storeStats.readable,
      queue: jobQueue.getStats(),
      mlModelVersion: mlRegistry.getActive().modelVersion,
    });
  });

  app.get('/api/traffic/status', requireAuth, (_req, res) => {
    res.json(trafficService.getStatus());
  });

  app.get('/api/mqtt/status', (_req, res) => {
    res.json(mqttService.getStatus());
  });

  app.get('/api/sensors/contract', (_req, res) => {
    res.json(ESP32_INTEGRATION_CONTRACT);
  });

  app.get('/api/sensors/hardware-guide', (_req, res) => {
    res.json(ESP32_HARDWARE_GUIDE);
  });

  // ===================== CITIZEN EMERGENCY SOS (PUBLIC + RATE-LIMITED) =====================
  app.post('/api/citizen/sos', (req, res) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    const rl = rateLimiter.check(`sos:${clientIp}`, 12, 10 * 60 * 1000);
    res.setHeader('X-RateLimit-Limit', String(rl.limit));
    res.setHeader('X-RateLimit-Remaining', String(rl.remaining));
    if (!rl.allowed) {
      return res.status(429).json({ error: 'Too many SOS requests. Please wait before submitting again.' });
    }

    const b = req.body ?? {};
    const lat = Number(b.lat);
    const lng = Number(b.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required.' });
    }

    const accidentType = VALID_ACCIDENT_TYPES.includes(b.accidentType)
      ? (b.accidentType as (typeof VALID_ACCIDENT_TYPES)[number])
      : 'Vehicle Collision';

    let photoDataUrl: string | undefined;
    if (typeof b.photoDataUrl === 'string' && b.photoDataUrl.length > 0) {
      if (
        b.photoDataUrl.length > 480_000 ||
        !verifyImageMagicBytes(b.photoDataUrl)
      ) {
        return res.status(400).json({ error: 'Photo must be a valid JPEG, PNG, or WebP image (signature-verified) under 350 KB.' });
      }
      photoDataUrl = b.photoDataUrl;
    }

    const nowMs = Date.now();
    const nearbyDuplicate = store.db.snapshot.incidents.find((inc) => {
      if (['Resolved', 'False Alarm'].includes(inc.status)) return false;
      const ageMin = (nowMs - new Date(inc.detectedAt).getTime()) / 60000;
      if (ageMin > 30) return false;
      return haversineKm(inc.lat, inc.lng, lat, lng) <= 0.35;
    });

    const id = nextIncidentId();
    const trackingCode = makeTrackingCode();
    const nowIso = new Date().toISOString();
    const description = String(b.description || '').trim().slice(0, 600);
    const locationName = String(b.locationName || `GPS ${lat.toFixed(4)}, ${lng.toFixed(4)}`).trim().slice(0, 180);
    const corridor = String(b.corridor || locationName).trim().slice(0, 120);
    const reporterName = String(b.reporterName || '').trim().slice(0, 80) || undefined;
    const reporterPhone = String(b.reporterPhone || '').trim().slice(0, 24) || undefined;
    const locationSource: 'GPS' | 'Manual' = b.locationSource === 'GPS' ? 'GPS' : 'Manual';

    const rawVehicleCount =
      b.vehicleCount === '' || b.vehicleCount === undefined || b.vehicleCount === null
        ? 1
        : Number(b.vehicleCount);
    const vehicleCount =
      Number.isFinite(rawVehicleCount) && rawVehicleCount >= 0
        ? Math.floor(rawVehicleCount)
        : 1;

    const assessment = assessIncidentPriority({
      vehicleCount,
      corridor,
      witnessNote: description,
      incidentType: accidentType,
      hasPhoto: Boolean(photoDataUrl),
      manualSos: true,
      verifiedByOperator: false,
    });

    const inc: Incident = {
      id,
      title: nearbyDuplicate
        ? `Citizen SOS (Possible dup of ${nearbyDuplicate.id}) — ${accidentType}`
        : `Citizen SOS — ${accidentType}`,
      locationName,
      corridor,
      lat,
      lng,
      detectedAt: nowIso,
      updatedAt: nowIso,
      priority: assessment.recommendedPriority,
      status: 'Pending Verification',
      verificationStatus: 'Pending',
      deliveryStage: 'Delivered',
      source: 'Citizen SOS',
      isSimulated: false,
      ownerId: `citizen:${trackingCode}`,
      vehicleCount,
      witnessNote: description || `${accidentType} reported via Citizen SOS portal.`,
      citizenReport: {
        accidentType,
        reporterName,
        reporterPhone,
        description: description || `${accidentType} reported via Citizen SOS portal.`,
        photoDataUrl,
        trackingCode,
        locationSource,
        duplicateOfIncidentId: nearbyDuplicate?.id,
      },
      assessment,
      timeline: [
        {
          id: `tl-${Date.now().toString(36)}-csos`,
          timestamp: nowIso,
          actor: reporterName || 'Citizen Reporter',
          stage: 'Detected',
          detail: `Citizen SOS submitted (${accidentType}, ${locationSource} location${photoDataUrl ? ', photo attached' : ''})${
            nearbyDuplicate ? ` · Flagged possible duplicate of ${nearbyDuplicate.id}` : ''
          }.`,
        },
        {
          id: `tl-${Date.now().toString(36)}-pend`,
          timestamp: nowIso,
          actor: 'RapidResQ X Dispatch Pipeline',
          stage: 'Pending Verification',
          detail: `Rule-based initial estimate: ${assessment.recommendedPriority} (${assessment.score}/100). Awaiting operator verification.`,
        },
      ],
      notes: nearbyDuplicate ? `Possible duplicate of ${nearbyDuplicate.id} (within 350m, last 30m).` : '',
    };

    store.db.snapshot.incidents = [inc, ...store.db.snapshot.incidents];
    store.schedulePersist();
    broadcast('incident:upsert', inc);
    pushNotification(
      nearbyDuplicate ? 'warning' : 'critical',
      `Citizen SOS · ${inc.id}`,
      `${accidentType} at ${locationName}${nearbyDuplicate ? ` (possible dup of ${nearbyDuplicate.id})` : ''}.`,
      inc.id,
    );
    appendAudit(
      reporterName || 'Citizen Reporter',
      'Vehicle User',
      `citizen:${trackingCode}`,
      'CITIZEN_SOS_SUBMITTED',
      inc.id,
      `Submitted ${accidentType} at ${locationName} (tracking ${trackingCode})${nearbyDuplicate ? `, possible duplicate of ${nearbyDuplicate.id}` : ''}.`,
    );

    res.status(201).json({
      id: inc.id,
      trackingCode,
      status: inc.status,
      recommendedPriority: inc.priority,
      duplicateDetected: Boolean(nearbyDuplicate),
      duplicateOfIncidentId: nearbyDuplicate?.id ?? null,
      locationName: inc.locationName,
      detectedAt: inc.detectedAt,
    });
  });

  // Read-only, PII-redacted live Citizen SOS feed so all officer dashboards (including sandbox views)
  // can display real citizen reports and their current lifecycle step without exposing phone/name/photo/trackingCode.
  app.get('/api/citizen/sos-feed', (_req, res) => {
    const items = store.db.snapshot.incidents
      .filter((inc) => inc.source === 'Citizen SOS')
      .slice(0, 50)
      .map((inc) => {
        const amb = store.db.snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
        const hosp = store.db.snapshot.hospitals.find((h) => h.id === inc.assignedHospitalId);
        const accidentType = inc.citizenReport?.accidentType || 'Vehicle Collision';
        const locationSource = inc.citizenReport?.locationSource || 'Manual';
        return {
          id: inc.id,
          title: inc.title,
          locationName: inc.locationName,
          corridor: inc.corridor,
          lat: inc.lat,
          lng: inc.lng,
          detectedAt: inc.detectedAt,
          updatedAt: inc.updatedAt,
          priority: inc.priority,
          status: inc.status,
          verificationStatus: inc.verificationStatus,
          deliveryStage: inc.deliveryStage,
          source: 'Citizen SOS' as const,
          isSimulated: false,
          ownerId: 'citizen:public',
          vehicleCount: inc.vehicleCount,
          witnessNote: `${accidentType} reported via Citizen SOS (${locationSource} location).`,
          assignedAmbulanceId: inc.assignedAmbulanceId,
          assignedHospitalId: inc.assignedHospitalId,
          missionAcceptedAt: inc.missionAcceptedAt,
          missionAcceptedBy: inc.missionAcceptedBy,
          hospitalNotifiedAt: inc.hospitalNotifiedAt,
          hospitalResponse: inc.hospitalResponse
            ? {
                status: inc.hospitalResponse.status,
                respondedAt: inc.hospitalResponse.respondedAt,
                note: inc.hospitalResponse.note,
              }
            : undefined,
          citizenReport: {
            accidentType,
            description: `${accidentType} reported via Citizen SOS (${locationSource} location).`,
            trackingCode: 'REDACTED',
            locationSource,
            duplicateOfIncidentId: inc.citizenReport?.duplicateOfIncidentId,
            cancellationRequestedAt: inc.citizenReport?.cancellationRequestedAt,
            cancellationReason: inc.citizenReport?.cancellationRequestedAt
              ? 'Reporter requested review.'
              : undefined,
          },
          assessment: inc.assessment,
          timeline: inc.timeline.slice(-12).map((t) => ({
            id: t.id,
            timestamp: t.timestamp,
            actor: t.stage === 'Detected' ? 'Citizen Reporter' : t.actor,
            stage: t.stage,
            detail:
              t.stage === 'Detected'
                ? `${accidentType} reported via Citizen SOS (${locationSource} location).`
                : t.stage === 'Cancellation Requested'
                  ? 'Reporter requested cancellation — pending operator review.'
                  : t.detail,
          })),
          notes: '',
          ambulanceCallsign: amb?.callsign ?? null,
          hospitalShortName: hosp?.shortName ?? null,
        };
      });
    res.json({ incidents: items });
  });

  app.get('/api/citizen/sos/:code', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const inc = store.db.snapshot.incidents.find(
      (i) => i.id.toUpperCase() === code || i.citizenReport?.trackingCode?.toUpperCase() === code,
    );
    if (!inc) {
      return res.status(404).json({ error: 'No incident found for that tracking code or incident ID.' });
    }
    const amb = store.db.snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
    const hosp = store.db.snapshot.hospitals.find((h) => h.id === inc.assignedHospitalId);
    res.json({
      id: inc.id,
      trackingCode: inc.citizenReport?.trackingCode || inc.id,
      status: inc.status,
      priority: inc.priority,
      source: inc.source,
      accidentType: inc.citizenReport?.accidentType || inc.title,
      locationName: inc.locationName,
      detectedAt: inc.detectedAt,
      updatedAt: inc.updatedAt,
      ambulanceCallsign: amb?.callsign ?? null,
      ambulanceEtaMin: inc.activeRoute?.etaMinutes ?? null,
      hospitalShortName: hosp?.shortName ?? null,
      hospitalResponseStatus: inc.hospitalResponse?.status ?? null,
      cancellationRequested: Boolean(inc.citizenReport?.cancellationRequestedAt),
      cancellationReason: inc.citizenReport?.cancellationReason ?? null,
      timeline: inc.timeline.slice(-8).map((t) => ({
        timestamp: t.timestamp,
        stage: t.stage,
        detail: t.detail,
      })),
    });
  });

  app.post('/api/citizen/sos/:code/cancel', (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const inc = store.db.snapshot.incidents.find(
      (i) => i.id.toUpperCase() === code || i.citizenReport?.trackingCode?.toUpperCase() === code,
    );
    if (!inc) {
      return res.status(404).json({ error: 'No incident found for that tracking code or incident ID.' });
    }
    if (['Resolved', 'False Alarm'].includes(inc.status)) {
      return res.status(409).json({ error: `Incident ${inc.id} is already ${inc.status}.` });
    }
    const reason = String(req.body?.reason || 'Reporter requested emergency cancellation.').trim().slice(0, 300);
    const nowIso = new Date().toISOString();
    if (inc.citizenReport) {
      inc.citizenReport.cancellationRequestedAt = nowIso;
      inc.citizenReport.cancellationReason = reason;
    } else {
      inc.notes = `${inc.notes ? `${inc.notes} | ` : ''}Cancel requested: ${reason}`;
    }
    inc.updatedAt = nowIso;
    inc.timeline.push({
      id: `tl-${Date.now().toString(36)}-creq`,
      timestamp: nowIso,
      actor: 'Citizen Reporter',
      stage: 'Cancellation Requested',
      detail: `Reporter requested cancellation: ${reason}. Pending operator review.`,
    });
    store.schedulePersist();
    broadcast('incident:upsert', inc);
    pushNotification('warning', `Cancel requested · ${inc.id}`, reason, inc.id);
    appendAudit(
      'Citizen Reporter',
      'Vehicle User',
      inc.ownerId,
      'CITIZEN_CANCEL_REQUESTED',
      inc.id,
      `Cancellation requested for ${inc.id}: ${reason}`,
    );
    res.json({ ok: true, id: inc.id, cancellationRequestedAt: nowIso, reason });
  });

  // ===================== AUTHENTICATED SESSION =====================
  app.get('/api/auth/me', requireAuth, (req, res) => {
    res.json(req.actor);
  });

  // Authoritative full state — requires valid Firebase ID token
  app.get('/api/state', requireAuth, (_req, res) => {
    store.db.snapshot.lastServerSyncAt = new Date().toISOString();
    res.json({
      ...store.db.snapshot,
      simulationResults: store.db.simulationResults,
      simulationActive,
      mqttStatus: mqttService.getStatus(),
    });
  });

  // ===================== INCIDENTS =====================
  app.get('/api/incidents', requireAuth, (req, res) => {
    const actor = req.actor!;
    if (actor.role === 'Vehicle User') {
      return res.json(store.db.snapshot.incidents.filter((i) => i.ownerId === actor.uid));
    }
    res.json(store.db.snapshot.incidents);
  });

  app.get('/api/incidents/:id', requireAuth, (req, res) => {
    const inc = store.db.snapshot.incidents.find((i) => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: 'Incident not found' });
    if (req.actor!.role === 'Vehicle User' && inc.ownerId !== req.actor!.uid) {
      return res.status(403).json({ error: 'Forbidden: cannot access another vehicle user incident.' });
    }
    res.json(inc);
  });

  app.post('/api/incidents', requireAuth, (req, res) => {
    const actor = req.actor!;
    const body = req.body ?? {};
    const eventKey = typeof body.clientEventId === 'string' ? body.clientEventId : typeof body.id === 'string' ? body.id : '';
    const id = typeof body.id === 'string' && /^INC-[0-9A-Za-z-]+$/.test(body.id) ? body.id : nextIncidentId();

    // Idempotent duplicate protection for offline queue retries
    const existing = store.db.snapshot.incidents.find((i) => i.id === id);
    if (existing || (eventKey && store.hasProcessedEvent(eventKey))) {
      return res.status(200).json(existing ?? { ok: true, duplicate: true });
    }

    const lat = Number(body.lat);
    const lng = Number(body.lng);
    if (Number.isNaN(lat) || Number.isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Valid GPS coordinates (lat, lng) are required.' });
    }

    const canConfirmDirectly = actor.role === 'Super Administrator' || actor.role === 'Emergency Coordinator';
    const verified = Boolean(body.verifiedByOperator) && (canConfirmDirectly || body.source === 'Manual SOS');
    const manualSos = Boolean(body.source === 'Manual SOS');

    const assessment = assessIncidentPriority({
      peakG: body.sensorEvidence?.peakG,
      peakGyroDps: body.sensorEvidence?.peakGyroDps,
      speedKmh: body.sensorEvidence?.speedKmh,
      vehicleCount: Math.max(1, Number(body.vehicleCount || 1)),
      corridor: String(body.corridor || 'Urban Corridor'),
      witnessNote: String(body.witnessNote || ''),
      manualSos,
      verifiedByOperator: verified,
    });

    const priority: IncidentPriority = (['Critical', 'High', 'Moderate', 'Low'].includes(body.priority)
      ? body.priority
      : assessment.recommendedPriority) as IncidentPriority;

    const status: IncidentStatus = verified ? 'Confirmed' : 'Pending Verification';
    const nowIso = new Date().toISOString();

    const inc: Incident = {
      id,
      title: String(body.title || (manualSos ? 'Manual SOS distress request' : 'Possible vehicle collision')).slice(0, 160),
      locationName: String(body.locationName || 'Coimbatore Corridor').slice(0, 180),
      corridor: String(body.corridor || 'Avinashi Road').slice(0, 120),
      lat,
      lng,
      detectedAt: body.detectedAt || nowIso,
      updatedAt: nowIso,
      priority,
      status,
      verificationStatus: verified ? 'Verified' : 'Pending',
      deliveryStage: 'Delivered',
      source: body.source || 'ESP32 Simulation',
      deviceId: body.deviceId,
      isSimulated: body.isSimulated !== false,
      ownerId: actor.uid, // Server-derived identity, never trusts body.ownerId
      vehicleCount: Math.max(1, Number(body.vehicleCount || 1)),
      witnessNote: String(body.witnessNote || '').slice(0, 600),
      sensorEvidence: body.sensorEvidence,
      assessment,
      timeline: [
        {
          id: `tl-${Date.now().toString(36)}-a`,
          timestamp: nowIso,
          actor: String(body.deviceId || actor.displayName),
          stage: 'Detected',
          detail: `${body.source || 'ESP32 Simulation'} reported candidate event at ${body.locationName || 'corridor'}.`,
        },
        {
          id: `tl-${Date.now().toString(36)}-b`,
          timestamp: nowIso,
          actor: actor.displayName,
          stage: status,
          detail: verified ? 'Verified emergency created.' : 'Queued for authorized operator verification.',
        },
      ],
      notes: String(body.notes || '').slice(0, 800),
    };

    store.db.snapshot.incidents = [inc, ...store.db.snapshot.incidents];
    if (eventKey) store.markEventProcessed(eventKey);

    if (verified) {
      const hazard: HazardZone = {
        id: `haz-${inc.id.replace(/\D/g, '') || Date.now().toString(36)}`,
        incidentId: inc.id,
        locationName: inc.locationName,
        lat: inc.lat,
        lng: inc.lng,
        radiusMeters: inc.priority === 'Critical' ? 350 : 220,
        severity: inc.priority,
        active: true,
        ledMessage: `WARNING: Accident reported ahead at ${inc.locationName}. Exercise caution and keep emergency lane clear.`,
        nearbyVehiclesCount: 18 + Math.floor(Math.random() * 24),
        createdAt: nowIso,
        isSimulated: true,
      };
      store.db.snapshot.hazards = [hazard, ...store.db.snapshot.hazards.filter((h) => h.incidentId !== inc.id)];
      broadcast('hazard:upsert', hazard);
    }

    store.schedulePersist();
    broadcast('incident:upsert', inc);
    pushNotification(inc.priority === 'Critical' ? 'critical' : 'warning', `${status} · ${inc.id}`, `${inc.title} at ${inc.locationName}.`, inc.id);
    appendAudit(actor.displayName, actor.role, actor.uid, verified ? 'INCIDENT_CONFIRMED' : 'INCIDENT_CREATED', inc.id, `${inc.title} (${inc.priority}).`);
    res.status(201).json(inc);
  });

  app.post('/api/incidents/:id/verify', requireAuth, (req, res) => {
    const actor = req.actor!;
    const inc = store.db.snapshot.incidents.find((i) => i.id === req.params.id);
    if (!inc) return res.status(404).json({ error: 'Incident not found' });

    const action = req.body?.action as 'confirm' | 'cancel';
    // Vehicle users may only cancel their own unverified false alarms; confirming requires Coordinator or Admin
    const canVerify = actor.role === 'Super Administrator' || actor.role === 'Emergency Coordinator';
    const isOwnCancel = action === 'cancel' && actor.role === 'Vehicle User' && inc.ownerId === actor.uid && inc.status === 'Pending Verification';

    if (!canVerify && !isOwnCancel) {
      recordDenied(actor, req.originalUrl, ['Super Administrator', 'Emergency Coordinator']);
      return res.status(403).json({ error: `Forbidden: role "${actor.role}" cannot verify this incident.` });
    }

    const nowIso = new Date().toISOString();
    if (action === 'cancel') {
      inc.verificationStatus = 'Cancelled';
      inc.status = 'False Alarm';
      inc.deliveryStage = 'Delivered';
      inc.updatedAt = nowIso;
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}`,
        timestamp: nowIso,
        actor: actor.displayName,
        stage: 'False Alarm',
        detail: 'Cancelled as false alarm.',
      });
      store.db.snapshot.hazards = store.db.snapshot.hazards.filter((h) => h.incidentId !== inc.id);
      store.schedulePersist();
      broadcast('incident:upsert', inc);
      appendAudit(actor.displayName, actor.role, actor.uid, 'INCIDENT_CANCELLED', inc.id, `Cancelled ${inc.id} as false alarm.`);
      return res.json(inc);
    }

    inc.verificationStatus = 'Verified';
    inc.status = 'Confirmed';
    inc.deliveryStage = 'Delivered';
    inc.updatedAt = nowIso;
    inc.assessment = assessIncidentPriority({
      peakG: inc.sensorEvidence?.peakG,
      peakGyroDps: inc.sensorEvidence?.peakGyroDps,
      speedKmh: inc.sensorEvidence?.speedKmh,
      vehicleCount: inc.vehicleCount,
      corridor: inc.corridor,
      witnessNote: inc.witnessNote,
      manualSos: inc.source === 'Manual SOS',
      verifiedByOperator: true,
    });
    const overridePriority = req.body?.priority as IncidentPriority | undefined;
    if (overridePriority && ['Critical', 'High', 'Moderate', 'Low'].includes(overridePriority)) {
      inc.priority = overridePriority;
      inc.assessment.overriddenBy = actor.displayName;
    } else {
      inc.priority = inc.assessment.recommendedPriority;
    }
    inc.timeline.push({
      id: `tl-${Date.now().toString(36)}`,
      timestamp: nowIso,
      actor: actor.displayName,
      stage: 'Confirmed',
      detail: `Verified emergency. Priority locked to ${inc.priority}.`,
    });
    store.schedulePersist();
    broadcast('incident:upsert', inc);
    appendAudit(actor.displayName, actor.role, actor.uid, 'INCIDENT_VERIFIED', inc.id, `Verified ${inc.id} (${inc.priority}).`);
    res.json(inc);
  });

  app.patch(
    '/api/incidents/:id/status',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Ambulance Operator'], recordDenied),
    async (req, res) => {
      const actor = req.actor!;
      const inc = store.db.snapshot.incidents.find((i) => i.id === req.params.id);
      if (!inc) return res.status(404).json({ error: 'Incident not found' });

      const status = req.body?.status as IncidentStatus | undefined;
      const priority = req.body?.priority as IncidentPriority | undefined;
      const nowIso = new Date().toISOString();

      if (priority && ['Critical', 'High', 'Moderate', 'Low'].includes(priority)) {
        if (actor.role === 'Ambulance Operator') {
          return res.status(403).json({ error: 'Ambulance Operators cannot override incident priority.' });
        }
        const prevPriority = inc.priority;
        const reason = String(req.body?.priorityReason || req.body?.note || 'Manual coordinator override').slice(0, 260);
        inc.priority = priority;
        inc.assessment.overriddenBy = actor.displayName;
        inc.assessment.overrideReason = reason;
        inc.timeline.push({
          id: `tl-${Date.now().toString(36)}-pov`,
          timestamp: nowIso,
          actor: actor.displayName,
          stage: 'Priority Override',
          detail: `Priority changed ${prevPriority} → ${priority}. Reason: ${reason}`,
        });
        appendAudit(
          actor.displayName,
          actor.role,
          actor.uid,
          'PRIORITY_OVERRIDDEN',
          inc.id,
          `Overrode ${inc.id} priority ${prevPriority} → ${priority}: ${reason}`,
        );
      }

      if (status) {
        inc.status = status;
        inc.updatedAt = nowIso;
        inc.timeline.push({
          id: `tl-${Date.now().toString(36)}`,
          timestamp: nowIso,
          actor: actor.displayName,
          stage: status,
          detail: String(req.body?.note || `Mission transitioned to ${status}.`),
        });

        if (inc.assignedAmbulanceId) {
          const amb = store.db.snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
          if (amb) {
            if (status === 'Transporting Patient' && inc.assignedHospitalId) {
              const hosp = store.db.snapshot.hospitals.find((h) => h.id === inc.assignedHospitalId);
              if (hosp) {
                const routes = await computeRouteWithFallback([amb.lat, amb.lng], [hosp.lat, hosp.lng], inc.corridor);
                amb.activeRoute = routes.fastest.coordinates;
                amb.routeProgress = 0;
                amb.status = 'Transporting Patient';
                inc.hospitalRoute = routes.fastest;
              }
            } else if (status === 'Resolved' || status === 'False Alarm') {
              amb.status = 'Available';
              amb.currentIncidentId = undefined;
              amb.destinationHospitalId = undefined;
              amb.activeRoute = undefined;
              amb.routeProgress = undefined;
              amb.speedKmh = 0;
              store.db.snapshot.hazards = store.db.snapshot.hazards.map((h) =>
                h.incidentId === inc.id ? { ...h, active: false } : h,
              );
            } else if (['En Route', 'At Incident', 'At Hospital'].includes(status)) {
              amb.status = status as AmbulanceStatus;
            }
            amb.lastUpdatedAt = nowIso;
            broadcast('ambulance:update', amb);
          }
        }
      }

      store.schedulePersist();
      broadcast('incident:upsert', inc);
      appendAudit(actor.displayName, actor.role, actor.uid, 'INCIDENT_STATUS_UPDATED', inc.id, `Updated ${inc.id} to ${inc.status}.`);
      res.json(inc);
    },
  );

  // ===================== SENSORS & DEVICES =====================
  app.get('/api/sensors/devices', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.devices);
  });

  app.post(
    '/api/sensors/devices',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Vehicle User'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const b = req.body ?? {};
      const id = String(b.id || `ESP32-CB-${String(store.db.snapshot.devices.length + 1).padStart(2, '0')}`).replace(/[^a-zA-Z0-9_-]/g, '');
      if (store.db.snapshot.devices.some((d) => d.id === id)) {
        return res.status(409).json({ error: 'Device ID already exists.' });
      }
      const device: SensorDevice = {
        id,
        vehicleLabel: String(b.vehicleLabel || 'Registered Vehicle Node').slice(0, 120),
        plateNumber: String(b.plateNumber || 'TN 37 XX 0000').slice(0, 32),
        mode: b.mode === 'Hardware' ? 'Hardware' : 'Simulation',
        status: b.mode === 'Hardware' ? 'Offline' : 'Online',
        firmwareVersion: 'rrx-edge-1.4',
        impactThresholdG: Math.max(1.5, Math.min(16, Number(b.impactThresholdG || store.db.snapshot.settings.impactThresholdG))),
        gyroThresholdDps: Math.max(40, Math.min(800, Number(b.gyroThresholdDps || store.db.snapshot.settings.gyroThresholdDps))),
        lastSeenAt: new Date().toISOString(),
        lat: Number(b.lat || 11.0168),
        lng: Number(b.lng || 76.9685),
        batteryPct: 100,
        ownerId: actor.uid,
      };
      store.db.snapshot.devices = [device, ...store.db.snapshot.devices];
      store.db.telemetryHistory[device.id] = [];
      store.schedulePersist();
      broadcast('device:update', device);
      appendAudit(actor.displayName, actor.role, actor.uid, 'DEVICE_REGISTERED', device.id, `Registered ${device.id} (${device.mode}).`);
      res.status(201).json(device);
    },
  );

  app.get('/api/sensors/devices/:id/telemetry', requireAuth, (req, res) => {
    res.json(store.db.telemetryHistory[req.params.id] ?? []);
  });

  app.post(
    '/api/sensors/devices/:id/calibrate',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Vehicle User'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const dev = store.db.snapshot.devices.find((d) => d.id === req.params.id);
      if (!dev) return res.status(404).json({ error: 'Device not found.' });
      if (actor.role === 'Vehicle User' && dev.ownerId !== actor.uid) {
        return res.status(403).json({ error: 'Not authorized to calibrate another user device.' });
      }
      const b = req.body ?? {};
      const calibration = {
        accelOffsetX: Number(b.accelOffsetX ?? 0),
        accelOffsetY: Number(b.accelOffsetY ?? 0),
        accelOffsetZ: Number(b.accelOffsetZ ?? 0),
        gyroOffsetX: Number(b.gyroOffsetX ?? 0),
        gyroOffsetY: Number(b.gyroOffsetY ?? 0),
        gyroOffsetZ: Number(b.gyroOffsetZ ?? 0),
        calibratedAt: new Date().toISOString(),
        calibratedBy: actor.displayName,
      };
      if (Object.values(calibration).slice(0, 6).some((v) => !Number.isFinite(v))) {
        return res.status(400).json({ error: 'Calibration offsets must be finite numbers.' });
      }
      dev.calibration = calibration;
      store.schedulePersist();
      broadcast('device:update', dev);
      appendAudit(actor.displayName, actor.role, actor.uid, 'DEVICE_CALIBRATED', dev.id, `Updated IMU zero-offset calibration for ${dev.id}.`);
      res.json(dev);
    },
  );

  app.post(
    '/api/sensors/check-timeouts',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (_req, res) => {
      const disconnected = checkDisconnectedDevices();
      res.json({ checked: store.db.snapshot.devices.length, disconnected });
    },
  );

  app.post('/api/sensors/heartbeat', requireTelemetryAuth, (req, res) => {
    const b = req.body ?? {};
    const deviceId = String(b.deviceId || 'ESP32-CB-01').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const dev = store.db.snapshot.devices.find((d) => d.id === deviceId);
    const serverTime = new Date().toISOString();
    const ackId = `hb-${Date.now().toString(36)}`;
    if (dev) {
      const wasOffline = dev.status === 'Offline' || dev.disconnectedAlertSent;
      dev.lastSeenAt = serverTime;
      dev.status = 'Online';
      dev.disconnectedAlertSent = false;
      if (typeof b.batteryPct === 'number') dev.batteryPct = Math.max(0, Math.min(100, Math.round(b.batteryPct)));
      if (typeof b.gsmSignalPct === 'number') dev.gsmSignalPct = Math.max(0, Math.min(100, Math.round(b.gsmSignalPct)));
      if (typeof b.gpsFix === 'boolean') dev.gpsFix = b.gpsFix;
      if (b.lat !== undefined && b.lng !== undefined) {
        const gps = validateGpsCoordinates(b.lat, b.lng);
        if (gps.valid) {
          dev.lat = gps.lat;
          dev.lng = gps.lng;
        }
      }
      if (typeof b.firmwareVersion === 'string') dev.firmwareVersion = b.firmwareVersion.slice(0, 32);
      dev.heartbeatCount = (dev.heartbeatCount ?? 0) + 1;
      if (wasOffline) {
        pushNotification('success', `Device Reconnected · ${dev.id}`, `${dev.vehicleLabel} restored heartbeat link.`, undefined, {
          category: 'device_disconnect',
          dedupKey: `recon:${dev.id}`,
          targetId: dev.id,
        });
      }
      store.schedulePersist();
      broadcast('device:update', dev);
    }
    res.json({
      ok: true,
      ackId,
      deviceId,
      serverTime,
      registered: Boolean(dev),
      status: dev?.status ?? 'Unregistered',
    });
  });

  app.post('/api/sensors/telemetry', requireTelemetryAuth, (req, res) => {
    const b = req.body ?? {};
    const deviceId = String(b.deviceId || 'ESP32-CB-01').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const eventId = typeof b.eventId === 'string' && b.eventId.trim() ? `${deviceId}:${b.eventId.trim().slice(0, 80)}` : '';
    const ackId = `ack-${Date.now().toString(36)}`;
    const serverTime = new Date().toISOString();

    if (b.lat !== undefined || b.lng !== undefined) {
      const gpsCheck = validateGpsCoordinates(b.lat, b.lng);
      if (!gpsCheck.valid) {
        return res.status(400).json({ error: gpsCheck.reason || 'Invalid GPS coordinates.' });
      }
      b.lat = gpsCheck.lat;
      b.lng = gpsCheck.lng;
    }

    const tsCheck = validateEventTimestamp(b.timestamp);

    if (eventId && store.hasProcessedEvent(eventId)) {
      return res.json({
        ok: true,
        ackId,
        serverTime,
        timestampStatus: tsCheck.status,
        duplicateDropped: true,
        triggerCandidate: false,
        reason: `Duplicate eventId (${b.eventId}) dropped.`,
      });
    }

    const evaluated = processTelemetrySample(deviceId, b, tsCheck.iso);
    if (eventId) {
      store.markEventProcessed(eventId);
      store.schedulePersist();
    }
    const dev = store.db.snapshot.devices.find((d) => d.id === deviceId);
    res.json({
      ...evaluated,
      ok: true,
      ackId,
      serverTime,
      timestampStatus: tsCheck.status,
      duplicateDropped: false,
      dataLabel: dev?.mode === 'Hardware' && req.headers['x-device-key'] ? 'LIVE' : 'SIMULATED',
    });
  });

  // ===================== AMBULANCES & JOINT DISPATCH =====================
  app.get('/api/ambulances', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.ambulances);
  });

  app.patch(
    '/api/ambulances/:id/status',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Ambulance Operator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const amb = store.db.snapshot.ambulances.find((a) => a.id === req.params.id);
      if (!amb) return res.status(404).json({ error: 'Ambulance not found' });
      const status = req.body?.status as AmbulanceStatus;
      if (!status) return res.status(400).json({ error: 'Status is required' });
      amb.status = status;
      amb.lastUpdatedAt = new Date().toISOString();
      if (status === 'Available' || status === 'Unavailable') {
        amb.currentIncidentId = undefined;
        amb.activeRoute = undefined;
        amb.routeProgress = undefined;
        amb.speedKmh = 0;
      }
      store.schedulePersist();
      broadcast('ambulance:update', amb);
      appendAudit(actor.displayName, actor.role, actor.uid, 'AMBULANCE_STATUS_CHANGED', amb.id, `${amb.callsign} set to ${status}.`);
      res.json(amb);
    },
  );

  app.post('/api/dispatch/recommend', requireAuth, (req, res) => {
    const inc = store.db.snapshot.incidents.find((i) => i.id === req.body?.incidentId);
    if (!inc) return res.status(404).json({ error: 'Incident not found' });
    const rejectedSet = new Set(inc.rejectedHospitalIds ?? []);
    if (inc.hospitalResponse?.status === 'Rejected' && inc.assignedHospitalId) {
      rejectedSet.add(inc.assignedHospitalId);
    }
    const rejectedIds = Array.from(rejectedSet);
    res.json({
      candidates: rankAmbulances(inc, store.db.snapshot.ambulances, store.db.snapshot.settings),
      hospitalMatches: rankHospitals(inc, store.db.snapshot.hospitals, store.db.snapshot.settings.trafficMultiplier, rejectedIds),
      jointOptions: optimizeDispatchCombinations(
        inc,
        store.db.snapshot.ambulances,
        store.db.snapshot.hospitals,
        store.db.snapshot.settings,
        rejectedIds,
      ),
    });
  });

  app.post(
    '/api/dispatch/confirm',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    async (req, res) => {
      const actor = req.actor!;
      const { incidentId, ambulanceId, hospitalId, isOverride } = req.body ?? {};
      const lockInc = `inc:${String(incidentId)}`;
      const lockAmb = `amb:${String(ambulanceId)}`;
      if (dispatchInFlight.has(lockInc) || dispatchInFlight.has(lockAmb)) {
        return res.status(409).json({ error: 'Concurrent dispatch already in progress for this incident or ambulance.' });
      }
      dispatchInFlight.add(lockInc);
      dispatchInFlight.add(lockAmb);
      try {
        const inc = store.db.snapshot.incidents.find((i) => i.id === incidentId);
        const amb = store.db.snapshot.ambulances.find((a) => a.id === ambulanceId);
        const hosp = store.db.snapshot.hospitals.find((h) => h.id === hospitalId);

        if (!inc || !amb || !hosp) {
          return res.status(404).json({ error: 'Incident, ambulance, or hospital not found.' });
        }
        if (amb.status !== 'Available' && amb.currentIncidentId !== inc.id) {
          return res.status(409).json({ error: `Cannot assign ${amb.callsign}: status is ${amb.status}.` });
        }
        if (hosp.acceptanceStatus === 'Closed') {
          return res.status(409).json({ error: `Cannot route to ${hosp.shortName}: hospital is closed.` });
        }
        if (inc.rejectedHospitalIds?.includes(hosp.id)) {
          return res.status(409).json({ error: `Cannot route to ${hosp.shortName}: hospital previously rejected ${inc.id}.` });
        }

        const routesToScene = await computeRouteWithFallback([amb.lat, amb.lng], [inc.lat, inc.lng], inc.corridor, true);
        const routesToHospital = await computeRouteWithFallback([inc.lat, inc.lng], [hosp.lat, hosp.lng], inc.corridor, true);
        const nowIso = new Date().toISOString();

        amb.status = 'En Route';
        amb.currentIncidentId = inc.id;
        amb.destinationHospitalId = hosp.id;
        amb.activeRoute = routesToScene.fastest.coordinates;
        amb.routeProgress = 0.02;
        amb.speedKmh = 48;
        amb.lastUpdatedAt = nowIso;

        inc.assignedAmbulanceId = amb.id;
        inc.assignedHospitalId = hosp.id;
        inc.status = 'En Route';
        inc.verificationStatus = 'Verified';
        inc.deliveryStage = 'Delivered';
        inc.hospitalNotifiedAt = nowIso;
        inc.selectedRouteId = routesToScene.fastest.id;
        inc.activeRoute = routesToScene.fastest;
        inc.altRoute = routesToScene.alternative;
        inc.hospitalRoute = routesToHospital.fastest;
        inc.hospitalResponse = {
          incidentId: inc.id,
          hospitalId: hosp.id,
          status: 'Pending',
          note: 'Advance arrival notification sent to emergency desk.',
          respondedAt: nowIso,
          respondedBy: 'Dispatch Engine',
        };
        inc.updatedAt = nowIso;
        inc.timeline.push({
          id: `tl-${Date.now().toString(36)}`,
          timestamp: nowIso,
          actor: actor.displayName,
          stage: 'Dispatched',
          detail: `${isOverride ? 'Manual override: ' : ''}${amb.callsign} dispatched (${routesToScene.fastest.etaMinutes} min ETA) · ${hosp.shortName} pre-notified.`,
        });

        store.schedulePersist();
        broadcast('ambulance:update', amb);
        broadcast('incident:upsert', inc);
        notifications.dispatchMultiChannel(
          {
            severity: 'info',
            title: `Dispatched · ${inc.id}`,
            message: `${amb.callsign} assigned & en route (${routesToScene.fastest.etaMinutes}m). ${hosp.shortName} pre-notified.`,
            category: 'ambulance_assignment',
            incidentId: inc.id,
            dedupKey: `disp:${inc.id}:${amb.id}:${hosp.id}`,
            recipientRole: 'Ambulance Operator',
          },
          ['in_app', 'push'],
        );
        appendAudit(actor.displayName, actor.role, actor.uid, isOverride ? 'DISPATCH_OVERRIDE' : 'DISPATCH_APPROVED', inc.id, `Assigned ${amb.callsign} → ${hosp.shortName}.`);
        res.json({ incident: inc, ambulance: amb, hospital: hosp });
      } finally {
        dispatchInFlight.delete(lockInc);
        dispatchInFlight.delete(lockAmb);
      }
    },
  );

  app.post(
    '/api/dispatch/accept',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Ambulance Operator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const { incidentId } = req.body ?? {};
      const inc = store.db.snapshot.incidents.find((i) => i.id === incidentId);
      if (!inc) return res.status(404).json({ error: 'Incident not found.' });
      if (!inc.assignedAmbulanceId) {
        return res.status(409).json({ error: 'Incident has no assigned ambulance to accept.' });
      }
      const nowIso = new Date().toISOString();
      inc.missionAcceptedAt = nowIso;
      inc.missionAcceptedBy = actor.displayName;
      inc.updatedAt = nowIso;
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}-acc`,
        timestamp: nowIso,
        actor: actor.displayName,
        stage: 'Ambulance Accepted',
        detail: `${actor.displayName} confirmed mission acceptance.`,
      });
      store.schedulePersist();
      broadcast('incident:upsert', inc);
      pushNotification('success', `Mission Accepted · ${inc.id}`, `${actor.displayName} accepted assignment.`, inc.id, {
        category: 'ambulance_assignment',
        dedupKey: `acc:${inc.id}:${actor.uid}`,
      });
      appendAudit(actor.displayName, actor.role, actor.uid, 'MISSION_ACCEPTED', inc.id, `Accepted mission assignment for ${inc.id}.`);
      res.json(inc);
    },
  );

  app.post(
    '/api/dispatch/breakdown',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const { incidentId, reason } = req.body ?? {};
      const inc = store.db.snapshot.incidents.find((i) => i.id === incidentId);
      if (!inc) return res.status(404).json({ error: 'Incident not found.' });
      if (!inc.assignedAmbulanceId) {
        return res.status(400).json({ error: 'Incident has no assigned ambulance to mark broken down.' });
      }
      const failedAmb = store.db.snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
      if (!failedAmb) return res.status(404).json({ error: 'Assigned ambulance not found.' });

      const nowIso = new Date().toISOString();
      const note = String(reason || 'Mechanical failure reported en route.').slice(0, 240);
      failedAmb.status = 'Unavailable';
      failedAmb.currentIncidentId = undefined;
      failedAmb.destinationHospitalId = undefined;
      failedAmb.activeRoute = undefined;
      failedAmb.routeProgress = undefined;
      failedAmb.speedKmh = 0;
      failedAmb.lastUpdatedAt = nowIso;

      inc.assignedAmbulanceId = undefined;
      inc.status = 'Confirmed';
      inc.updatedAt = nowIso;
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}-brk`,
        timestamp: nowIso,
        actor: actor.displayName,
        stage: 'Ambulance Breakdown',
        detail: `${failedAmb.callsign} unavailable (${note}). Re-queued for alternate dispatch.`,
      });

      const rejectedIds =
        inc.hospitalResponse?.status === 'Rejected' && inc.assignedHospitalId ? [inc.assignedHospitalId] : [];
      const recommendedAlternatives = optimizeDispatchCombinations(
        inc,
        store.db.snapshot.ambulances,
        store.db.snapshot.hospitals,
        store.db.snapshot.settings,
        rejectedIds,
      ).slice(0, 5);

      store.schedulePersist();
      broadcast('ambulance:update', failedAmb);
      broadcast('incident:upsert', inc);
      pushNotification(
        'critical',
        `Unit Breakdown · ${failedAmb.callsign}`,
        `${inc.id} returned to Confirmed queue. ${recommendedAlternatives.length} alternate dispatch options ready.`,
        inc.id,
      );
      appendAudit(
        actor.displayName,
        actor.role,
        actor.uid,
        'AMBULANCE_BREAKDOWN',
        inc.id,
        `${failedAmb.callsign} marked Unavailable during ${inc.id}: ${note}`,
      );

      res.json({ incident: inc, failedAmbulance: failedAmb, recommendedAlternatives });
    },
  );

  // ===================== HOSPITALS =====================
  app.get('/api/hospitals', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.hospitals);
  });

  app.post('/api/hospitals/match', requireAuth, (req, res) => {
    const inc = store.db.snapshot.incidents.find((i) => i.id === req.body?.incidentId);
    if (!inc) return res.status(404).json({ error: 'Incident not found' });
    const rejectedIds = inc.rejectedHospitalIds ?? [];
    res.json(rankHospitals(inc, store.db.snapshot.hospitals, store.db.snapshot.settings.trafficMultiplier, rejectedIds));
  });

  app.post(
    '/api/hospitals/:id/response',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Hospital Administrator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const hosp = store.db.snapshot.hospitals.find((h) => h.id === req.params.id);
      if (!hosp) return res.status(404).json({ error: 'Hospital not found' });
      const { incidentId, status, note } = req.body ?? {};
      const inc = store.db.snapshot.incidents.find((i) => i.id === incidentId);
      if (!inc) return res.status(404).json({ error: 'Incident not found' });
      const allowed: HospitalAcceptanceStatus[] = ['Pending', 'Accepted', 'Rejected', 'Update Requested'];
      if (!allowed.includes(status)) return res.status(400).json({ error: 'Invalid response status' });

      const nowIso = new Date().toISOString();
      inc.hospitalResponse = {
        incidentId: inc.id,
        hospitalId: hosp.id,
        status,
        note: String(note || `Hospital status: ${status}`).slice(0, 300),
        respondedAt: nowIso,
        respondedBy: actor.displayName,
      };

      let recommendedAlternatives: ReturnType<typeof rankHospitals> = [];
      if (status === 'Rejected') {
        const prevRejected = new Set(inc.rejectedHospitalIds ?? []);
        prevRejected.add(hosp.id);
        inc.rejectedHospitalIds = Array.from(prevRejected);
        recommendedAlternatives = rankHospitals(
          inc,
          store.db.snapshot.hospitals,
          store.db.snapshot.settings.trafficMultiplier,
          inc.rejectedHospitalIds,
        ).filter((h) => h.eligible !== false).slice(0, 5);
      }

      inc.updatedAt = nowIso;
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}`,
        timestamp: nowIso,
        actor: `${hosp.shortName} (${actor.displayName})`,
        stage: `Hospital ${status}`,
        detail: `${inc.hospitalResponse.note}${
          status === 'Rejected' && recommendedAlternatives.length
            ? ` · Top alternative: ${recommendedAlternatives[0].name} (${recommendedAlternatives[0].etaMinutes}m).`
            : ''
        }`,
      });

      store.schedulePersist();
      broadcast('incident:upsert', inc);
      pushNotification(
        status === 'Accepted' ? 'success' : status === 'Rejected' ? 'critical' : 'warning',
        `${hosp.shortName} · ${status}`,
        `${inc.id}: ${inc.hospitalResponse.note}${
          status === 'Rejected' ? ` (${recommendedAlternatives.length} alternatives ready)` : ''
        }`,
        inc.id,
        {
          category: status === 'Rejected' ? 'hospital_rejection' : 'control_room',
          dedupKey: `hosp:${inc.id}:${hosp.id}:${status}`,
        },
      );
      appendAudit(actor.displayName, actor.role, actor.uid, 'HOSPITAL_RESPONSE', inc.id, `${hosp.shortName} responded "${status}" for ${inc.id}.`);
      res.json({ ...inc, recommendedAlternatives });
    },
  );

  app.post(
    '/api/hospitals/:id/notify-arrival',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'Ambulance Operator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const hosp = store.db.snapshot.hospitals.find((h) => h.id === req.params.id);
      if (!hosp) return res.status(404).json({ error: 'Hospital not found' });
      const inc = store.db.snapshot.incidents.find((i) => i.id === req.body?.incidentId);
      if (!inc) return res.status(404).json({ error: 'Incident not found' });
      const nowIso = new Date().toISOString();
      inc.hospitalArrivalNotifiedAt = nowIso;
      inc.updatedAt = nowIso;
      const etaNote = req.body?.etaMinutes ? `ETA ${Number(req.body.etaMinutes)} min` : 'imminent arrival';
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}-han`,
        timestamp: nowIso,
        actor: actor.displayName,
        stage: 'Hospital Arrival Alert',
        detail: `${hosp.shortName} notified of ${etaNote}.`,
      });
      store.schedulePersist();
      broadcast('incident:upsert', inc);
      notifications.dispatchMultiChannel(
        {
          severity: 'warning',
          title: `Incoming Arrival · ${hosp.shortName}`,
          message: `${inc.id} (${inc.priority}) — ${etaNote}. Prepare emergency bay.`,
          category: 'hospital_arrival',
          incidentId: inc.id,
          dedupKey: `arrival:${inc.id}:${hosp.id}`,
          recipientRole: 'Hospital Administrator',
        },
        ['in_app', 'sms'],
      );
      appendAudit(actor.displayName, actor.role, actor.uid, 'HOSPITAL_ARRIVAL_NOTIFIED', inc.id, `Sent arrival alert to ${hosp.shortName} (${etaNote}).`);
      res.json({ ok: true, notifiedAt: nowIso, hospital: hosp.shortName });
    },
  );

  app.patch(
    '/api/hospitals/:id/resources',
    requireAuth,
    requireRoles(['Super Administrator', 'Hospital Administrator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const hosp = store.db.snapshot.hospitals.find((h) => h.id === req.params.id);
      if (!hosp) return res.status(404).json({ error: 'Hospital not found' });
      const b = req.body ?? {};
      if (typeof b.icuBedsAvailable === 'number') hosp.icuBedsAvailable = Math.max(0, Math.round(b.icuBedsAvailable));
      if (typeof b.erBaysAvailable === 'number') hosp.erBaysAvailable = Math.max(0, Math.round(b.erBaysAvailable));
      if (typeof b.totalBedsAvailable === 'number') hosp.totalBedsAvailable = Math.max(0, Math.round(b.totalBedsAvailable));
      if (Array.isArray(b.specialistsAvailable)) {
        hosp.specialistsAvailable = b.specialistsAvailable.map((s: unknown) => String(s).slice(0, 60)).slice(0, 12);
      }
      if (b.edReadiness && ['Ready', 'Busy', 'Diversion'].includes(b.edReadiness)) hosp.edReadiness = b.edReadiness;
      if (b.acceptanceStatus && ['Accepting', 'Conditional', 'Closed'].includes(b.acceptanceStatus)) hosp.acceptanceStatus = b.acceptanceStatus;
      hosp.resourcesVerified = true;
      hosp.dataOrigin = 'VERIFIED_STAFF';
      hosp.lastVerifiedAt = new Date().toISOString();

      store.schedulePersist();
      broadcast('hospital:update', hosp);
      appendAudit(actor.displayName, actor.role, actor.uid, 'HOSPITAL_RESOURCES_VERIFIED', hosp.id, `Verified resources at ${hosp.shortName}.`);
      res.json(hosp);
    },
  );

  // ===================== ROUTES & ROAD CLOSURES =====================
  app.get('/api/routes/closures', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.roadClosures ?? []);
  });

  app.post(
    '/api/routes/closures',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const b = req.body ?? {};
      const gps = validateGpsCoordinates(b.lat, b.lng);
      if (!gps.valid) return res.status(400).json({ error: gps.reason || 'Valid coordinates required.' });
      const closure: RoadClosure = {
        id: `cls-${Date.now().toString(36)}`,
        label: String(b.label || 'Road Closure').slice(0, 100),
        lat: gps.lat,
        lng: gps.lng,
        radiusMeters: Math.max(100, Math.min(2000, Number(b.radiusMeters || 350))),
        reason: String(b.reason || 'Temporary obstruction / emergency diversion').slice(0, 200),
        active: true,
        createdAt: new Date().toISOString(),
        createdBy: actor.displayName,
      };
      store.db.snapshot.roadClosures = [closure, ...(store.db.snapshot.roadClosures ?? [])].slice(0, 30);
      store.schedulePersist();
      broadcast('closure:upsert', closure);
      appendAudit(actor.displayName, actor.role, actor.uid, 'ROAD_CLOSURE_ADDED', closure.id, `Added road closure at ${closure.label}.`);
      res.status(201).json(closure);
    },
  );

  app.delete(
    '/api/routes/closures/:id',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const prev = store.db.snapshot.roadClosures ?? [];
      store.db.snapshot.roadClosures = prev.filter((c) => c.id !== req.params.id);
      store.schedulePersist();
      broadcast('closure:delete', { id: req.params.id });
      res.json({ ok: true });
    },
  );

  app.post('/api/routes/optimize', requireAuth, async (req, res) => {
    const { from, to, corridorName, avoidHazards } = req.body ?? {};
    if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) {
      return res.status(400).json({ error: 'from and to [lat, lng] arrays are required.' });
    }
    const result = await computeRouteWithFallback(
      [Number(from[0]), Number(from[1])],
      [Number(to[0]), Number(to[1])],
      String(corridorName || 'Urban Corridor'),
      avoidHazards !== false,
    );
    res.json(result);
  });

  app.post(
    '/api/routes/select',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const { incidentId, route, leg } = req.body ?? {};
      const inc = store.db.snapshot.incidents.find((i) => i.id === incidentId);
      if (!inc) return res.status(404).json({ error: 'Incident not found.' });
      if (!route || !Array.isArray(route.coordinates) || route.coordinates.length < 2) {
        return res.status(400).json({ error: 'Valid route option with coordinates is required.' });
      }
      const routeOpt = route as RouteOption;
      if (leg === 'hospital') {
        inc.hospitalRoute = routeOpt;
      } else {
        inc.activeRoute = routeOpt;
        inc.selectedRouteId = routeOpt.id;
        if (inc.assignedAmbulanceId) {
          const amb = store.db.snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
          if (amb) {
            amb.activeRoute = routeOpt.coordinates;
            amb.routeProgress = 0.02;
            broadcast('ambulance:update', amb);
          }
        }
      }
      inc.updatedAt = new Date().toISOString();
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}-rt`,
        timestamp: inc.updatedAt,
        actor: actor.displayName,
        stage: 'Route Selected',
        detail: `Selected ${routeOpt.label} (${routeOpt.distanceKm} km, ETA ${routeOpt.etaMinutes} min).`,
      });
      store.schedulePersist();
      broadcast('incident:upsert', inc);
      appendAudit(actor.displayName, actor.role, actor.uid, 'ROUTE_SELECTED', inc.id, `Applied ${routeOpt.label} (${routeOpt.distanceKm} km).`);
      res.json(inc);
    },
  );

  // ===================== SHARED NOTIFICATIONS =====================
  app.get('/api/notifications', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.notifications);
  });

  app.get('/api/notifications/providers', requireAuth, (_req, res) => {
    res.json(notifications.getProviderStatuses());
  });

  app.post('/api/notifications/read-all', requireAuth, (_req, res) => {
    store.db.snapshot.notifications = store.db.snapshot.notifications.map((n) => ({ ...n, read: true }));
    store.schedulePersist();
    broadcast('notifications:read-all', { ok: true });
    res.json({ ok: true });
  });

  app.post(
    '/api/notifications/retry',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    async (_req, res) => {
      const stats = await notifications.retryPending();
      res.json(stats);
    },
  );

  // ===================== RESPONDERS =====================
  app.get('/api/responders', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.responders);
  });

  app.post(
    '/api/responders',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'First Responder'], recordDenied),
    (req, res) => {
      const b = req.body ?? {};
      const r: FirstResponder = {
        id: `resp-${Date.now().toString(36)}`,
        name: String(b.name || 'Volunteer Responder').slice(0, 100),
        qualification: String(b.qualification || 'First Aid Trained').slice(0, 120),
        certifications: Array.isArray(b.certifications) ? b.certifications.slice(0, 8) : ['First Aid', 'CPR/AED'],
        lat: Number(b.lat || 11.0168),
        lng: Number(b.lng || 76.9685),
        area: String(b.area || 'Coimbatore Central').slice(0, 80),
        available: true,
        responseStatus: 'Standby',
        completedAssists: 0,
        isSimulated: true,
      };
      store.db.snapshot.responders = [r, ...store.db.snapshot.responders];
      store.schedulePersist();
      broadcast('responder:update', r);
      res.status(201).json(r);
    },
  );

  app.post(
    '/api/responders/:id/availability',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'First Responder'], recordDenied),
    (req, res) => {
      const r = store.db.snapshot.responders.find((x) => x.id === req.params.id);
      if (!r) return res.status(404).json({ error: 'Responder not found' });
      r.available = Boolean(req.body?.available);
      if (!r.available) {
        r.responseStatus = 'Standby';
        r.assignedIncidentId = undefined;
      }
      store.schedulePersist();
      broadcast('responder:update', r);
      res.json(r);
    },
  );

  app.post(
    '/api/responders/:id/respond',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator', 'First Responder'], recordDenied),
    (req, res) => {
      const r = store.db.snapshot.responders.find((x) => x.id === req.params.id);
      if (!r) return res.status(404).json({ error: 'Responder not found' });
      const status = req.body?.status as FirstResponder['responseStatus'];
      if (!['Notified', 'Accepted', 'Declined', 'On Scene', 'Standby'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status' });
      }
      r.responseStatus = status;
      r.assignedIncidentId = status === 'Declined' || status === 'Standby' ? undefined : req.body?.incidentId;
      if (status === 'On Scene') r.completedAssists += 1;
      store.schedulePersist();
      broadcast('responder:update', r);
      res.json(r);
    },
  );

  // ===================== HAZARDS =====================
  app.post(
    '/api/hazards/broadcast',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const { incidentId, radiusMeters, ledMessage } = req.body ?? {};
      const inc = store.db.snapshot.incidents.find((i) => i.id === incidentId);
      if (!inc) return res.status(404).json({ error: 'Incident not found' });
      const hazard: HazardZone = {
        id: `haz-${inc.id.replace(/\D/g, '') || Date.now().toString(36)}`,
        incidentId: inc.id,
        locationName: inc.locationName,
        lat: inc.lat,
        lng: inc.lng,
        radiusMeters: Math.max(100, Math.min(1000, Number(radiusMeters || 300))),
        severity: inc.priority,
        active: true,
        ledMessage: String(ledMessage || `WARNING: Accident reported ahead at ${inc.locationName}.`).slice(0, 220),
        nearbyVehiclesCount: 16 + Math.floor(Math.random() * 28),
        createdAt: new Date().toISOString(),
        isSimulated: true,
      };
      store.db.snapshot.hazards = [hazard, ...store.db.snapshot.hazards.filter((h) => h.incidentId !== inc.id)];
      store.schedulePersist();
      broadcast('hazard:upsert', hazard);
      res.json(hazard);
    },
  );

  // ===================== DIGITAL TWIN =====================
  app.post(
    '/api/simulation/start',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const b = req.body ?? {};
      simulationActive = true;
      const result: DigitalTwinScenarioResult = runDigitalTwinComparison({
        scenarioName: String(b.scenarioName || 'Corridor Multi-Incident Test').slice(0, 100),
        incidentCount: Math.max(1, Math.min(8, Number(b.incidentCount || 2))),
        severity: (['Critical', 'High', 'Moderate', 'Low'].includes(b.severity) ? b.severity : 'Critical') as IncidentPriority,
        trafficLevel: (['Light', 'Moderate', 'Heavy', 'Gridlock'].includes(b.trafficLevel) ? b.trafficLevel : 'Heavy') as DigitalTwinScenarioResult['trafficLevel'],
        networkOutage: Boolean(b.networkOutage),
        ambulanceBreakdown: Boolean(b.ambulanceBreakdown),
        hospitalRejection: Boolean(b.hospitalRejection),
        ambulances: store.db.snapshot.ambulances,
        hospitals: store.db.snapshot.hospitals,
      });
      store.db.simulationResults = [result, ...store.db.simulationResults].slice(0, 20);
      store.schedulePersist();
      broadcast('simulation:result', result);
      appendAudit(actor.displayName, actor.role, actor.uid, 'DIGITAL_TWIN_RUN', result.id, `Executed scenario "${result.scenarioName}".`);
      res.json(result);
    },
  );

  app.post('/api/simulation/stop', requireAuth, (_req, res) => {
    simulationActive = false;
    res.json({ simulationActive });
  });

  app.get('/api/simulation/results', requireAuth, (_req, res) => {
    res.json(store.db.simulationResults);
  });

  // ===================== ANALYTICS & ML EVALUATION =====================
  app.get('/api/analytics/overview', requireAuth, (_req, res) => {
    const snap = store.db.snapshot;
    const active = snap.incidents.filter((i) => !['Resolved', 'False Alarm'].includes(i.status));
    const avgResponseMin = snap.hotspots.reduce((acc, h) => acc + h.avgResponseMin, 0) / Math.max(1, snap.hotspots.length);
    res.json({
      totalActiveIncidents: active.length,
      criticalIncidents: active.filter((i) => i.priority === 'Critical').length,
      ambulancesAvailable: snap.ambulances.filter((a) => a.status === 'Available').length,
      ambulancesOnMission: snap.ambulances.filter((a) => !['Available', 'Unavailable'].includes(a.status)).length,
      hospitalsAccepting: snap.hospitals.filter((h) => h.acceptanceStatus === 'Accepting').length,
      avgResponseMin: Number(avgResponseMin.toFixed(1)),
    });
  });

  app.get('/api/analytics/hotspots', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.hotspots);
  });

  app.get('/api/analytics/model-eval', requireAuth, (_req, res) => {
    res.json({
      ruleBased: evaluateBaselineAccidentModel(undefined, {
        g: store.db.snapshot.settings.impactThresholdG,
        gyro: store.db.snapshot.settings.gyroThresholdDps,
      }),
      trainableBaseline: evaluateBaselineAccidentModel(),
      logisticRegression: mlRegistry.getActive(),
    });
  });

  // ===================== ML PIPELINE (GENUINE LOGISTIC REGRESSION) =====================
  app.get('/api/ml/models', requireAuth, (_req, res) => {
    res.json({
      active: mlRegistry.getActive(),
      versions: mlRegistry.list(),
    });
  });

  app.post(
    '/api/ml/train',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const model = mlRegistry.retrain(store.db.snapshot.incidents);
      appendAudit(
        actor.displayName,
        actor.role,
        actor.uid,
        'ML_MODEL_RETRAINED',
        model.modelVersion,
        `Trained ${model.modelVersion} (${model.datasetOrigin}, test F1=${model.testMetrics.f1Score}).`,
      );
      log('info', 'ml.model_trained', { version: model.modelVersion, origin: model.datasetOrigin, testF1: model.testMetrics.f1Score });
      res.status(201).json(model);
    },
  );

  app.post('/api/ml/predict', requireAuth, (req, res) => {
    const b = req.body ?? {};
    const sample = {
      filteredMagnitudeG: Number(b.filteredMagnitudeG ?? 0),
      peakGyroDps: Number(b.peakGyroDps ?? 0),
      speedKmh: Number(b.speedKmh ?? 0),
      accelX: Number(b.accelX ?? b.filteredMagnitudeG ?? 0),
      accelY: Number(b.accelY ?? 0),
    };
    if (Object.values(sample).some((v) => !Number.isFinite(v))) {
      return res.status(400).json({ error: 'All numeric telemetry features must be finite numbers.' });
    }
    res.json(predictWithModel(mlRegistry.getActive(), sample));
  });

  app.get('/api/ml/hotspots', requireAuth, (_req, res) => {
    res.json(computeHotspotTrends(store.db.snapshot.incidents));
  });

  // ===================== ADMIN USER ROLE MANAGEMENT & OPS =====================
  app.get(
    '/api/admin/system-health',
    requireAuth,
    requireRoles(['Super Administrator'], recordDenied),
    (_req, res) => {
      res.json({
        env: evaluateEnvironment(),
        store: store.getStats(),
        rateLimiter: rateLimiter.getStats(),
        jobQueue: jobQueue.getStats(),
        mqtt: mqttService.getStatus(),
        traffic: trafficService.getStatus(),
        notificationProviders: notifications.getProviderStatuses(),
        activeMlModel: mlRegistry.getActive().modelVersion,
      });
    },
  );

  app.get(
    '/api/admin/backup',
    requireAuth,
    requireRoles(['Super Administrator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const envelope = store.createBackupEnvelope();
      appendAudit(actor.displayName, actor.role, actor.uid, 'BACKUP_EXPORTED', 'store', `Exported checksummed backup (${envelope.checksumSha256.slice(0, 12)}).`);
      res.json(envelope);
    },
  );

  app.post(
    '/api/admin/restore',
    requireAuth,
    requireRoles(['Super Administrator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const result = store.restoreFromEnvelope(req.body ?? {});
      if (!result.ok) {
        return res.status(400).json({ error: result.error || 'Invalid backup payload.' });
      }
      broadcast('state:init', store.db.snapshot);
      appendAudit(
        actor.displayName,
        actor.role,
        actor.uid,
        'BACKUP_RESTORED',
        'store',
        `Restored verified backup (${result.restoredIncidents ?? 0} incidents).`,
      );
      res.json(result);
    },
  );

  app.get(
    '/api/admin/users',
    requireAuth,
    requireRoles(['Super Administrator'], recordDenied),
    (_req, res) => {
      res.json(Object.values(store.db.userRoles));
    },
  );

  app.patch(
    '/api/admin/users/:uid/role',
    requireAuth,
    requireRoles(['Super Administrator'], recordDenied),
    (req, res) => {
      const actor = req.actor!;
      const targetUid = req.params.uid;
      const role = req.body?.role as UserRole;
      if (!VALID_ROLES.includes(role)) {
        return res.status(400).json({ error: 'Invalid role specified.' });
      }
      const existing = store.db.userRoles[targetUid];
      if (!existing) {
        return res.status(404).json({ error: 'User role record not found.' });
      }
      existing.role = role;
      existing.updatedAt = new Date().toISOString();
      existing.updatedBy = actor.displayName;
      store.schedulePersist();
      appendAudit(actor.displayName, actor.role, actor.uid, 'USER_ROLE_UPDATED', targetUid, `Assigned ${role} to ${existing.email || targetUid}.`);
      res.json(existing);
    },
  );

  // ===================== SETTINGS & RESET =====================
  app.patch(
    '/api/settings',
    requireAuth,
    requireRoles(['Super Administrator', 'Emergency Coordinator'], recordDenied),
    (req, res) => {
      const b = req.body ?? {};
      const s = store.db.snapshot.settings;
      store.db.snapshot.settings = {
        ...s,
        verificationCountdownSec: Math.max(5, Math.min(60, Number(b.verificationCountdownSec ?? s.verificationCountdownSec))),
        impactThresholdG: Math.max(1.5, Math.min(12, Number(b.impactThresholdG ?? s.impactThresholdG))),
        gyroThresholdDps: Math.max(40, Math.min(600, Number(b.gyroThresholdDps ?? s.gyroThresholdDps))),
        trafficMultiplier: Math.max(0.8, Math.min(2.2, Number(b.trafficMultiplier ?? s.trafficMultiplier))),
        osrmEnabled: typeof b.osrmEnabled === 'boolean' ? b.osrmEnabled : s.osrmEnabled,
        connectivityOnline: typeof b.connectivityOnline === 'boolean' ? b.connectivityOnline : s.connectivityOnline,
        dispatchWeights: b.dispatchWeights
          ? {
              eta: Math.max(10, Number(b.dispatchWeights.eta ?? s.dispatchWeights.eta)),
              equipment: Math.max(10, Number(b.dispatchWeights.equipment ?? s.dispatchWeights.equipment)),
              crew: Math.max(10, Number(b.dispatchWeights.crew ?? s.dispatchWeights.crew)),
            }
          : s.dispatchWeights,
      };
      store.schedulePersist();
      broadcast('settings:update', store.db.snapshot.settings);
      res.json(store.db.snapshot.settings);
    },
  );

  app.post(
    '/api/reset-demo',
    requireAuth,
    requireRoles(['Super Administrator'], recordDenied),
    (req, res) => {
      store.reset();
      simulationActive = false;
      appendAudit(req.actor!.displayName, req.actor!.role, req.actor!.uid, 'SYSTEM_DEMO_RESET', 'system', 'Reset durable store to seeded baseline.');
      broadcast('state:init', store.db.snapshot);
      res.json({ ok: true });
    },
  );

  // Always return JSON for /api/* errors (e.g. malformed JSON or >1 MB payloads) instead of HTML.
  app.use((err: unknown, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (!req.path.startsWith('/api/')) {
      return next(err);
    }
    const e = err as { type?: string; status?: number; message?: string };
    if (e?.type === 'entity.too.large' || e?.status === 413) {
      return res.status(413).json({ error: 'Request payload too large. Try removing or reducing the attached photo.' });
    }
    if (e?.type === 'entity.parse.failed' || e?.status === 400) {
      return res.status(400).json({ error: 'Invalid JSON request payload.' });
    }
    log('error', 'api.unhandled_error', { path: req.path, message: e?.message || String(err) });
    return res.status(500).json({ error: 'Internal server error.' });
  });

  const close = async () => {
    if (ticker) clearInterval(ticker);
    mqttService.stop();
    store.persistNow();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { app, server, store, wss, mqttService, close };
}
