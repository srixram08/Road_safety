import express from 'express';
import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import {
  assessIncidentPriority,
  buildLocalRoutes,
  evaluateBaselineAccidentModel,
  evaluateSensorReading,
  optimizeDispatchCombinations,
  rankAmbulances,
  rankHospitals,
  runDigitalTwinComparison,
  sampleRoutePosition,
} from '../src/lib/engines.ts';
import type {
  Ambulance,
  AmbulanceStatus,
  AuditLogEntry,
  DigitalTwinScenarioResult,
  FirstResponder,
  HazardZone,
  HospitalAcceptanceStatus,
  Incident,
  IncidentPriority,
  IncidentStatus,
  NotificationItem,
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
import { DurableStore } from './store.ts';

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

  function broadcast(type: string, payload: unknown) {
    const msg = JSON.stringify({ type, payload, ts: new Date().toISOString() });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  }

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
  ) {
    const item: NotificationItem = {
      id: `ntf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      timestamp: new Date().toISOString(),
      severity,
      title,
      message,
      incidentId,
      read: false,
    };
    store.db.snapshot.notifications = [item, ...store.db.snapshot.notifications].slice(0, 60);
    store.schedulePersist();
    broadcast('notification:push', item);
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
  ): Promise<{ fastest: RouteOption; alternative: RouteOption }> {
    const local = buildLocalRoutes(from, to, store.db.snapshot.settings.trafficMultiplier, corridorName);
    if (!store.db.snapshot.settings.osrmEnabled) {
      return local;
    }

    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 3000);
      const url = `https://router.project-osrm.org/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&alternatives=true`;
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return local;
      const data = (await res.json()) as {
        routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[];
      };
      const routes = data.routes ?? [];
      if (!routes.length) return local;

      const toLatLng = (coords: [number, number][]): [number, number][] =>
        coords.map(([lng, lat]) => [Number(lat.toFixed(6)), Number(lng.toFixed(6))]);

      const r0 = routes[0];
      const fastest: RouteOption = {
        id: `rt-osrm-${Date.now().toString(36)}`,
        label: 'Fastest Route',
        distanceKm: Number((r0.distance / 1000).toFixed(2)),
        etaMinutes: Math.max(
          2,
          Math.round((r0.duration / 60) * Math.max(0.85, store.db.snapshot.settings.trafficMultiplier * 0.92)),
        ),
        trafficStatus: 'OSRM Live Geometry',
        coordinates: toLatLng(r0.geometry.coordinates),
        source: 'OSRM',
        corridorName,
      };
      const r1 = routes[1];
      const alternative: RouteOption = r1
        ? {
            id: `rt-osrm-alt-${Date.now().toString(36)}`,
            label: 'Alternative Route',
            distanceKm: Number((r1.distance / 1000).toFixed(2)),
            etaMinutes: Math.max(
              3,
              Math.round((r1.duration / 60) * Math.max(0.85, store.db.snapshot.settings.trafficMultiplier * 0.92)),
            ),
            trafficStatus: 'OSRM Live Geometry',
            coordinates: toLatLng(r1.geometry.coordinates),
            source: 'OSRM',
            corridorName: `${corridorName} (Alt)`,
          }
        : local.alternative;
      return { fastest, alternative };
    } catch {
      return local;
    }
  }

  function processTelemetrySample(deviceId: string, body: Record<string, unknown>) {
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
      },
      thresholds,
    );

    store.db.telemetryHistory[deviceId] = [...history, evaluated.telemetry].slice(-40);
    if (device) {
      device.lastSeenAt = evaluated.telemetry.timestamp;
      device.lat = evaluated.telemetry.lat;
      device.lng = evaluated.telemetry.lng;
      device.status = evaluated.triggerCandidate ? 'Alert' : 'Online';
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
    res.json({
      ok: true,
      service: 'RapidResQ X API',
      authEnforced: true,
      persistentStore: true,
      activeClients: wss.clients.size,
      mqtt: mqttService.getStatus(),
    });
  });

  app.get('/api/mqtt/status', (_req, res) => {
    res.json(mqttService.getStatus());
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
        inc.priority = priority;
        inc.assessment.overriddenBy = actor.displayName;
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

  app.post('/api/sensors/telemetry', requireTelemetryAuth, (req, res) => {
    const b = req.body ?? {};
    const deviceId = String(b.deviceId || 'ESP32-CB-01').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    const evaluated = processTelemetrySample(deviceId, b);
    res.json(evaluated);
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
    const rejectedIds = inc.hospitalResponse?.status === 'Rejected' && inc.assignedHospitalId ? [inc.assignedHospitalId] : [];
    res.json({
      candidates: rankAmbulances(inc, store.db.snapshot.ambulances, store.db.snapshot.settings),
      hospitalMatches: rankHospitals(inc, store.db.snapshot.hospitals, store.db.snapshot.settings.trafficMultiplier),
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

      const routesToScene = await computeRouteWithFallback([amb.lat, amb.lng], [inc.lat, inc.lng], inc.corridor);
      const routesToHospital = await computeRouteWithFallback([inc.lat, inc.lng], [hosp.lat, hosp.lng], inc.corridor);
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
      pushNotification('info', `Dispatched · ${inc.id}`, `${amb.callsign} en route. ${hosp.shortName} notified.`, inc.id);
      appendAudit(actor.displayName, actor.role, actor.uid, isOverride ? 'DISPATCH_OVERRIDE' : 'DISPATCH_APPROVED', inc.id, `Assigned ${amb.callsign} → ${hosp.shortName}.`);
      res.json({ incident: inc, ambulance: amb, hospital: hosp });
    },
  );

  // ===================== HOSPITALS =====================
  app.get('/api/hospitals', requireAuth, (_req, res) => {
    res.json(store.db.snapshot.hospitals);
  });

  app.post('/api/hospitals/match', requireAuth, (req, res) => {
    const inc = store.db.snapshot.incidents.find((i) => i.id === req.body?.incidentId);
    if (!inc) return res.status(404).json({ error: 'Incident not found' });
    res.json(rankHospitals(inc, store.db.snapshot.hospitals, store.db.snapshot.settings.trafficMultiplier));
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
      inc.updatedAt = nowIso;
      inc.timeline.push({
        id: `tl-${Date.now().toString(36)}`,
        timestamp: nowIso,
        actor: `${hosp.shortName} (${actor.displayName})`,
        stage: `Hospital ${status}`,
        detail: inc.hospitalResponse.note,
      });

      store.schedulePersist();
      broadcast('incident:upsert', inc);
      pushNotification(status === 'Accepted' ? 'success' : status === 'Rejected' ? 'critical' : 'warning', `${hosp.shortName} · ${status}`, `${inc.id}: ${inc.hospitalResponse.note}`, inc.id);
      appendAudit(actor.displayName, actor.role, actor.uid, 'HOSPITAL_RESPONSE', inc.id, `${hosp.shortName} responded "${status}" for ${inc.id}.`);
      res.json(inc);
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
      if (b.edReadiness && ['Ready', 'Busy', 'Diversion'].includes(b.edReadiness)) hosp.edReadiness = b.edReadiness;
      if (b.acceptanceStatus && ['Accepting', 'Conditional', 'Closed'].includes(b.acceptanceStatus)) hosp.acceptanceStatus = b.acceptanceStatus;
      hosp.resourcesVerified = true;
      hosp.lastVerifiedAt = new Date().toISOString();

      store.schedulePersist();
      broadcast('hospital:update', hosp);
      appendAudit(actor.displayName, actor.role, actor.uid, 'HOSPITAL_RESOURCES_VERIFIED', hosp.id, `Verified resources at ${hosp.shortName}.`);
      res.json(hosp);
    },
  );

  // ===================== ROUTES =====================
  app.post('/api/routes/optimize', requireAuth, async (req, res) => {
    const { from, to, corridorName } = req.body ?? {};
    if (!Array.isArray(from) || !Array.isArray(to) || from.length !== 2 || to.length !== 2) {
      return res.status(400).json({ error: 'from and to [lat, lng] arrays are required.' });
    }
    const result = await computeRouteWithFallback(
      [Number(from[0]), Number(from[1])],
      [Number(to[0]), Number(to[1])],
      String(corridorName || 'Urban Corridor'),
    );
    res.json(result);
  });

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
    });
  });

  // ===================== ADMIN USER ROLE MANAGEMENT =====================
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

  const close = async () => {
    if (ticker) clearInterval(ticker);
    mqttService.stop();
    store.persistNow();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { app, server, store, wss, mqttService, close };
}
