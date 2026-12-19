import { useMemo } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { evaluateBaselineAccidentModel } from '../lib/engines.ts';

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
  const { snapshot } = useEcosystem();

  const modelComparison = useMemo(() => {
    const ruleBased = evaluateBaselineAccidentModel(undefined, {
      g: snapshot.settings.impactThresholdG,
      gyro: snapshot.settings.gyroThresholdDps,
    });
    const trainableBaseline = evaluateBaselineAccidentModel();
    return [ruleBased, trainableBaseline];
  }, [snapshot.settings.impactThresholdG, snapshot.settings.gyroThresholdDps]);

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
          Explainable road-risk scoring combining historical baseline records and simulated incidents. Predictions are labeled separately from historical counts.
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
