import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createRapidResQApp } from '../server/createApp.ts';
import type { TokenVerifier } from '../server/auth.ts';
import { BOOTSTRAP_ADMIN_EMAIL } from '../server/auth.ts';

const MOCK_USERS: Record<
  string,
  { uid: string; email: string; name: string; email_verified: boolean }
> = {
  'tok-admin': {
    uid: 'uid-admin',
    email: BOOTSTRAP_ADMIN_EMAIL,
    name: 'Test Super Admin',
    email_verified: true,
  },
  'tok-coord': {
    uid: 'uid-coord',
    email: 'coord@rapidresqx.test',
    name: 'Test Coordinator',
    email_verified: true,
  },
  'tok-amb': {
    uid: 'uid-amb',
    email: 'amb@rapidresqx.test',
    name: 'Test Ambulance Operator',
    email_verified: true,
  },
  'tok-hosp': {
    uid: 'uid-hosp',
    email: 'hosp@rapidresqx.test',
    name: 'Test Hospital Admin',
    email_verified: true,
  },
  'tok-resp': {
    uid: 'uid-resp',
    email: 'resp@rapidresqx.test',
    name: 'Test First Responder',
    email_verified: true,
  },
  'tok-veh-1': {
    uid: 'uid-veh-1',
    email: 'veh1@rapidresqx.test',
    name: 'Vehicle Owner 1',
    email_verified: true,
  },
  'tok-veh-2': {
    uid: 'uid-veh-2',
    email: 'veh2@rapidresqx.test',
    name: 'Vehicle Owner 2',
    email_verified: true,
  },
};

const mockVerifier: TokenVerifier = async (token: string) => {
  const user = MOCK_USERS[token];
  if (!user) throw new Error('Invalid or expired token');
  return user;
};

describe('RapidResQ X API Security, RBAC, WebSocket Auth, Persistence & E2E Flow', () => {
  let tmpDir = '';
  let storePath = '';
  let baseUrl = '';
  let wsUrl = '';
  let appHandle: ReturnType<typeof createRapidResQApp>;

  async function api(
    method: string,
    route: string,
    token?: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ) {
    const headers: Record<string, string> = { ...extraHeaders };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${baseUrl}${route}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = { raw: text };
    }
    return { status: res.status, json };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rrx-test-'));
    storePath = path.join(tmpDir, 'store.json');
    process.env.DEVICE_INGEST_KEY = 'test-esp32-key-xyz';

    appHandle = createRapidResQApp({
      storePath,
      tokenVerifier: mockVerifier,
      enableTicker: false,
      enableMqtt: false,
    });

    await new Promise<void>((resolve) => {
      appHandle.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = appHandle.server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;
    wsUrl = `ws://127.0.0.1:${addr.port}/ws`;

    // Bootstrap roles via server admin endpoints
    const meAdmin = await api('GET', '/api/auth/me', 'tok-admin');
    assert.equal(meAdmin.status, 200);
    assert.equal(meAdmin.json.role, 'Super Administrator');

    // Trigger registration of non-admin test accounts (must default to least-privilege Vehicle User)
    for (const tok of ['tok-coord', 'tok-amb', 'tok-hosp', 'tok-resp', 'tok-veh-1', 'tok-veh-2']) {
      const me = await api('GET', '/api/auth/me', tok);
      assert.equal(me.status, 200);
      assert.equal(me.json.role, 'Vehicle User');
    }

    // Assign proper server roles strictly as Super Administrator
    const roleAssignments: Array<[string, string]> = [
      ['uid-coord', 'Emergency Coordinator'],
      ['uid-amb', 'Ambulance Operator'],
      ['uid-hosp', 'Hospital Administrator'],
      ['uid-resp', 'First Responder'],
    ];
    for (const [uid, role] of roleAssignments) {
      const r = await api('PATCH', `/api/admin/users/${uid}/role`, 'tok-admin', { role });
      assert.equal(r.status, 200);
      assert.equal(r.json.role, role);
    }
  });

  after(async () => {
    delete process.env.DEVICE_INGEST_KEY;
    if (appHandle) await appHandle.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('rejects unauthenticated, invalid, and expired tokens with HTTP 401', async () => {
    for (const [method, route] of [
      ['GET', '/api/state'],
      ['GET', '/api/incidents'],
      ['POST', '/api/dispatch/confirm'],
      ['GET', '/api/admin/users'],
    ] as const) {
      assert.equal((await api(method, route)).status, 401);
      assert.equal((await api(method, route, 'invalid-expired-token')).status, 401);
    }

    // Public health and honest MQTT status endpoints remain accessible
    const health = await api('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.authEnforced, true);
    assert.equal(health.json.mqtt.connected, false);
  });

  it('rejects unauthenticated WebSocket upgrades and allows verified tokens', async () => {
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.on('unexpected-response', (_req, res) => {
        assert.equal(res.statusCode, 401);
        resolve();
      });
      ws.on('open', () => {
        ws.close();
        reject(new Error('Unauthenticated WebSocket must not open'));
      });
      ws.on('error', () => resolve());
    });

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(`${wsUrl}?token=tok-coord`);
      const timer = setTimeout(() => {
        ws.close();
        reject(new Error('Timed out waiting for state:init'));
      }, 3000);
      ws.on('message', (data) => {
        clearTimeout(timer);
        const parsed = JSON.parse(data.toString());
        assert.equal(parsed.type, 'state:init');
        ws.close();
        resolve();
      });
      ws.on('error', (err) => {
        clearTimeout(timer);
        reject(err);
      });
    });
  });

  it('accepts hardware telemetry via valid x-device-key and rejects wrong keys', async () => {
    const bad = await api('POST', '/api/sensors/telemetry', undefined, { deviceId: 'ESP32-CB-01' }, { 'x-device-key': 'wrong' });
    assert.equal(bad.status, 401);

    const ok = await api(
      'POST',
      '/api/sensors/telemetry',
      undefined,
      {
        deviceId: 'ESP32-CB-01',
        accelX: -6.4,
        accelY: 1.0,
        accelZ: 1.1,
        gyroX: 40,
        gyroY: 30,
        gyroZ: 20,
        speedKmh: 76,
        lat: 11.0235,
        lng: 77.0012,
      },
      { 'x-device-key': 'test-esp32-key-xyz' },
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.json.triggerCandidate, true);
  });

  it('enforces server-side RBAC on restricted operations and executes full E2E incident workflow', async () => {
    // Vehicle User 1 creates an incident with idempotency key
    const created = await api('POST', '/api/incidents', 'tok-veh-1', {
      clientEventId: 'evt-dedup-001',
      title: 'Test corridor collision',
      locationName: 'Avinashi Road Junction',
      corridor: 'Avinashi Road',
      lat: 11.0235,
      lng: 77.0012,
      vehicleCount: 2,
      sensorEvidence: { peakG: 6.4, peakGyroDps: 95, speedKmh: 76 },
    });
    assert.equal(created.status, 201);
    assert.equal(created.json.ownerId, 'uid-veh-1');
    assert.equal(created.json.status, 'Pending Verification');
    const incidentId: string = created.json.id;

    // Duplicate retry must be deduplicated cleanly
    const dup = await api('POST', '/api/incidents', 'tok-veh-1', {
      clientEventId: 'evt-dedup-001',
      title: 'Duplicate retry',
      lat: 11.0235,
      lng: 77.0012,
    });
    assert.equal(dup.status, 200);
    assert.equal(dup.json.duplicate, true);

    // Vehicle User 2 cannot read or cancel Vehicle User 1's incident
    assert.equal((await api('GET', `/api/incidents/${incidentId}`, 'tok-veh-2')).status, 403);
    assert.equal((await api('POST', `/api/incidents/${incidentId}/verify`, 'tok-veh-2', { action: 'cancel' })).status, 403);
    // Vehicle User 1 cannot self-confirm
    assert.equal((await api('POST', `/api/incidents/${incidentId}/verify`, 'tok-veh-1', { action: 'confirm' })).status, 403);

    // Coordinator verifies incident
    const verified = await api('POST', `/api/incidents/${incidentId}/verify`, 'tok-coord', {
      action: 'confirm',
      priority: 'Critical',
    });
    assert.equal(verified.status, 200);
    assert.equal(verified.json.verificationStatus, 'Verified');
    assert.equal(verified.json.priority, 'Critical');

    // Recommend joint ambulance-hospital-route options
    const rec = await api('POST', '/api/dispatch/recommend', 'tok-coord', { incidentId });
    assert.equal(rec.status, 200);
    assert.ok(Array.isArray(rec.json.jointOptions) && rec.json.jointOptions.length > 0);
    const best = rec.json.jointOptions[0];

    // RBAC checks: Ambulance Operator & Hospital Admin cannot approve dispatch; Coordinator cannot call admin endpoints
    assert.equal(
      (await api('POST', '/api/dispatch/confirm', 'tok-amb', { incidentId, ambulanceId: best.ambulanceId, hospitalId: best.hospitalId })).status,
      403,
    );
    assert.equal(
      (await api('POST', '/api/dispatch/confirm', 'tok-hosp', { incidentId, ambulanceId: best.ambulanceId, hospitalId: best.hospitalId })).status,
      403,
    );
    assert.equal((await api('GET', '/api/admin/users', 'tok-coord')).status, 403);
    assert.equal((await api('POST', '/api/reset-demo', 'tok-coord')).status, 403);

    // Coordinator approves dispatch
    const dispatched = await api('POST', '/api/dispatch/confirm', 'tok-coord', {
      incidentId,
      ambulanceId: best.ambulanceId,
      hospitalId: best.hospitalId,
    });
    assert.equal(dispatched.status, 200);
    assert.equal(dispatched.json.incident.status, 'En Route');

    // Hospital Admin accepts incoming case
    const hospResp = await api('POST', `/api/hospitals/${best.hospitalId}/response`, 'tok-hosp', {
      incidentId,
      status: 'Accepted',
      note: 'Trauma bay ready.',
    });
    assert.equal(hospResp.status, 200);
    assert.equal(hospResp.json.hospitalResponse.status, 'Accepted');

    // Ambulance Operator cannot override priority, but can progress mission to Resolved
    assert.equal(
      (await api('PATCH', `/api/incidents/${incidentId}/status`, 'tok-amb', { priority: 'Low' })).status,
      403,
    );
    const resolved = await api('PATCH', `/api/incidents/${incidentId}/status`, 'tok-amb', {
      status: 'Resolved',
      note: 'Handover completed.',
    });
    assert.equal(resolved.status, 200);
    assert.equal(resolved.json.status, 'Resolved');

    // Model eval endpoint returns honest metrics
    const evalRes = await api('GET', '/api/analytics/model-eval', 'tok-coord');
    assert.equal(evalRes.status, 200);
    assert.equal(evalRes.json.ruleBased.modelType, 'Rule-Based Engine');
    assert.equal(evalRes.json.trainableBaseline.modelType, 'Trainable Baseline (Logistic Threshold)');
  });

  it('persists operational incidents, roles, and audit logs across server restart', async () => {
    const markerEventId = 'evt-persist-check-99';
    const created = await api('POST', '/api/incidents', 'tok-coord', {
      clientEventId: markerEventId,
      title: 'Persistence Verification Incident',
      locationName: 'Gandhipuram Flyover',
      corridor: 'Gandhipuram',
      lat: 11.0183,
      lng: 76.9685,
      vehicleCount: 1,
    });
    assert.equal(created.status, 201);
    const savedId = created.json.id;

    // Close first instance cleanly (flushes atomic JSON store)
    await appHandle.close();

    // Start second instance reading from the exact same storePath
    appHandle = createRapidResQApp({
      storePath,
      tokenVerifier: mockVerifier,
      enableTicker: false,
      enableMqtt: false,
    });
    await new Promise<void>((resolve) => {
      appHandle.server.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = appHandle.server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    const fetched = await api('GET', `/api/incidents/${savedId}`, 'tok-coord');
    assert.equal(fetched.status, 200);
    assert.equal(fetched.json.title, 'Persistence Verification Incident');

    // Verify duplicate ID protection also persisted across restart
    const dupAfterRestart = await api('POST', '/api/incidents', 'tok-coord', {
      clientEventId: markerEventId,
      title: 'Should be deduped',
      lat: 11.0183,
      lng: 76.9685,
    });
    assert.equal(dupAfterRestart.status, 200);
    assert.equal(dupAfterRestart.json.duplicate, true);
  });

  it('supports public Citizen SOS submission, duplicate detection, non-PII tracking, and cancellation request', async () => {
    // Reject invalid photo MIME type
    const badPhoto = await api('POST', '/api/citizen/sos', undefined, {
      lat: 11.0412,
      lng: 76.9951,
      accidentType: 'Vehicle Collision',
      photoDataUrl: 'data:text/html;base64,PHNjcmlwdD4=',
    });
    assert.equal(badPhoto.status, 400);

    // First valid SOS enters Pending Verification
    const first = await api('POST', '/api/citizen/sos', undefined, {
      lat: 11.0412,
      lng: 76.9951,
      locationName: 'Peelamedu Outer Ring',
      accidentType: 'Two-Wheeler Crash',
      description: 'Rider conscious but bleeding near median.',
      reporterName: 'Arjun Citizen',
      reporterPhone: '+91-98400-12345',
      locationSource: 'GPS',
    });
    assert.equal(first.status, 201);
    assert.equal(first.json.status, 'Pending Verification');
    assert.equal(first.json.duplicateDetected, false);
    const trackingCode: string = first.json.trackingCode;
    assert.match(trackingCode, /^RRX-/);

    // Second nearby SOS within 350 m must flag duplicate
    const second = await api('POST', '/api/citizen/sos', undefined, {
      lat: 11.0415,
      lng: 76.9953,
      locationName: 'Peelamedu Outer Ring',
      accidentType: 'Two-Wheeler Crash',
    });
    assert.equal(second.status, 201);
    assert.equal(second.json.duplicateDetected, true);
    assert.equal(second.json.duplicateOfIncidentId, first.json.id);

    // Public tracking lookup MUST omit reporter PII
    const tracked = await api('GET', `/api/citizen/sos/${trackingCode}`);
    assert.equal(tracked.status, 200);
    assert.equal(tracked.json.id, first.json.id);
    assert.equal(tracked.json.reporterPhone, undefined);
    assert.equal(tracked.json.reporterName, undefined);
    assert.equal(tracked.json.cancellationRequested, false);

    // Public cancellation request records intent without auto-dismissing
    const cancelRes = await api('POST', `/api/citizen/sos/${trackingCode}/cancel`, undefined, {
      reason: 'Minor scrape, no injury.',
    });
    assert.equal(cancelRes.status, 200);
    const trackedAfter = await api('GET', `/api/citizen/sos/${trackingCode}`);
    assert.equal(trackedAfter.status, 200);
    assert.equal(trackedAfter.json.cancellationRequested, true);
    assert.equal(trackedAfter.json.status, 'Pending Verification');
  });

  it('exposes ESP32 contract, records heartbeats, and drops duplicate telemetry eventIds', async () => {
    const contract = await api('GET', '/api/sensors/contract');
    assert.equal(contract.status, 200);
    assert.equal(contract.json.protocolVersion, '1.0');
    assert.equal(contract.json.httpsEndpoints.heartbeat.path, '/api/sensors/heartbeat');

    // Heartbeat requires device key or auth
    const hbUnauth = await api('POST', '/api/sensors/heartbeat', undefined, { deviceId: 'ESP32-CB-01' });
    assert.equal(hbUnauth.status, 401);

    const hbOk = await api(
      'POST',
      '/api/sensors/heartbeat',
      undefined,
      { deviceId: 'ESP32-CB-01', batteryPct: 82, gsmSignalPct: 71, gpsFix: true },
      { 'x-device-key': 'test-esp32-key-xyz' },
    );
    assert.equal(hbOk.status, 200);
    assert.equal(hbOk.json.ok, true);
    assert.equal(hbOk.json.registered, true);
    assert.ok(hbOk.json.ackId);

    // Telemetry deduplication by eventId
    const payload = {
      deviceId: 'ESP32-CB-01',
      eventId: 'evt-iot-dedup-77',
      accelX: -6.2,
      accelY: 0.9,
      accelZ: 1.0,
      gyroX: 45,
      gyroY: 32,
      gyroZ: 18,
      speedKmh: 64,
      lat: 11.0235,
      lng: 77.0012,
    };
    const firstTel = await api('POST', '/api/sensors/telemetry', undefined, payload, {
      'x-device-key': 'test-esp32-key-xyz',
    });
    assert.equal(firstTel.status, 200);
    assert.equal(firstTel.json.duplicateDropped, false);
    assert.ok(firstTel.json.ackId);

    const dupTel = await api('POST', '/api/sensors/telemetry', undefined, payload, {
      'x-device-key': 'test-esp32-key-xyz',
    });
    assert.equal(dupTel.status, 200);
    assert.equal(dupTel.json.duplicateDropped, true);
    assert.equal(dupTel.json.triggerCandidate, false);
  });

  it('audits priority overrides with reason and handles ambulance breakdown reassignment under RBAC', async () => {
    const incRes = await api('POST', '/api/incidents', 'tok-coord', {
      title: 'Breakdown & Override Test Case',
      locationName: 'Trichy Road Flyover',
      corridor: 'Trichy Road',
      lat: 10.9985,
      lng: 76.9922,
      vehicleCount: 2,
    });
    assert.equal(incRes.status, 201);
    const incId: string = incRes.json.id;

    await api('POST', `/api/incidents/${incId}/verify`, 'tok-coord', {
      action: 'confirm',
      priority: 'High',
    });

    // Priority override with audit reason
    const overridden = await api('PATCH', `/api/incidents/${incId}/status`, 'tok-coord', {
      status: 'Confirmed',
      priority: 'Critical',
      priorityReason: 'Caller reported unconscious occupant.',
    });
    assert.equal(overridden.status, 200);
    assert.equal(overridden.json.priority, 'Critical');
    assert.equal(overridden.json.assessment.overrideReason, 'Caller reported unconscious occupant.');
    assert.ok(overridden.json.timeline.some((t: any) => t.stage === 'Priority Override'));

    // Dispatch best pair
    const rec = await api('POST', '/api/dispatch/recommend', 'tok-coord', { incidentId: incId });
    const best = rec.json.jointOptions[0];
    const disp = await api('POST', '/api/dispatch/confirm', 'tok-coord', {
      incidentId: incId,
      ambulanceId: best.ambulanceId,
      hospitalId: best.hospitalId,
    });
    assert.equal(disp.status, 200);

    // Vehicle User must be blocked from triggering breakdown reassignment
    const denied = await api('POST', '/api/dispatch/breakdown', 'tok-veh-1', {
      incidentId: incId,
      reason: 'Unauthorized call',
    });
    assert.equal(denied.status, 403);

    // Coordinator marks assigned ambulance broken down and receives alternate options
    const brk = await api('POST', '/api/dispatch/breakdown', 'tok-coord', {
      incidentId: incId,
      reason: 'Tire blowout near flyover ramp',
    });
    assert.equal(brk.status, 200);
    assert.equal(brk.json.failedAmbulance.status, 'Unavailable');
    assert.equal(brk.json.incident.status, 'Confirmed');
    assert.equal(brk.json.incident.assignedAmbulanceId, undefined);
    assert.ok(Array.isArray(brk.json.recommendedAlternatives) && brk.json.recommendedAlternatives.length > 0);
    assert.ok(brk.json.recommendedAlternatives.every((o: any) => o.ambulanceId !== best.ambulanceId));
  });

  it('serves ESP32 hardware guide, validates GPS, enforces calibration RBAC, and triggers disconnect watchdog', async () => {
    const guide = await api('GET', '/api/sensors/hardware-guide');
    assert.equal(guide.status, 200);
    assert.ok(Array.isArray(guide.json.wiring) && guide.json.wiring.length >= 4);
    assert.ok(guide.json.firmwareConfig?.OFFLINE_QUEUE_STORAGE);
    assert.ok(Array.isArray(guide.json.calibrationSteps) && guide.json.calibrationSteps.length >= 2);

    // Reject (0,0) null-island GPS fix
    const badGps = await api(
      'POST',
      '/api/sensors/telemetry',
      undefined,
      { deviceId: 'ESP32-CB-01', lat: 0, lng: 0, accelX: 0, accelY: 0, accelZ: 1 },
      { 'x-device-key': 'test-esp32-key-xyz' },
    );
    assert.equal(badGps.status, 400);

    // Accept valid GPS and verify timestampStatus field
    const okGps = await api(
      'POST',
      '/api/sensors/telemetry',
      undefined,
      {
        deviceId: 'ESP32-CB-01',
        lat: 11.0235,
        lng: 77.0012,
        accelX: 0.1,
        accelY: 0.1,
        accelZ: 1.0,
        gyroX: 0,
        gyroY: 0,
        gyroZ: 0,
        speedKmh: 20,
      },
      { 'x-device-key': 'test-esp32-key-xyz' },
    );
    assert.equal(okGps.status, 200);
    assert.equal(okGps.json.timestampStatus, 'server_fallback');

    // RBAC: unrelated Vehicle User cannot calibrate another device
    const deniedCal = await api('POST', '/api/sensors/devices/ESP32-CB-01/calibrate', 'tok-veh-2', {
      accelOffsetX: 0.2,
    });
    assert.equal(deniedCal.status, 403);

    // Coordinator persists calibration offsets
    const okCal = await api('POST', '/api/sensors/devices/ESP32-CB-01/calibrate', 'tok-coord', {
      accelOffsetX: 0.15,
      accelOffsetY: -0.05,
      accelOffsetZ: 0.02,
      gyroOffsetX: 1.2,
      gyroOffsetY: 0.4,
      gyroOffsetZ: -0.3,
    });
    assert.equal(okCal.status, 200);
    assert.equal(okCal.json.calibration.accelOffsetX, 0.15);
    assert.ok(okCal.json.calibration.calibratedAt);

    // Watchdog marks stale device Offline and heartbeat reconnects it
    const targetDev = appHandle.store.db.snapshot.devices.find((d) => d.id === 'ESP32-CB-01');
    assert.ok(targetDev);
    targetDev.lastSeenAt = new Date(Date.now() - 5 * 60_000).toISOString();
    targetDev.status = 'Online';
    targetDev.disconnectedAlertSent = false;

    const timeoutCheck = await api('POST', '/api/sensors/check-timeouts', 'tok-coord');
    assert.equal(timeoutCheck.status, 200);
    assert.ok(timeoutCheck.json.disconnected.some((d: any) => d.id === 'ESP32-CB-01'));
    assert.equal(targetDev.status, 'Offline');

    const hb = await api(
      'POST',
      '/api/sensors/heartbeat',
      undefined,
      { deviceId: 'ESP32-CB-01', batteryPct: 80, gpsFix: true },
      { 'x-device-key': 'test-esp32-key-xyz' },
    );
    assert.equal(hb.status, 200);
    assert.equal(hb.json.status, 'Online');
  });

  it('runs Phase 2 dispatch accept, hospital rejection rerouting, arrival alerts, road closures, and notification providers', async () => {
    const incRes = await api('POST', '/api/incidents', 'tok-coord', {
      title: 'Phase 2 Lifecycle Test',
      locationName: 'Peelamedu Flyover',
      corridor: 'Avinashi Road',
      lat: 11.025,
      lng: 77.005,
      vehicleCount: 2,
    });
    assert.equal(incRes.status, 201);
    const incId: string = incRes.json.id;

    await api('POST', `/api/incidents/${incId}/verify`, 'tok-coord', {
      action: 'confirm',
      priority: 'Critical',
    });

    const rec = await api('POST', '/api/dispatch/recommend', 'tok-coord', { incidentId: incId });
    const best = rec.json.jointOptions[0];
    const disp = await api('POST', '/api/dispatch/confirm', 'tok-coord', {
      incidentId: incId,
      ambulanceId: best.ambulanceId,
      hospitalId: best.hospitalId,
    });
    assert.equal(disp.status, 200);

    // Dispatch accept RBAC & success
    assert.equal((await api('POST', '/api/dispatch/accept', 'tok-veh-1', { incidentId: incId })).status, 403);
    const accepted = await api('POST', '/api/dispatch/accept', 'tok-amb', { incidentId: incId });
    assert.equal(accepted.status, 200);
    assert.ok(accepted.json.missionAcceptedAt);

    // Hospital rejection appends rejectedHospitalIds & returns eligible alternatives
    const rejected = await api('POST', `/api/hospitals/${best.hospitalId}/response`, 'tok-hosp', {
      incidentId: incId,
      status: 'Rejected',
      note: 'All trauma bays occupied.',
    });
    assert.equal(rejected.status, 200);
    assert.ok(rejected.json.rejectedHospitalIds.includes(best.hospitalId));
    assert.ok(Array.isArray(rejected.json.recommendedAlternatives) && rejected.json.recommendedAlternatives.length > 0);
    assert.ok(rejected.json.recommendedAlternatives.every((h: any) => h.hospitalId !== best.hospitalId && h.eligible));

    // Re-dispatching to the rejected hospital must return 409 Conflict
    const blockedRedispatch = await api('POST', '/api/dispatch/confirm', 'tok-coord', {
      incidentId: incId,
      ambulanceId: best.ambulanceId,
      hospitalId: best.hospitalId,
    });
    assert.equal(blockedRedispatch.status, 409);

    // Re-route to top alternative & notify arrival
    const altHospId = rejected.json.recommendedAlternatives[0].hospitalId;
    const notifyArr = await api('POST', `/api/hospitals/${altHospId}/notify-arrival`, 'tok-amb', {
      incidentId: incId,
      etaMinutes: 6,
    });
    assert.equal(notifyArr.status, 200);
    assert.ok(notifyArr.json.notifiedAt);

    // Road closure CRUD + hazard-aware optimize + route select
    const closure = await api('POST', '/api/routes/closures', 'tok-coord', {
      label: 'Avinashi Midpoint Closure',
      lat: 11.021,
      lng: 76.992,
      radiusMeters: 450,
      reason: 'Waterlogging obstruction',
    });
    assert.equal(closure.status, 201);
    const closureId = closure.json.id;

    const listClosures = await api('GET', '/api/routes/closures', 'tok-coord');
    assert.equal(listClosures.status, 200);
    assert.ok(listClosures.json.some((c: any) => c.id === closureId));

    const opt = await api('POST', '/api/routes/optimize', 'tok-coord', {
      from: [11.01, 76.95],
      to: [11.03, 77.01],
      corridorName: 'Avinashi Road',
      avoidHazards: true,
    });
    assert.equal(opt.status, 200);
    assert.ok(Array.isArray(opt.json.alternatives) && opt.json.alternatives.length >= 2);
    assert.equal(opt.json.trafficProvider, 'SIMULATED');

    const selected = await api('POST', '/api/routes/select', 'tok-coord', {
      incidentId: incId,
      route: opt.json.alternatives[0],
      leg: 'scene',
    });
    assert.equal(selected.status, 200);
    assert.equal(selected.json.selectedRouteId, opt.json.alternatives[0].id);

    const delClosure = await api('DELETE', `/api/routes/closures/${closureId}`, 'tok-coord');
    assert.equal(delClosure.status, 200);

    // Notification providers report honest LIVE vs UNAVAILABLE status & retry returns stats
    const providers = await api('GET', '/api/notifications/providers', 'tok-coord');
    assert.equal(providers.status, 200);
    const inApp = providers.json.find((p: any) => p.channel === 'in_app');
    const sms = providers.json.find((p: any) => p.channel === 'sms');
    assert.equal(inApp?.statusLabel, 'LIVE');
    assert.equal(sms?.statusLabel, 'UNAVAILABLE');

    const retry = await api('POST', '/api/notifications/retry', 'tok-coord');
    assert.equal(retry.status, 200);
    assert.equal(typeof retry.json.retried, 'number');
    assert.equal(typeof retry.json.delivered, 'number');
    assert.equal(typeof retry.json.unavailable, 'number');
  });
});
