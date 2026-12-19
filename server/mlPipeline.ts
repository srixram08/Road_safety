import crypto from 'crypto';
import type { Incident } from '../src/types/ecosystem.ts';
import { CALIBRATION_SAMPLES, type LabeledSensorSample } from '../src/lib/engines.ts';

export interface MlTrainingSample {
  filteredMagnitudeG: number;
  peakGyroDps: number;
  speedKmh: number;
  accelX: number;
  accelY: number;
  actualCollision: boolean;
}

export interface FeatureStats {
  names: string[];
  means: number[];
  stds: number[];
}

export interface ConfusionMatrix {
  truePositive: number;
  falsePositive: number;
  trueNegative: number;
  falseNegative: number;
}

export interface SplitMetrics {
  sampleCount: number;
  precision: number;
  recall: number;
  f1Score: number;
  accuracy: number;
  rocAuc: number;
  confusionMatrix: ConfusionMatrix;
}

export interface MlModelArtifact {
  modelVersion: string;
  algorithm: 'L2-Regularized Logistic Regression';
  datasetOrigin: 'SYNTHETIC_CALIBRATION' | 'MIXED_CALIBRATION_AND_VERIFIED_INCIDENTS';
  datasetChecksum: string;
  trainedAt: string;
  hyperparameters: {
    learningRate: number;
    epochs: number;
    l2Lambda: number;
    decisionThreshold: number;
  };
  splits: {
    trainCount: number;
    validationCount: number;
    testCount: number;
  };
  featureStats: FeatureStats;
  weights: number[];
  bias: number;
  validationMetrics: SplitMetrics;
  testMetrics: SplitMetrics;
  disclaimer: string;
}

export interface MlPredictionResult {
  modelVersion: string;
  algorithm: string;
  datasetOrigin: MlModelArtifact['datasetOrigin'];
  probability: number;
  predictedCollision: boolean;
  decisionThreshold: number;
  contributions: Array<{
    feature: string;
    rawValue: number;
    zScore: number;
    weight: number;
    contribution: number;
  }>;
  disclaimer: string;
}

export interface HotspotTrendSummary {
  corridor: string;
  totalIncidents: number;
  criticalCount: number;
  verifiedCount: number;
  simulatedCount: number;
  weightedRiskScore: number;
  avgLat: number;
  avgLng: number;
  dataOrigin: 'HISTORICAL_OPERATIONAL' | 'SIMULATED' | 'MIXED';
}

const FEATURE_NAMES = [
  'filteredMagnitudeG',
  'peakGyroDps',
  'speedKmh',
  'accelXAbs',
  'accelYAbs',
  'gGyroInteraction',
];

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function sigmoid(z: number): number {
  const clamped = Math.max(-35, Math.min(35, z));
  return 1 / (1 + Math.exp(-clamped));
}

function buildDatasetFromCalibration(base: LabeledSensorSample[] = CALIBRATION_SAMPLES): MlTrainingSample[] {
  // Expand deterministic synthetic feature vectors from calibration samples (honestly labeled SYNTHETIC_CALIBRATION)
  return base.map((s, idx) => {
    const isHit = s.actualCollision;
    const speedKmh = isHit ? 54 + (idx % 5) * 8 : 22 + (idx % 6) * 9;
    const lateralShare = idx % 3 === 0 ? 0.82 : 0.35;
    const accelX = Number((s.filteredMagnitudeG * (1 - lateralShare * 0.45)).toFixed(2));
    const accelY = Number((s.filteredMagnitudeG * lateralShare).toFixed(2));
    return {
      filteredMagnitudeG: s.filteredMagnitudeG,
      peakGyroDps: s.peakGyroDps,
      speedKmh,
      accelX,
      accelY,
      actualCollision: isHit,
    };
  });
}

export function cleanMlDataset(raw: MlTrainingSample[]): MlTrainingSample[] {
  return raw.filter(
    (s) =>
      Number.isFinite(s.filteredMagnitudeG) &&
      s.filteredMagnitudeG >= 0 &&
      s.filteredMagnitudeG <= 30 &&
      Number.isFinite(s.peakGyroDps) &&
      s.peakGyroDps >= 0 &&
      s.peakGyroDps <= 2000 &&
      Number.isFinite(s.speedKmh) &&
      s.speedKmh >= 0 &&
      s.speedKmh <= 260 &&
      Number.isFinite(s.accelX) &&
      Number.isFinite(s.accelY) &&
      typeof s.actualCollision === 'boolean',
  );
}

export function extractFeatures(sample: Pick<MlTrainingSample, 'filteredMagnitudeG' | 'peakGyroDps' | 'speedKmh' | 'accelX' | 'accelY'>): number[] {
  const axAbs = Math.abs(sample.accelX);
  const ayAbs = Math.abs(sample.accelY);
  const interaction = (sample.filteredMagnitudeG * sample.peakGyroDps) / 100;
  return [sample.filteredMagnitudeG, sample.peakGyroDps, sample.speedKmh, axAbs, ayAbs, interaction];
}

export function splitStratifiedDataset(samples: MlTrainingSample[]): {
  train: MlTrainingSample[];
  validation: MlTrainingSample[];
  test: MlTrainingSample[];
} {
  const positives = samples.filter((s) => s.actualCollision);
  const negatives = samples.filter((s) => !s.actualCollision);

  const partition = (arr: MlTrainingSample[]) => {
    const train: MlTrainingSample[] = [];
    const validation: MlTrainingSample[] = [];
    const test: MlTrainingSample[] = [];
    arr.forEach((item, idx) => {
      const mod = idx % 5;
      if (mod === 0) test.push(item);
      else if (mod === 1) validation.push(item);
      else train.push(item);
    });
    return { train, validation, test };
  };

  const p = partition(positives);
  const n = partition(negatives);
  return {
    train: [...p.train, ...n.train],
    validation: [...p.validation, ...n.validation],
    test: [...p.test, ...n.test],
  };
}

function fitScaler(trainX: number[][]): FeatureStats {
  const dim = FEATURE_NAMES.length;
  const n = Math.max(1, trainX.length);
  const means = new Array<number>(dim).fill(0);
  const stds = new Array<number>(dim).fill(1);

  for (const row of trainX) {
    for (let j = 0; j < dim; j++) means[j] += row[j];
  }
  for (let j = 0; j < dim; j++) means[j] /= n;

  for (const row of trainX) {
    for (let j = 0; j < dim; j++) {
      const d = row[j] - means[j];
      stds[j] += d * d;
    }
  }
  for (let j = 0; j < dim; j++) {
    const s = Math.sqrt(stds[j] / n);
    stds[j] = s > 1e-6 ? s : 1;
  }

  return {
    names: [...FEATURE_NAMES],
    means: means.map(round4),
    stds: stds.map(round4),
  };
}

function scaleVector(raw: number[], stats: FeatureStats): number[] {
  return raw.map((val, j) => (val - stats.means[j]) / (stats.stds[j] || 1));
}

function trainLogRegWeights(
  xScaled: number[][],
  y: number[],
  learningRate: number,
  epochs: number,
  l2Lambda: number,
): { weights: number[]; bias: number } {
  const dim = FEATURE_NAMES.length;
  const n = Math.max(1, xScaled.length);
  const weights = new Array<number>(dim).fill(0);
  let bias = 0;

  for (let ep = 0; ep < epochs; ep++) {
    const gradW = new Array<number>(dim).fill(0);
    let gradB = 0;
    for (let i = 0; i < n; i++) {
      let z = bias;
      for (let j = 0; j < dim; j++) z += weights[j] * xScaled[i][j];
      const err = sigmoid(z) - y[i];
      gradB += err;
      for (let j = 0; j < dim; j++) gradW[j] += err * xScaled[i][j];
    }
    bias -= learningRate * (gradB / n);
    for (let j = 0; j < dim; j++) {
      weights[j] -= learningRate * (gradW[j] / n + (l2Lambda * weights[j]) / n);
    }
  }
  return { weights, bias };
}

function computeRocAuc(labels: number[], probs: number[]): number {
  const pos = labels.filter((l) => l === 1).length;
  const neg = labels.filter((l) => l === 0).length;
  if (pos === 0 || neg === 0) return 0.5;
  let wins = 0;
  let ties = 0;
  for (let i = 0; i < labels.length; i++) {
    if (labels[i] !== 1) continue;
    for (let j = 0; j < labels.length; j++) {
      if (labels[j] !== 0) continue;
      if (probs[i] > probs[j]) wins += 1;
      else if (probs[i] === probs[j]) ties += 1;
    }
  }
  return round4((wins + 0.5 * ties) / (pos * neg));
}

function evaluateSplit(
  xScaled: number[][],
  y: number[],
  weights: number[],
  bias: number,
  threshold: number,
): SplitMetrics {
  let tp = 0;
  let fp = 0;
  let tn = 0;
  let fn = 0;
  const probs: number[] = [];

  for (let i = 0; i < xScaled.length; i++) {
    let z = bias;
    for (let j = 0; j < weights.length; j++) z += weights[j] * xScaled[i][j];
    const p = sigmoid(z);
    probs.push(p);
    const pred = p >= threshold ? 1 : 0;
    if (pred === 1 && y[i] === 1) tp++;
    else if (pred === 1 && y[i] === 0) fp++;
    else if (pred === 0 && y[i] === 0) tn++;
    else fn++;
  }

  const total = Math.max(1, xScaled.length);
  const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
  const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
  const f1Score = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
  const accuracy = (tp + tn) / total;

  return {
    sampleCount: xScaled.length,
    precision: round4(precision),
    recall: round4(recall),
    f1Score: round4(f1Score),
    accuracy: round4(accuracy),
    rocAuc: computeRocAuc(y, probs),
    confusionMatrix: { truePositive: tp, falsePositive: fp, trueNegative: tn, falseNegative: fn },
  };
}

export function trainAccidentModel(
  versionNumber: number,
  incidents: Incident[] = [],
  extraSamples: MlTrainingSample[] = [],
): MlModelArtifact {
  const verifiedIncSamples: MlTrainingSample[] = incidents
    .filter((i) => !i.isSimulated && (i.verificationStatus === 'Verified' || i.status === 'False Alarm') && i.sensorEvidence)
    .map((i) => ({
      filteredMagnitudeG: i.sensorEvidence?.peakG ?? 0,
      peakGyroDps: i.sensorEvidence?.peakGyroDps ?? 0,
      speedKmh: i.sensorEvidence?.speedKmh ?? 0,
      accelX: (i.sensorEvidence?.peakG ?? 0) * 0.75,
      accelY: (i.sensorEvidence?.peakG ?? 0) * 0.45,
      actualCollision: i.status !== 'False Alarm',
    }));

  const cleaned = cleanMlDataset([
    ...buildDatasetFromCalibration(CALIBRATION_SAMPLES),
    ...verifiedIncSamples,
    ...extraSamples,
  ]);

  const datasetChecksum = crypto
    .createHash('sha256')
    .update(JSON.stringify(cleaned))
    .digest('hex')
    .slice(0, 12);

  const { train, validation, test } = splitStratifiedDataset(cleaned);
  const trainXRaw = train.map(extractFeatures);
  const valXRaw = validation.map(extractFeatures);
  const testXRaw = test.map(extractFeatures);
  const trainY = train.map((s) => (s.actualCollision ? 1 : 0));
  const valY = validation.map((s) => (s.actualCollision ? 1 : 0));
  const testY = test.map((s) => (s.actualCollision ? 1 : 0));

  // Fit scaler strictly on training split to avoid data leakage
  const scaler = fitScaler(trainXRaw);
  const trainX = trainXRaw.map((r) => scaleVector(r, scaler));
  const valX = valXRaw.map((r) => scaleVector(r, scaler));
  const testX = testXRaw.map((r) => scaleVector(r, scaler));

  const learningRate = 0.25;
  const epochs = 400;
  let bestLambda = 0.1;
  let bestThr = 0.5;
  let bestValF1 = -1;
  let bestWeights = new Array<number>(FEATURE_NAMES.length).fill(0);
  let bestBias = 0;
  let bestValMetrics = evaluateSplit(valX, valY, bestWeights, bestBias, bestThr);

  for (const lam of [0.05, 0.25, 1.0]) {
    const fitted = trainLogRegWeights(trainX, trainY, learningRate, epochs, lam);
    for (const thr of [0.4, 0.5, 0.6]) {
      const m = evaluateSplit(valX, valY, fitted.weights, fitted.bias, thr);
      if (m.f1Score > bestValF1 || (m.f1Score === bestValF1 && m.rocAuc > bestValMetrics.rocAuc)) {
        bestValF1 = m.f1Score;
        bestLambda = lam;
        bestThr = thr;
        bestWeights = fitted.weights;
        bestBias = fitted.bias;
        bestValMetrics = m;
      }
    }
  }

  const testMetrics = evaluateSplit(testX, testY, bestWeights, bestBias, bestThr);
  const hasRealIncidents = verifiedIncSamples.length > 0;

  return {
    modelVersion: `logreg-v1.${versionNumber}`,
    algorithm: 'L2-Regularized Logistic Regression',
    datasetOrigin: hasRealIncidents ? 'MIXED_CALIBRATION_AND_VERIFIED_INCIDENTS' : 'SYNTHETIC_CALIBRATION',
    datasetChecksum,
    trainedAt: new Date().toISOString(),
    hyperparameters: {
      learningRate,
      epochs,
      l2Lambda: bestLambda,
      decisionThreshold: bestThr,
    },
    splits: {
      trainCount: train.length,
      validationCount: validation.length,
      testCount: test.length,
    },
    featureStats: scaler,
    weights: bestWeights.map(round4),
    bias: round4(bestBias),
    validationMetrics: bestValMetrics,
    testMetrics,
    disclaimer:
      'Trained on small calibration dataset for pipeline validation only — NOT validated for real-world crash-test or clinical severity prediction.',
  };
}

export function predictWithModel(
  model: MlModelArtifact,
  input: Pick<MlTrainingSample, 'filteredMagnitudeG' | 'peakGyroDps' | 'speedKmh' | 'accelX' | 'accelY'>,
): MlPredictionResult {
  const raw = extractFeatures(input);
  const scaled = scaleVector(raw, model.featureStats);
  let z = model.bias;
  const contributions = model.featureStats.names.map((feature, j) => {
    const contrib = model.weights[j] * scaled[j];
    z += contrib;
    return {
      feature,
      rawValue: round4(raw[j]),
      zScore: round4(scaled[j]),
      weight: model.weights[j],
      contribution: round4(contrib),
    };
  });
  const probability = round4(sigmoid(z));

  return {
    modelVersion: model.modelVersion,
    algorithm: model.algorithm,
    datasetOrigin: model.datasetOrigin,
    probability,
    predictedCollision: probability >= model.hyperparameters.decisionThreshold,
    decisionThreshold: model.hyperparameters.decisionThreshold,
    contributions,
    disclaimer: model.disclaimer,
  };
}

export function computeHotspotTrends(incidents: Incident[]): HotspotTrendSummary[] {
  const map = new Map<
    string,
    { total: number; critical: number; verified: number; simulated: number; latSum: number; lngSum: number; riskSum: number }
  >();
  const now = Date.now();
  const severityWeight: Record<Incident['priority'], number> = {
    Critical: 4,
    High: 2.6,
    Moderate: 1.5,
    Low: 0.8,
  };

  for (const inc of incidents) {
    if (inc.status === 'False Alarm') continue;
    const key = inc.corridor || inc.locationName || 'Unspecified Corridor';
    const cur = map.get(key) ?? { total: 0, critical: 0, verified: 0, simulated: 0, latSum: 0, lngSum: 0, riskSum: 0 };
    const ageDays = Math.max(0, (now - new Date(inc.detectedAt).getTime()) / (24 * 3600_000));
    const decay = Math.exp(-ageDays / 30);
    cur.total += 1;
    if (inc.priority === 'Critical') cur.critical += 1;
    if (inc.verificationStatus === 'Verified') cur.verified += 1;
    if (inc.isSimulated) cur.simulated += 1;
    cur.latSum += inc.lat;
    cur.lngSum += inc.lng;
    cur.riskSum += severityWeight[inc.priority] * decay * 18;
    map.set(key, cur);
  }

  return Array.from(map.entries())
    .map(([corridor, agg]) => ({
      corridor,
      totalIncidents: agg.total,
      criticalCount: agg.critical,
      verifiedCount: agg.verified,
      simulatedCount: agg.simulated,
      weightedRiskScore: Math.min(100, Math.round(agg.riskSum)),
      avgLat: Number((agg.latSum / agg.total).toFixed(5)),
      avgLng: Number((agg.lngSum / agg.total).toFixed(5)),
      dataOrigin:
        agg.simulated === agg.total
          ? ('SIMULATED' as const)
          : agg.simulated === 0
            ? ('HISTORICAL_OPERATIONAL' as const)
            : ('MIXED' as const),
    }))
    .sort((a, b) => b.weightedRiskScore - a.weightedRiskScore);
}

export class MlModelRegistry {
  private artifacts: MlModelArtifact[] = [];

  constructor() {
    this.artifacts.push(trainAccidentModel(0));
  }

  getActive(): MlModelArtifact {
    return this.artifacts[0];
  }

  list(): MlModelArtifact[] {
    return [...this.artifacts];
  }

  retrain(incidents: Incident[], extraSamples: MlTrainingSample[] = []): MlModelArtifact {
    const model = trainAccidentModel(this.artifacts.length, incidents, extraSamples);
    this.artifacts = [model, ...this.artifacts].slice(0, 10);
    return model;
  }
}
