import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CALIBRATION_SAMPLES,
  assessIncidentPriority,
  computeHazardAwareLocalRoutes,
  deriveMissionLifecycle,
  evaluateBaselineAccidentModel,
  evaluateSensorReading,
  optimizeDispatchCombinations,
  rankHospitals,
  runDigitalTwinComparison,
  validateEventTimestamp,
  validateGpsCoordinates,
} from '../src/lib/engines.ts';
import { createSeedSnapshot } from '../src/lib/seedData.ts';

describe('RapidResQ X Core Engines', () => {
  const thresholds = { impactThresholdG: 4.5, gyroThresholdDps: 180 };

  it('classifies nominal telemetry and filters hard braking as non-accident', () => {
    const nominal = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: 0.2,
        accelY: 0.1,
        accelZ: 1.0,
        gyroX: 2,
        gyroY: 1,
        gyroZ: 3,
        speedKmh: 45,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 0.1,
      },
      thresholds,
    );
    assert.equal(nominal.telemetry.eventType, 'Nominal');
    assert.equal(nominal.triggerCandidate, false);

    const brake = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: -3.2,
        accelY: 0.2,
        accelZ: 1.0,
        gyroX: 8,
        gyroY: 4,
        gyroZ: 5,
        speedKmh: 52,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 2.8,
      },
      thresholds,
    );
    assert.equal(brake.telemetry.eventType, 'Hard Braking');
    assert.equal(brake.triggerCandidate, false);
  });

  it('detects frontal crash, side impact, rollover risk, and Manual SOS', () => {
    const frontal = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: -6.8,
        accelY: 1.2,
        accelZ: 1.1,
        gyroX: 20,
        gyroY: 30,
        gyroZ: 15,
        speedKmh: 72,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 4.5,
      },
      thresholds,
    );
    assert.equal(frontal.telemetry.eventType, 'Frontal Collision');
    assert.equal(frontal.triggerCandidate, true);

    const side = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: 1.1,
        accelY: 6.9,
        accelZ: 1.0,
        gyroX: 10,
        gyroY: 12,
        gyroZ: 25,
        speedKmh: 58,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 4.2,
      },
      thresholds,
    );
    assert.equal(side.telemetry.eventType, 'Side Impact');
    assert.equal(side.triggerCandidate, true);

    const rollover = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: 1.5,
        accelY: 4.8,
        accelZ: 0.4,
        gyroX: 150,
        gyroY: 140,
        gyroZ: 90,
        speedKmh: 68,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 3.5,
      },
      thresholds,
    );
    assert.equal(rollover.telemetry.eventType, 'Rollover Risk');
    assert.equal(rollover.triggerCandidate, true);

    const sos = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: 0,
        accelY: 0,
        accelZ: 1.0,
        gyroX: 0,
        gyroY: 0,
        gyroZ: 0,
        speedKmh: 0,
        lat: 11.0168,
        lng: 76.9685,
        manualSos: true,
      },
      thresholds,
    );
    assert.equal(sos.telemetry.eventType, 'Manual SOS');
    assert.equal(sos.triggerCandidate, true);
    assert.equal(sos.telemetry.anomalyScore, 1);
  });

  it('produces explainable priority assessments with uncertainty and disclaimers', () => {
    const critical = assessIncidentPriority({
      peakG: 7.4,
      peakGyroDps: 240,
      speedKmh: 84,
      vehicleCount: 2,
      corridor: 'Avinashi Road',
      witnessNote: 'Rollover with trapped passenger and smoke',
      incidentType: 'Rollover / Flip',
      hasPhoto: true,
      verifiedByOperator: true,
    });
    assert.equal(critical.recommendedPriority, 'Critical');
    assert.equal(critical.modelTier, 'RULE-BASED');
    assert.ok(critical.score >= 76);
    assert.ok(critical.factors.length >= 4);
    assert.ok(critical.evidenceSummary && critical.evidenceSummary.length > 0);
    assert.equal(critical.uncertaintyLabel, 'Low');
    assert.match(critical.disclaimer, /decision-support/i);
  });

  it('optimizes joint ambulance-hospital-route pairs while honoring hard constraints', () => {
    const snap = createSeedSnapshot();
    const ambUnavailable = { ...snap.ambulances[0], status: 'Unavailable' as const };
    const hospClosed = { ...snap.hospitals[0], acceptanceStatus: 'Closed' as const };
    const rejectedId = snap.hospitals[1].id;

    const modifiedAmbs = [ambUnavailable, ...snap.ambulances.slice(1)];
    const modifiedHosps = [hospClosed, ...snap.hospitals.slice(1)];

    const options = optimizeDispatchCombinations(
      { lat: 11.0235, lng: 77.0012, priority: 'Critical', corridor: 'Avinashi Road' },
      modifiedAmbs,
      modifiedHosps,
      snap.settings,
      [rejectedId],
    );

    assert.ok(options.length > 0);
    assert.ok(options.every((o) => o.ambulanceId !== ambUnavailable.id));
    assert.ok(options.every((o) => o.hospitalId !== hospClosed.id));
    assert.ok(options.every((o) => o.hospitalId !== rejectedId));

    for (let i = 0; i < options.length; i++) {
      assert.equal(typeof options[i].trafficPenalty, 'number');
      assert.equal(typeof options[i].ambulanceDistanceKm, 'number');
      assert.equal(typeof options[i].hospitalDistanceKm, 'number');
      assert.equal(typeof options[i].totalDistanceKm, 'number');
      assert.ok((options[i].totalDistanceKm ?? 0) > 0);
      if (i > 0) assert.ok(options[i].totalCost >= options[i - 1].totalCost);
    }

    const unverifiedPenaltyOpt = options.find((o) => !o.resourcesVerified);
    if (unverifiedPenaltyOpt) {
      assert.ok(unverifiedPenaltyOpt.resourceConstraintPenalty >= 6.5);
    }
  });

  it('scores closed hospitals at zero and flags unverified resources', () => {
    const snap = createSeedSnapshot();
    const closedHosp = { ...snap.hospitals[0], acceptanceStatus: 'Closed' as const };
    const ranked = rankHospitals(
      { lat: 11.0235, lng: 77.0012, priority: 'Critical' },
      [closedHosp, ...snap.hospitals.slice(1)],
      snap.settings.trafficMultiplier,
    );
    const closedResult = ranked.find((h) => h.hospitalId === closedHosp.id);
    assert.equal(closedResult?.score, 0);
    const unverified = ranked.find((h) => !h.resourcesVerified);
    if (unverified) {
      assert.ok(unverified.reasons.some((r) => r.includes('UNVERIFIED')));
    }
  });

  it('computes honest precision, recall, F1, and confusion matrix on seeded calibration data', () => {
    const ruleEval = evaluateBaselineAccidentModel(CALIBRATION_SAMPLES, { g: 4.5, gyro: 180 });
    const trainedEval = evaluateBaselineAccidentModel(CALIBRATION_SAMPLES);

    for (const ev of [ruleEval, trainedEval]) {
      const cmSum =
        ev.confusionMatrix.truePositive +
        ev.confusionMatrix.falsePositive +
        ev.confusionMatrix.trueNegative +
        ev.confusionMatrix.falseNegative;
      assert.equal(cmSum, ev.testCount);
      assert.ok(ev.precision >= 0 && ev.precision <= 1);
      assert.ok(ev.recall >= 0 && ev.recall <= 1);
      assert.ok(ev.f1Score >= 0 && ev.f1Score <= 1);
      assert.match(ev.disclaimer, /NOT real-world/i);
    }
  });

  it('models hospital rejection, breakdown, outage, and unserved incidents in Digital Twin', () => {
    const snap = createSeedSnapshot();
    const result = runDigitalTwinComparison({
      scenarioName: 'Peak Stress Test',
      incidentCount: 6,
      severity: 'Critical',
      trafficLevel: 'Gridlock',
      networkOutage: true,
      ambulanceBreakdown: true,
      hospitalRejection: true,
      ambulances: snap.ambulances,
      hospitals: snap.hospitals,
    });

    assert.equal(result.hospitalRejection, true);
    assert.ok(result.intelligentStrategy.totalResponseMin < result.nearestStrategy.totalResponseMin);
    const nUtil = result.nearestStrategy.resourceUtilizationPct ?? -1;
    const iUtil = result.intelligentStrategy.resourceUtilizationPct ?? -1;
    const nUnserved = result.nearestStrategy.unservedIncidents ?? -1;
    assert.ok(nUtil > 0 && nUtil <= 100);
    assert.ok(iUtil > 0 && iUtil <= 100);
    assert.ok(nUnserved >= 0);
    assert.ok(['Complete', 'Partial', 'Degraded'].includes(result.nearestStrategy.completionStatus ?? ''));
    assert.ok(['Complete', 'Partial', 'Degraded'].includes(result.intelligentStrategy.completionStatus ?? ''));
    assert.ok(result.events.some((e) => e.label.toLowerCase().includes('reject')));
  });

  it('validates GPS coordinates and rejects null-island, NaN, and out-of-range fixes', () => {
    assert.equal(validateGpsCoordinates(0, 0).valid, false);
    assert.equal(validateGpsCoordinates(NaN, 76.9).valid, false);
    assert.equal(validateGpsCoordinates(91, 76.9).valid, false);
    assert.equal(validateGpsCoordinates(11.01, -181).valid, false);
    const ok = validateGpsCoordinates(11.0168123, 76.9685123);
    assert.equal(ok.valid, true);
    assert.equal(ok.lat, 11.016812);
    assert.equal(ok.lng, 76.968512);
  });

  it('validates event timestamps for missing, valid, future, and stale inputs', () => {
    assert.equal(validateEventTimestamp(undefined).status, 'server_fallback');
    assert.equal(validateEventTimestamp('not-a-date').status, 'server_fallback');
    assert.equal(validateEventTimestamp(new Date().toISOString()).status, 'valid');
    assert.equal(validateEventTimestamp(new Date(Date.now() + 20 * 60_000).toISOString()).status, 'future_clamped');
    assert.equal(validateEventTimestamp(new Date(Date.now() - 48 * 3600_000).toISOString()).status, 'stale_warning');
  });

  it('subtracts IMU calibration offsets cleanly in evaluateSensorReading', () => {
    const biased = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: 4.8,
        accelY: 0.5,
        accelZ: 1.2,
        gyroX: 12,
        gyroY: 5,
        gyroZ: 8,
        speedKmh: 40,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 4.5,
      },
      thresholds,
    );
    assert.equal(biased.triggerCandidate, true);

    const calibrated = evaluateSensorReading(
      {
        deviceId: 'ESP32-CB-01',
        accelX: 4.8,
        accelY: 0.5,
        accelZ: 1.2,
        gyroX: 12,
        gyroY: 5,
        gyroZ: 8,
        speedKmh: 40,
        lat: 11.0168,
        lng: 76.9685,
        prevMagnitudeG: 0.1,
        calibration: {
          accelOffsetX: 4.7,
          accelOffsetY: 0.4,
          accelOffsetZ: 0.2,
          gyroOffsetX: 10,
          gyroOffsetY: 4,
          gyroOffsetZ: 6,
          calibratedAt: new Date().toISOString(),
          calibratedBy: 'Test Engineer',
        },
        timestamp: '2026-12-01T10:00:00.000Z',
      },
      thresholds,
    );
    assert.equal(calibrated.triggerCandidate, false);
    assert.equal(calibrated.telemetry.eventType, 'Nominal');
    assert.equal(calibrated.telemetry.timestamp, '2026-12-01T10:00:00.000Z');
  });

  it('ranks hospitals by specialist match, bed readiness, dataOrigin, and excludes rejectedHospitalIds', () => {
    const snap = createSeedSnapshot();
    const rejectedId = snap.hospitals[0].id;
    const specialized = {
      ...snap.hospitals[1],
      acceptanceStatus: 'Accepting' as const,
      edReadiness: 'Ready' as const,
      resourcesVerified: true,
      dataOrigin: 'VERIFIED_STAFF' as const,
      icuBedsAvailable: 5,
      erBaysAvailable: 4,
      totalBedsAvailable: 28,
      specialistsAvailable: ['Trauma Surgeon', 'Neurosurgeon', 'Critical Care'],
    };
    const ranked = rankHospitals(
      { lat: 11.0235, lng: 77.0012, priority: 'Critical' },
      [snap.hospitals[0], specialized, ...snap.hospitals.slice(2)],
      1.1,
      [rejectedId],
    );
    const rej = ranked.find((r) => r.hospitalId === rejectedId);
    assert.equal(rej?.eligible, false);
    assert.equal(rej?.score, 0);
    assert.ok(rej?.reasons.some((s) => s.includes('rejected')));

    const spec = ranked.find((r) => r.hospitalId === specialized.id);
    assert.equal(spec?.eligible, true);
    assert.equal(spec?.dataOrigin, 'VERIFIED_STAFF');
    assert.ok((spec?.specialistMatchPct ?? 0) >= 60);
    assert.ok((spec?.score ?? 0) > 50);
  });

  it('returns 3 hazard/closure-aware local routes and ranks closure-avoiding bypass first', () => {
    const from: [number, number] = [11.01, 76.95];
    const to: [number, number] = [11.03, 77.01];
    // First compute without closures to locate a point directly on the default fastest route
    const baseline = computeHazardAwareLocalRoutes(from, to, 1.15, 'Avinashi Road', [], []);
    assert.equal(baseline.alternatives.length, 3);
    assert.equal(baseline.alternatives[0].routeRank, 1);
    assert.equal(baseline.alternatives[2].routeRank, 3);

    const mid = baseline.fastest.coordinates[Math.floor(baseline.fastest.coordinates.length / 2)];
    const rerouted = computeHazardAwareLocalRoutes(
      from,
      to,
      1.15,
      'Avinashi Road',
      [],
      [
        {
          id: 'cls-test-1',
          label: 'Flyover Block',
          lat: mid[0],
          lng: mid[1],
          radiusMeters: 450,
          reason: 'Bridge maintenance',
          active: true,
          createdAt: new Date().toISOString(),
          createdBy: 'Tester',
        },
      ],
    );
    assert.equal(rerouted.alternatives.length, 3);
    assert.equal(rerouted.fastest.avoidsClosures, true);
    assert.ok(rerouted.alternatives.some((r) => !r.avoidsClosures));
    assert.equal(rerouted.fastest.trafficProvider, 'SIMULATED');
  });

  it('derives all 13 ordered mission lifecycle stages accurately across incident transitions', () => {
    const snap = createSeedSnapshot();
    const base = {
      ...snap.incidents[0],
      verificationStatus: 'Verified' as const,
      status: 'En Route' as const,
      assignedAmbulanceId: 'AMB-01',
      missionAcceptedAt: '2026-12-01T10:05:00.000Z',
      missionAcceptedBy: 'Crew Alpha',
      hospitalNotifiedAt: '2026-12-01T10:06:00.000Z',
      hospitalResponse: {
        incidentId: snap.incidents[0].id,
        hospitalId: snap.hospitals[0].id,
        status: 'Rejected' as const,
        note: 'Full ICU',
        respondedAt: '2026-12-01T10:07:00.000Z',
        respondedBy: 'ER Desk',
      },
    };
    const stepsRejected = deriveMissionLifecycle(base);
    assert.equal(stepsRejected.length, 13);
    assert.equal(stepsRejected[5].state, 'completed'); // Ambulance accepted
    assert.equal(stepsRejected[5].detail, 'Crew Alpha');
    assert.equal(stepsRejected[10].state, 'blocked'); // Hospital accepted -> blocked on rejection

    const stepsResolved = deriveMissionLifecycle({
      ...base,
      status: 'Resolved',
      hospitalResponse: { ...base.hospitalResponse, status: 'Accepted' },
    });
    assert.equal(stepsResolved[10].state, 'completed');
    assert.equal(stepsResolved[12].state, 'completed');
  });
});
