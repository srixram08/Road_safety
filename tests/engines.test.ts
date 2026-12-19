import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CALIBRATION_SAMPLES,
  assessIncidentPriority,
  evaluateBaselineAccidentModel,
  evaluateSensorReading,
  optimizeDispatchCombinations,
  rankHospitals,
  runDigitalTwinComparison,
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
      verifiedByOperator: true,
    });
    assert.equal(critical.recommendedPriority, 'Critical');
    assert.ok(critical.score >= 76);
    assert.ok(critical.factors.length >= 4);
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

    for (let i = 1; i < options.length; i++) {
      assert.ok(options[i].totalCost >= options[i - 1].totalCost);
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
});
