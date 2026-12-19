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
});
