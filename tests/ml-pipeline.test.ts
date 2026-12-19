import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MlModelRegistry,
  cleanMlDataset,
  computeHotspotTrends,
  predictWithModel,
  splitStratifiedDataset,
  trainAccidentModel,
} from '../server/mlPipeline.ts';
import { createSeedSnapshot } from '../src/lib/seedData.ts';

describe('RapidResQ X Phase 3 ML Pipeline', () => {
  it('cleans invalid telemetry samples and produces stratified train/validation/test splits', () => {
    const cleaned = cleanMlDataset([
      { filteredMagnitudeG: 5.5, peakGyroDps: 190, speedKmh: 70, accelX: 4, accelY: 3, actualCollision: true },
      { filteredMagnitudeG: NaN, peakGyroDps: 10, speedKmh: 30, accelX: 0, accelY: 0, actualCollision: false },
      { filteredMagnitudeG: 99, peakGyroDps: 10, speedKmh: 30, accelX: 0, accelY: 0, actualCollision: false },
      { filteredMagnitudeG: 1.2, peakGyroDps: 20, speedKmh: 40, accelX: 1, accelY: 0.5, actualCollision: false },
      { filteredMagnitudeG: 2.1, peakGyroDps: 40, speedKmh: 35, accelX: 1.5, accelY: 0.8, actualCollision: false },
      { filteredMagnitudeG: 6.2, peakGyroDps: 210, speedKmh: 80, accelX: 5, accelY: 2, actualCollision: true },
    ]);
    assert.equal(cleaned.length, 4);

    const model = trainAccidentModel(0);
    assert.equal(model.splits.trainCount + model.splits.validationCount + model.splits.testCount, 26);
    assert.ok(model.splits.trainCount > model.splits.testCount);
    assert.ok(model.splits.validationCount >= 4);
    assert.ok(model.splits.testCount >= 4);
  });

  it('trains L2 Logistic Regression with honest metrics, valid confusion matrix, and version tracking', () => {
    const registry = new MlModelRegistry();
    const v0 = registry.getActive();
    assert.equal(v0.modelVersion, 'logreg-v1.0');
    assert.equal(v0.datasetOrigin, 'SYNTHETIC_CALIBRATION');
    assert.match(v0.disclaimer, /NOT validated for real-world/i);

    const cm = v0.testMetrics.confusionMatrix;
    assert.equal(cm.truePositive + cm.falsePositive + cm.trueNegative + cm.falseNegative, v0.splits.testCount);
    assert.ok(v0.testMetrics.rocAuc >= 0 && v0.testMetrics.rocAuc <= 1);
    assert.ok(v0.testMetrics.f1Score >= 0.5);

    const v1 = registry.retrain([]);
    assert.equal(v1.modelVersion, 'logreg-v1.1');
    assert.equal(registry.list().length, 2);
  });

  it('produces explainable per-feature contributions distinguishing high-impact vs nominal readings', () => {
    const model = trainAccidentModel(0);
    const high = predictWithModel(model, {
      filteredMagnitudeG: 7.4,
      peakGyroDps: 230,
      speedKmh: 82,
      accelX: 6.0,
      accelY: 3.1,
    });
    const low = predictWithModel(model, {
      filteredMagnitudeG: 0.4,
      peakGyroDps: 10,
      speedKmh: 28,
      accelX: 0.3,
      accelY: 0.2,
    });

    assert.equal(high.predictedCollision, true);
    assert.equal(low.predictedCollision, false);
    assert.ok(high.probability > low.probability);
    assert.equal(high.contributions.length, 6);
    assert.equal(typeof high.contributions[0].contribution, 'number');
  });

  it('aggregates time-decayed corridor hotspot trends from operational incidents', () => {
    const snap = createSeedSnapshot();
    const trends = computeHotspotTrends(snap.incidents);
    assert.ok(trends.length > 0);
    assert.ok(trends[0].weightedRiskScore >= trends[trends.length - 1].weightedRiskScore);
    assert.ok(['HISTORICAL_OPERATIONAL', 'SIMULATED', 'MIXED'].includes(trends[0].dataOrigin));
    assert.equal(splitStratifiedDataset([]).train.length, 0);
  });
});
