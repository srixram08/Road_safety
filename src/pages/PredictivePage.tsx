import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { BrainCircuit, Download, RefreshCw } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { evaluateBaselineAccidentModel } from '../lib/engines.ts';
import { auth } from '../lib/firebase.ts';

interface MlArtifactView {
  modelVersion: string;
  algorithm: string;
  datasetOrigin: string;
  datasetChecksum: string;
  trainedAt: string;
  hyperparameters: { l2Lambda: number; decisionThreshold: number; epochs: number };
  splits: { trainCount: number; validationCount: number; testCount: number };
  featureStats: { names: string[] };
  weights: number[];
  testMetrics: {
    precision: number;
    recall: number;
    f1Score: number;
    accuracy: number;
    rocAuc: number;
    confusionMatrix: { truePositive: number; falsePositive: number; trueNegative: number; falseNegative: number };
  };
  disclaimer: string;
}

interface MlPredictionView {
  modelVersion: string;
  probability: number;
  predictedCollision: boolean;
  decisionThreshold: number;
  contributions: Array<{ feature: string; rawValue: number; zScore: number; contribution: number }>;
  disclaimer: string;
}

const HOURLY_RISK = [
  { hour: '00:00', risk: 38, incidents: 2 },
  { hour: '04:00', risk: 29, incidents: 1 },
  { hour: '08:00', risk: 74, incidents: 6 },
  { hour: '12:00', risk: 52, incidents: 4 },
  { hour: '16:00', risk: 68, incidents: 5 },
  { hour: '18:00', risk: 89, incidents: 9 },
  { hour: '20:00', risk: 84, incidents: 8 },
  { hour: '22:00', risk: 62, incidents: 4 },
];

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E5E7EB',
  borderRadius: 6,
  fontSize: 12,
  color: '#17191D',
  boxShadow: '0 4px 12px rgba(23, 25, 29, 0.08)',
};

export function PredictivePage() {
  const { snapshot, user } = useEcosystem();
  const isAuthenticatedServer = Boolean(auth.currentUser && user?.authMode === 'firebase');
  const [activeModel, setActiveModel] = useState<MlArtifactView | null>(null);
  const [mlError, setMlError] = useState<string | null>(null);
  const [training, setTraining] = useState(false);

  const [predG, setPredG] = useState(5.4);
  const [predGyro, setPredGyro] = useState(195);
  const [predSpeed, setPredSpeed] = useState(66);
  const [prediction, setPrediction] = useState<MlPredictionView | null>(null);

  const modelComparison = useMemo(() => {
    const ruleBased = evaluateBaselineAccidentModel(undefined, {
      g: snapshot.settings.impactThresholdG,
      gyro: snapshot.settings.gyroThresholdDps,
    });
    const trainableBaseline = evaluateBaselineAccidentModel();
    return [ruleBased, trainableBaseline];
  }, [snapshot.settings.impactThresholdG, snapshot.settings.gyroThresholdDps]);

  const fetchAuthJson = useCallback(async (url: string, init?: RequestInit) => {
    const token = await auth.currentUser?.getIdToken();
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    return fetch(url, { ...init, headers });
  }, []);

  const loadModels = useCallback(async () => {
    if (!isAuthenticatedServer) return;
    try {
      const res = await fetchAuthJson('/api/ml/models');
      if (res.ok) {
        const data = (await res.json()) as { active: MlArtifactView };
        setActiveModel(data.active);
        setMlError(null);
      }
    } catch {
      setMlError('ML model service unavailable.');
    }
  }, [fetchAuthJson, isAuthenticatedServer]);

  useEffect(() => {
    void loadModels();
  }, [loadModels]);

  const handleRetrain = async () => {
    if (!isAuthenticatedServer) return;
    setTraining(true);
    try {
      const res = await fetchAuthJson('/api/ml/train', { method: 'POST' });
      if (res.ok) {
        const model = (await res.json()) as MlArtifactView;
        setActiveModel(model);
        setMlError(null);
      } else {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setMlError(d.error || 'Retraining requires Coordinator or Admin role.');
      }
    } finally {
      setTraining(false);
    }
  };

  const handlePredict = async () => {
    if (!isAuthenticatedServer) return;
    const res = await fetchAuthJson('/api/ml/predict', {
      method: 'POST',
      body: JSON.stringify({
        filteredMagnitudeG: predG,
        peakGyroDps: predGyro,
        speedKmh: predSpeed,
        accelX: predG * 0.72,
        accelY: predG * 0.45,
      }),
    });
    if (res.ok) {
      setPrediction((await res.json()) as MlPredictionView);
      setMlError(null);
    }
  };

  const featureChartData = activeModel
    ? activeModel.featureStats.names.map((name, i) => ({
        feature: name,
        weight: activeModel.weights[i],
      }))
    : [];

  const canTrain = user?.role === 'Super Administrator' || user?.role === 'Emergency Coordinator';

  const downloadCsv = () => {
    const header = ['Corridor', 'Area', 'RiskScore', 'HistoricalIncidents', 'SimulatedIncidents', 'AvgResponseMin', 'PeakWindow', 'PrimaryFactors'];
    const rows = snapshot.hotspots.map((h) => [
      `"${h.corridorName}"`,
      `"${h.area}"`,
      h.riskScore,
      h.historicalCount,
      h.simulatedCount,
      h.avgResponseMin,
      `"${h.peakWindow}"`,
      `"${h.primaryFactors.join('; ')}"`,
    ]);
    const csv = [header.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rapidresqx-predictive-hotspots.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#4B5563]">
          Explainable road-risk scoring combining historical baseline records, simulated incidents, and a versioned L2 Logistic Regression pipeline.
        </p>
        <button
          onClick={downloadCsv}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#17191D] hover:bg-[#25282D] text-white rounded-md cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Export CSV Report
        </button>
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7">
          <EmergencyMap hotspots={snapshot.hotspots} heightClass="h-[380px]" />
        </div>
        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <div>
            <h2 className="text-sm font-bold text-[#17191D]">Time-based risk curve</h2>
            <p className="text-xs text-[#6B7280]">Simulated hourly corridor collision likelihood (0–100)</p>
          </div>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={HOURLY_RISK}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="hour" stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} width={28} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Area type="monotone" dataKey="risk" stroke="#E52B32" fill="#E52B32" fillOpacity={0.14} strokeWidth={2.25} name="Risk index" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* Real Logistic Regression ML Pipeline Panel */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrainCircuit className="w-4 h-4 text-[#1B6EC2]" />
            <div>
              <h2 className="text-sm font-bold text-[#17191D]">Trained ML Pipeline — L2 Logistic Regression</h2>
              <p className="text-xs text-[#6B7280]">
                Stratified 60/20/20 train/val/test split · z-score scaling fit strictly on training split · model versioning enabled
              </p>
            </div>
          </div>
          {isAuthenticatedServer && canTrain && (
            <button
              onClick={() => void handleRetrain()}
              disabled={training}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#1B6EC2] hover:bg-[#155BA3] disabled:opacity-60 text-white rounded-md cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${training ? 'animate-spin' : ''}`} />
              {training ? 'Training...' : 'Retrain New Version'}
            </button>
          )}
        </div>

        {!isAuthenticatedServer ? (
          <div className="p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded text-xs text-[#4B5563]">
            Sign in with a verified account to inspect active model artifacts, retrain versions, and run explainable predictions against the server ML API.
          </div>
        ) : (
          <>
            {mlError && <div className="text-xs text-[#E52B32]">{mlError}</div>}
            {activeModel && (
              <div className="grid lg:grid-cols-12 gap-5">
                <div className="lg:col-span-6 space-y-3 text-xs">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <div className="p-2.5 bg-[#F9FAFB] rounded border border-[#E5E7EB]">
                      <div className="text-[10px] text-[#6B7280]">Version</div>
                      <div className="font-mono font-bold text-[#17191D]">{activeModel.modelVersion}</div>
                    </div>
                    <div className="p-2.5 bg-[#F9FAFB] rounded border border-[#E5E7EB]">
                      <div className="text-[10px] text-[#6B7280]">Test F1</div>
                      <div className="font-mono font-bold text-[#187A50]">{(activeModel.testMetrics.f1Score * 100).toFixed(0)}%</div>
                    </div>
                    <div className="p-2.5 bg-[#F9FAFB] rounded border border-[#E5E7EB]">
                      <div className="text-[10px] text-[#6B7280]">Test ROC-AUC</div>
                      <div className="font-mono font-bold text-[#1B6EC2]">{activeModel.testMetrics.rocAuc.toFixed(2)}</div>
                    </div>
                    <div className="p-2.5 bg-[#F9FAFB] rounded border border-[#E5E7EB]">
                      <div className="text-[10px] text-[#6B7280]">Splits (Tr/V/Te)</div>
                      <div className="font-mono font-bold text-[#17191D]">
                        {activeModel.splits.trainCount}/{activeModel.splits.validationCount}/{activeModel.splits.testCount}
                      </div>
                    </div>
                  </div>
                  <div className="h-44">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={featureChartData} layout="vertical" margin={{ left: 95 }}>
                        <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" horizontal={false} />
                        <XAxis type="number" stroke="#6B7280" fontSize={10} />
                        <YAxis type="category" dataKey="feature" stroke="#4B5563" fontSize={10} width={92} />
                        <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                        <Bar dataKey="weight" fill="#1B6EC2" radius={[0, 3, 3, 0]} name="Learned Weight" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                  <div className="text-[11px] text-[#B86E00] bg-[#FFFBEB] border border-[#FDE68A] rounded p-2">
                    Origin: <strong>{activeModel.datasetOrigin}</strong> (sha256:{activeModel.datasetChecksum}) — {activeModel.disclaimer}
                  </div>
                </div>

                <div className="lg:col-span-6 space-y-3 text-xs border-t lg:border-t-0 lg:border-l border-[#E5E7EB] pt-4 lg:pt-0 lg:pl-5">
                  <div className="font-bold text-[#17191D]">Interactive explainable predictor</div>
                  <div className="grid grid-cols-3 gap-2">
                    <label className="space-y-1">
                      <span className="text-[#6B7280]">Peak G</span>
                      <input
                        type="number"
                        step="0.1"
                        value={predG}
                        onChange={(e) => setPredG(Number(e.target.value))}
                        className="w-full h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#6B7280]">Gyro °/s</span>
                      <input
                        type="number"
                        value={predGyro}
                        onChange={(e) => setPredGyro(Number(e.target.value))}
                        className="w-full h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[#6B7280]">Speed km/h</span>
                      <input
                        type="number"
                        value={predSpeed}
                        onChange={(e) => setPredSpeed(Number(e.target.value))}
                        className="w-full h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono"
                      />
                    </label>
                  </div>
                  <button
                    onClick={() => void handlePredict()}
                    className="h-8 px-3 bg-[#17191D] hover:bg-[#25282D] text-white font-semibold rounded cursor-pointer"
                  >
                    Run Prediction
                  </button>
                  {prediction && (
                    <div className="p-3 bg-[#F9FAFB] border border-[#E5E7EB] rounded space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-[#17191D]">
                          {prediction.predictedCollision ? 'Collision Candidate' : 'Non-Collision / Nominal'}
                        </span>
                        <span className={`font-mono font-bold ${prediction.predictedCollision ? 'text-[#E52B32]' : 'text-[#187A50]'}`}>
                          p = {(prediction.probability * 100).toFixed(1)}% (thr {prediction.decisionThreshold})
                        </span>
                      </div>
                      <div className="space-y-1 text-[11px] font-mono text-[#4B5563]">
                        {prediction.contributions.slice(0, 4).map((c) => (
                          <div key={c.feature} className="flex justify-between">
                            <span>{c.feature} ({c.rawValue})</span>
                            <span className={c.contribution >= 0 ? 'text-[#E52B32]' : 'text-[#187A50]'}>
                              {c.contribution >= 0 ? '+' : ''}
                              {c.contribution.toFixed(2)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">High-risk corridor ranking</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Corridor</th>
                <th className="px-4 py-2.5 font-semibold text-right">Risk score</th>
                <th className="px-4 py-2.5 font-semibold text-right">Historical</th>
                <th className="px-4 py-2.5 font-semibold text-right">Simulated</th>
                <th className="px-4 py-2.5 font-semibold text-right">Avg resp</th>
                <th className="px-4 py-2.5 font-semibold">Peak window</th>
                <th className="px-5 py-2.5 font-semibold">Contributing factors</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {snapshot.hotspots.map((h) => (
                <tr key={h.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-semibold text-[#17191D]">{h.corridorName}</td>
                  <td className="px-4 py-3 text-right font-mono tabular-nums font-bold">
                    <span className={h.riskScore >= 80 ? 'text-[#E52B32]' : h.riskScore >= 70 ? 'text-[#B86E00]' : 'text-[#1B6EC2]'}>
                      {h.riskScore}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-[#17191D] tabular-nums">{h.historicalCount}</td>
                  <td className="px-4 py-3 text-right font-mono text-[#6B7280] tabular-nums">{h.simulatedCount}</td>
                  <td className="px-4 py-3 text-right font-mono text-[#17191D] tabular-nums">{h.avgResponseMin}m</td>
                  <td className="px-4 py-3 font-mono text-[#4B5563] tabular-nums">{h.peakWindow}</td>
                  <td className="px-5 py-3 text-[#4B5563]">{h.primaryFactors.join(' · ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 bg-[#F9FAFB]">
          <div>
            <h2 className="text-sm font-bold text-[#17191D]">Accident detector evaluation — rule-based vs trainable baseline</h2>
            <p className="text-xs text-[#6B7280]">
              Deterministic 60/40 split on {modelComparison[0].datasetLabel} ({modelComparison[0].trainCount} train / {modelComparison[0].testCount} test)
            </p>
          </div>
          <span className="text-[11px] font-mono font-semibold text-[#B86E00]">Calibration benchmark only</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Model</th>
                <th className="px-4 py-2.5 font-semibold text-right">Thresholds</th>
                <th className="px-4 py-2.5 font-semibold text-right">Precision</th>
                <th className="px-4 py-2.5 font-semibold text-right">Recall</th>
                <th className="px-4 py-2.5 font-semibold text-right">F1 Score</th>
                <th className="px-5 py-2.5 font-semibold text-right">Confusion Matrix (TP / FP / TN / FN)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {modelComparison.map((m) => (
                <tr key={m.modelType} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-semibold text-[#17191D]">{m.modelType}</td>
                  <td className="px-4 py-3 text-right font-mono text-[#4B5563] tabular-nums">
                    {m.learnedThresholdG.toFixed(1)}g · {m.learnedThresholdGyro}°/s
                  </td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-[#1B6EC2] tabular-nums">{(m.precision * 100).toFixed(0)}%</td>
                  <td className="px-4 py-3 text-right font-mono font-semibold text-[#1B6EC2] tabular-nums">{(m.recall * 100).toFixed(0)}%</td>
                  <td className="px-4 py-3 text-right font-mono font-bold text-[#187A50] tabular-nums">{(m.f1Score * 100).toFixed(0)}%</td>
                  <td className="px-5 py-3 text-right font-mono text-[#17191D] tabular-nums">
                    {m.confusionMatrix.truePositive} / {m.confusionMatrix.falsePositive} / {m.confusionMatrix.trueNegative} / {m.confusionMatrix.falseNegative}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-3 border-t border-[#E5E7EB] bg-[#F9FAFB] text-[11px] text-[#4B5563]">
          {modelComparison[0].disclaimer} Active rule-based thresholds mirror Settings ({snapshot.settings.impactThresholdG}g · {snapshot.settings.gyroThresholdDps}°/s); trainable baseline searches threshold pairs on the training split.
        </div>
      </section>
    </div>
  );
}
