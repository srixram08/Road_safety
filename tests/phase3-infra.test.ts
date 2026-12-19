import assert from 'node:assert/strict';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { after, before, describe, it } from 'node:test';
import { BOOTSTRAP_ADMIN_EMAIL, type TokenVerifier } from '../server/auth.ts';
import { createRapidResQApp } from '../server/createApp.ts';
import { isSafeExternalUrl } from '../server/envCheck.ts';
import { BoundedJobQueue } from '../server/jobQueue.ts';
import { SlidingWindowRateLimiter } from '../server/rateLimiter.ts';

const MOCK_USERS: Record<string, { uid: string; email: string; name: string; email_verified: boolean }> = {
  'tok-admin': { uid: 'uid-admin', email: BOOTSTRAP_ADMIN_EMAIL, name: 'Admin', email_verified: true },
  'tok-coord': { uid: 'uid-coord', email: 'coord@p3.test', name: 'Coordinator', email_verified: true },
  'tok-veh': { uid: 'uid-veh', email: 'veh@p3.test', name: 'Vehicle', email_verified: true },
};

const mockVerifier: TokenVerifier = async (token: string) => {
  const user = MOCK_USERS[token];
  if (!user) throw new Error('Invalid token');
  return user;
};

describe('RapidResQ X Phase 3 Reliability, Security, Concurrency & Ops', () => {
  let tmpDir = '';
  let baseUrl = '';
  let appHandle: ReturnType<typeof createRapidResQApp>;

  async function api(method: string, route: string, token?: string, body?: unknown) {
    const headers: Record<string, string> = {};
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
    return { status: res.status, json, headers: res.headers };
  }

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rrx-p3-'));
    appHandle = createRapidResQApp({
      storePath: path.join(tmpDir, 'store.json'),
      tokenVerifier: mockVerifier,
      enableTicker: false,
      enableMqtt: false,
    });
    await new Promise<void>((resolve) => appHandle.server.listen(0, '127.0.0.1', () => resolve()));
    const addr = appHandle.server.address();
    assert.ok(addr && typeof addr === 'object');
    baseUrl = `http://127.0.0.1:${addr.port}`;

    await api('GET', '/api/auth/me', 'tok-admin');
    await api('GET', '/api/auth/me', 'tok-coord');
    await api('GET', '/api/auth/me', 'tok-veh');
    await api('PATCH', '/api/admin/users/uid-coord/role', 'tok-admin', { role: 'Emergency Coordinator' });
  });

  after(async () => {
    if (appHandle) await appHandle.close();
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('blocks SSRF targets (loopback, link-local metadata, private RFC1918) and allows public HTTPS URLs', () => {
    assert.equal(isSafeExternalUrl('http://127.0.0.1:8080/hook'), false);
    assert.equal(isSafeExternalUrl('http://localhost:3000/api'), false);
    assert.equal(isSafeExternalUrl('http://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isSafeExternalUrl('http://10.0.0.5/internal'), false);
    assert.equal(isSafeExternalUrl('http://192.168.1.12/admin'), false);
    assert.equal(isSafeExternalUrl('file:///etc/passwd'), false);
    assert.equal(isSafeExternalUrl('https://traffic.example.org/v1/estimate'), true);
  });

  it('enforces sliding-window rate limits and bounded background job retries with dead-lettering', async () => {
    const rl = new SlidingWindowRateLimiter();
    assert.equal(rl.check('k1', 2, 1000).allowed, true);
    assert.equal(rl.check('k1', 2, 1000).allowed, true);
    const blocked = rl.check('k1', 2, 1000);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.remaining, 0);

    const q = new BoundedJobQueue();
    let count = 0;
    q.enqueue(
      'always-fail',
      async () => {
        count += 1;
        throw new Error('simulated outage');
      },
      1,
    );
    const res = await q.processDue();
    assert.equal(count, 1);
    assert.equal(res.deadLettered, 1);
    assert.equal(q.getStats().deadLetter, 1);
  });

  it('serves readiness, system-health RBAC, checksummed backup/restore, and rejects tampered backups', async () => {
    const ready = await api('GET', '/api/ready');
    assert.equal(ready.status, 200);
    assert.equal(ready.json.ready, true);
    assert.match(ready.json.mlModelVersion, /^logreg-v1\./);

    // Non-admin blocked from system-health and backup
    assert.equal((await api('GET', '/api/admin/system-health', 'tok-coord')).status, 403);
    assert.equal((await api('GET', '/api/admin/backup', 'tok-coord')).status, 403);

    const health = await api('GET', '/api/admin/system-health', 'tok-admin');
    assert.equal(health.status, 200);
    assert.equal(health.json.store.readable, true);
    assert.equal(health.json.traffic.provider, 'SIMULATED');

    const backup = await api('GET', '/api/admin/backup', 'tok-admin');
    assert.equal(backup.status, 200);
    assert.equal(typeof backup.json.checksumSha256, 'string');

    // Tampered payload must fail checksum verification
    const tampered = JSON.parse(JSON.stringify(backup.json));
    tampered.data.snapshot.incidents.push({ id: 'FAKE' });
    const badRestore = await api('POST', '/api/admin/restore', 'tok-admin', tampered);
    assert.equal(badRestore.status, 400);

    // Untampered envelope restores cleanly
    const goodRestore = await api('POST', '/api/admin/restore', 'tok-admin', backup.json);
    assert.equal(goodRestore.status, 200);
    assert.equal(goodRestore.json.ok, true);
  });

  it('rejects spoofed image MIME uploads using magic-byte signature verification and enforces SOS rate limits', async () => {
    const spoofed = Buffer.from('not-a-real-jpeg-script-payload').toString('base64');
    const bad = await api('POST', '/api/citizen/sos', undefined, {
      lat: 11.02,
      lng: 76.96,
      accidentType: 'Vehicle Collision',
      photoDataUrl: `data:image/jpeg;base64,${spoofed}`,
    });
    assert.equal(bad.status, 400);
    assert.ok(bad.headers.get('x-ratelimit-limit'));

    // Burst past 12/10min limit (already made 1 request above)
    let got429 = false;
    for (let i = 0; i < 13; i++) {
      const r = await api('POST', '/api/citizen/sos', undefined, {
        lat: 11.02 + i * 0.005,
        lng: 76.96,
        accidentType: 'Vehicle Collision',
      });
      if (r.status === 429) {
        got429 = true;
        break;
      }
    }
    assert.equal(got429, true);
  });

  it('prevents double-assignment under concurrent parallel dispatch requests', async () => {
    const inc1 = await api('POST', '/api/incidents', 'tok-coord', {
      title: 'Race Case A',
      lat: 11.022,
      lng: 76.995,
    });
    const inc2 = await api('POST', '/api/incidents', 'tok-coord', {
      title: 'Race Case B',
      lat: 11.024,
      lng: 76.998,
    });
    const ambId = appHandle.store.db.snapshot.ambulances.find((a) => a.status === 'Available')?.id;
    const hospId = appHandle.store.db.snapshot.hospitals.find((h) => h.acceptanceStatus === 'Accepting')?.id;
    assert.ok(ambId && hospId);

    // Fire two simultaneous dispatch confirms competing for the exact same ambulance
    const [r1, r2] = await Promise.all([
      api('POST', '/api/dispatch/confirm', 'tok-coord', { incidentId: inc1.json.id, ambulanceId: ambId, hospitalId: hospId }),
      api('POST', '/api/dispatch/confirm', 'tok-coord', { incidentId: inc2.json.id, ambulanceId: ambId, hospitalId: hospId }),
    ]);

    const statuses = [r1.status, r2.status].sort();
    assert.deepEqual(statuses, [200, 409]);
  });

  it('serves ML model list, RBAC-protected retraining, explainable predictions, and corridor hotspots', async () => {
    const models = await api('GET', '/api/ml/models', 'tok-coord');
    assert.equal(models.status, 200);
    assert.equal(models.json.active.modelVersion, 'logreg-v1.0');

    // Vehicle User cannot retrain models
    assert.equal((await api('POST', '/api/ml/train', 'tok-veh')).status, 403);

    const trained = await api('POST', '/api/ml/train', 'tok-coord');
    assert.equal(trained.status, 201);
    assert.equal(trained.json.modelVersion, 'logreg-v1.1');

    const pred = await api('POST', '/api/ml/predict', 'tok-coord', {
      filteredMagnitudeG: 6.9,
      peakGyroDps: 215,
      speedKmh: 78,
      accelX: 5.8,
      accelY: 2.5,
    });
    assert.equal(pred.status, 200);
    assert.equal(pred.json.predictedCollision, true);
    assert.equal(pred.json.modelVersion, 'logreg-v1.1');
    assert.equal(pred.json.contributions.length, 6);

    const hotspots = await api('GET', '/api/ml/hotspots', 'tok-coord');
    assert.equal(hotspots.status, 200);
    assert.ok(Array.isArray(hotspots.json) && hotspots.json.length > 0);
  });
});
