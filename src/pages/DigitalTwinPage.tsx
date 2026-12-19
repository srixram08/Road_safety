import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Box, Map as MapIcon, Pause, Play, RotateCcw } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { DigitalTwinScene } from '../components/three/DigitalTwinScene.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import type { DigitalTwinScenarioResult, IncidentPriority } from '../types/ecosystem.ts';
import { buildCorridorCoordinates, sampleRoutePosition } from '../lib/engines.ts';
import { COIMBATORE_CORRIDORS } from '../lib/seedData.ts';

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E5E7EB',
  borderRadius: 6,
  fontSize: 12,
  color: '#17191D',
  boxShadow: '0 4px 12px rgba(23, 25, 29, 0.08)',
};

export function DigitalTwinPage() {
  const { snapshot, simulationResults, runSimulation } = useEcosystem();

  const [scenarioName, setScenarioName] = useState('Avinashi Peak-Hour Multi-Collision');
  const [incidentCount, setIncidentCount] = useState(3);
  const [severity, setSeverity] = useState<IncidentPriority>('Critical');
  const [trafficLevel, setTrafficLevel] = useState<DigitalTwinScenarioResult['trafficLevel']>('Heavy');
  const [networkOutage, setNetworkOutage] = useState(false);
  const [ambulanceBreakdown, setAmbulanceBreakdown] = useState(true);
  const [hospitalRejection, setHospitalRejection] = useState(true);
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');
  const [playing, setPlaying] = useState(true);
  const [tick, setTick] = useState(0);

  const activeResult = simulationResults[0] ?? null;

  useEffect(() => {
    if (!playing || viewMode !== '2d') return;
    const id = setInterval(() => setTick((t) => (t + 0.04) % 1), 180);
    return () => clearInterval(id);
  }, [playing, viewMode]);

  const twinCorridor = buildCorridorCoordinates(
    [COIMBATORE_CORRIDORS[1].lat, COIMBATORE_CORRIDORS[1].lng],
    [COIMBATORE_CORRIDORS[0].lat, COIMBATORE_CORRIDORS[0].lng],
    0.18,
    24,
  );
  const twinBypass = buildCorridorCoordinates(
    [COIMBATORE_CORRIDORS[1].lat, COIMBATORE_CORRIDORS[1].lng],
    [COIMBATORE_CORRIDORS[0].lat, COIMBATORE_CORRIDORS[0].lng],
    -0.25,
    24,
  );
  const intelPos = sampleRoutePosition(twinBypass, Math.min(1, tick * 1.18));
  const nearPos = sampleRoutePosition(twinCorridor, tick);

  const simAmbulances = [
    {
      ...snapshot.ambulances[0],
      id: 'twin-intel',
      callsign: 'INTEL',
      status: 'En Route' as const,
      lat: intelPos[0],
      lng: intelPos[1],
    },
    {
      ...snapshot.ambulances[1],
      id: 'twin-near',
      callsign: 'NEAR',
      status: 'Available' as const,
      lat: nearPos[0],
      lng: nearPos[1],
    },
  ];

  const comparisonData = activeResult
    ? [
        {
          metric: 'Amb Travel (min)',
          Nearest: activeResult.nearestStrategy.ambulanceTravelMin,
          Intelligent: activeResult.intelligentStrategy.ambulanceTravelMin,
        },
        {
          metric: 'Hosp Travel (min)',
          Nearest: activeResult.nearestStrategy.hospitalTravelMin,
          Intelligent: activeResult.intelligentStrategy.hospitalTravelMin,
        },
        {
          metric: 'Total Resp (min)',
          Nearest: activeResult.nearestStrategy.totalResponseMin,
          Intelligent: activeResult.intelligentStrategy.totalResponseMin,
        },
      ]
    : [];

  const timeSavedMin = activeResult
    ? Number((activeResult.nearestStrategy.totalResponseMin - activeResult.intelligentStrategy.totalResponseMin).toFixed(2))
    : 0;
  const timeSavedPct = activeResult && activeResult.nearestStrategy.totalResponseMin > 0
    ? Math.round((timeSavedMin / activeResult.nearestStrategy.totalResponseMin) * 100)
    : 0;
  const suitGain = activeResult
    ? activeResult.intelligentStrategy.suitabilityPct - activeResult.nearestStrategy.suitabilityPct
    : 0;

  const handleStart = async () => {
    setPlaying(true);
    setTick(0);
    await runSimulation({
      scenarioName,
      incidentCount,
      severity,
      trafficLevel,
      networkOutage,
      ambulanceBreakdown,
      hospitalRejection,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#4B5563]">
          Interactive stress-test environment comparing <strong className="text-[#17191D]">Nearest Ambulance</strong> vs{' '}
          <strong className="text-[#1B6EC2]">Intelligent Ambulance-Hospital-Route Optimization</strong>. All outcomes are simulated.
        </p>
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-md border border-[#D1D5DB] overflow-hidden bg-white">
            <button
              onClick={() => setViewMode('3d')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === '3d' ? 'bg-[#17191D] text-white' : 'text-[#4B5563] hover:bg-[#F4F5F7]'
              }`}
            >
              <Box className="w-3.5 h-3.5" /> 3D Twin
            </button>
            <button
              onClick={() => setViewMode('2d')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold cursor-pointer ${
                viewMode === '2d' ? 'bg-[#17191D] text-white' : 'text-[#4B5563] hover:bg-[#F4F5F7]'
              }`}
            >
              <MapIcon className="w-3.5 h-3.5" /> 2D Map
            </button>
          </div>
          <button
            onClick={() => setPlaying((p) => !p)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded-md cursor-pointer"
          >
            {playing ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            {playing ? 'Pause' : 'Play'}
          </button>
          <button
            onClick={() => {
              setPlaying(false);
              setTick(0);
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#E5E7EB] text-[#6B7280] hover:text-[#17191D] rounded-md cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" /> Reset
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        {/* Scenario controls */}
        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <h2 className="text-sm font-bold text-[#17191D]">Scenario configurator</h2>
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Scenario label</span>
              <input
                value={scenarioName}
                onChange={(e) => setScenarioName(e.target.value)}
                className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Simultaneous incidents</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={incidentCount}
                  onChange={(e) => setIncidentCount(Math.max(1, Math.min(6, Number(e.target.value))))}
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Peak severity</span>
                <select
                  value={severity}
                  onChange={(e) => setSeverity(e.target.value as IncidentPriority)}
                  className="w-full h-9 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
                >
                  <option value="Critical">Critical</option>
                  <option value="High">High</option>
                  <option value="Moderate">Moderate</option>
                  <option value="Low">Low</option>
                </select>
              </label>
            </div>
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Traffic conditions</span>
              <select
                value={trafficLevel}
                onChange={(e) => setTrafficLevel(e.target.value as DigitalTwinScenarioResult['trafficLevel'])}
                className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
              >
                <option value="Light">Light</option>
                <option value="Moderate">Moderate</option>
                <option value="Heavy">Heavy</option>
                <option value="Gridlock">Gridlock</option>
              </select>
            </label>

            <label className="flex items-center gap-2.5 pt-1 text-[#17191D] cursor-pointer">
              <input
                type="checkbox"
                checked={networkOutage}
                onChange={(e) => setNetworkOutage(e.target.checked)}
                className="accent-[#F0A52B]"
              />
              Simulate network communication outage
            </label>
            <label className="flex items-center gap-2.5 text-[#17191D] cursor-pointer">
              <input
                type="checkbox"
                checked={ambulanceBreakdown}
                onChange={(e) => setAmbulanceBreakdown(e.target.checked)}
                className="accent-[#E52B32]"
              />
              Simulate ambulance mechanical breakdown
            </label>
            <label className="flex items-center gap-2.5 text-[#17191D] cursor-pointer">
              <input
                type="checkbox"
                checked={hospitalRejection}
                onChange={(e) => setHospitalRejection(e.target.checked)}
                className="accent-[#238BFF]"
              />
              Simulate primary hospital rejection
            </label>

            <button
              onClick={() => void handleStart()}
              className="w-full h-9 bg-[#E52B32] hover:bg-[#D02229] text-white font-bold rounded-md cursor-pointer mt-1"
            >
              Run Digital Twin Comparison
            </button>
          </div>
        </section>

        {/* Twin viewport (3D interactive Three.js or 2D Leaflet) */}
        <section className="lg:col-span-8">
          {viewMode === '3d' ? (
            <DigitalTwinScene
              incidentCount={incidentCount}
              trafficLevel={trafficLevel}
              networkOutage={networkOutage}
              ambulanceBreakdown={ambulanceBreakdown}
              hospitalRejection={hospitalRejection}
              playing={playing}
              heightClass="h-[370px] lg:h-[400px]"
              showDock
            />
          ) : (
            <EmergencyMap
              ambulances={simAmbulances}
              hospitals={snapshot.hospitals}
              incidents={snapshot.incidents.slice(0, incidentCount)}
              routes={[
                {
                  route: {
                    id: 'twin-r1',
                    label: 'Fastest Route',
                    distanceKm: 4.8,
                    etaMinutes: 7,
                    trafficStatus: 'Simulated Moderate',
                    coordinates: twinBypass,
                    source: 'Local Corridor Fallback',
                    corridorName: 'Intelligent Bypass',
                  },
                  color: '#238BFF',
                },
                {
                  route: {
                    id: 'twin-r2',
                    label: 'Alternative Route',
                    distanceKm: 4.2,
                    etaMinutes: 9,
                    trafficStatus: 'Simulated Heavy',
                    coordinates: twinCorridor,
                    source: 'Local Corridor Fallback',
                    corridorName: 'Direct Nearest Corridor',
                  },
                  color: '#F0A52B',
                  dashed: true,
                },
              ]}
              heightClass="h-[370px] lg:h-[400px]"
            />
          )}
        </section>
      </div>

      {/* Results & measurable before-and-after deltas */}
      {!activeResult ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-8 text-center text-sm text-[#6B7280] shadow-xs">
          Configure a scenario above and click <span className="text-[#17191D] font-semibold">Run Digital Twin Comparison</span> to generate side-by-side simulated performance metrics.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid sm:grid-cols-3 gap-4">
            <div className="bg-white border border-[#E5E7EB] rounded-lg p-4 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6B7280] uppercase">Simulated response time saved</div>
              <div className="text-2xl font-bold font-mono text-[#187A50] mt-1">
                {timeSavedMin > 0 ? `-${timeSavedMin}m (${timeSavedPct}%)` : `${timeSavedMin}m`}
              </div>
              <div className="text-[11px] text-[#6B7280] mt-0.5">Intelligent vs Nearest strategy</div>
            </div>
            <div className="bg-white border border-[#E5E7EB] rounded-lg p-4 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6B7280] uppercase">Hospital suitability delta</div>
              <div className="text-2xl font-bold font-mono text-[#1B6EC2] mt-1">
                {suitGain >= 0 ? `+${suitGain}%` : `${suitGain}%`}
              </div>
              <div className="text-[11px] text-[#6B7280] mt-0.5">Capability + bed match improvement</div>
            </div>
            <div className="bg-white border border-[#E5E7EB] rounded-lg p-4 shadow-xs">
              <div className="text-[11px] font-semibold text-[#6B7280] uppercase">Dispatch time reduction</div>
              <div className="text-2xl font-bold font-mono text-[#17191D] mt-1">
                -{activeResult.nearestStrategy.dispatchSec - activeResult.intelligentStrategy.dispatchSec}s
              </div>
              <div className="text-[11px] text-[#6B7280] mt-0.5">Automated joint scoring vs manual</div>
            </div>
          </div>

          <div className="grid lg:grid-cols-12 gap-5">
            <section className="lg:col-span-6 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#17191D]">Strategy comparison (simulated)</h2>
                <span className="text-[11px] text-[#6B7280]">{activeResult.scenarioName}</span>
              </div>
              <div className="h-60">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={comparisonData}>
                    <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="metric" stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} />
                    <YAxis stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} width={30} />
                    <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Nearest" fill="#F0A52B" radius={[3, 3, 0, 0]} name="Nearest Ambulance" />
                    <Bar dataKey="Intelligent" fill="#238BFF" radius={[3, 3, 0, 0]} name="Intelligent Optimization" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="grid grid-cols-2 gap-4 pt-3 border-t border-[#E5E7EB] text-xs">
                <div className="space-y-1">
                  <div className="text-[#B86E00] font-bold">
                    Nearest Ambulance · {activeResult.nearestStrategy.completionStatus ?? 'Complete'}
                  </div>
                  <div className="font-mono text-[#17191D] tabular-nums">
                    Dispatch {activeResult.nearestStrategy.dispatchSec}s · Suit. {activeResult.nearestStrategy.suitabilityPct}%
                  </div>
                  <div className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                    Util {activeResult.nearestStrategy.resourceUtilizationPct ?? 0}% · Unserved {activeResult.nearestStrategy.unservedIncidents ?? 0}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-[#1B6EC2] font-bold">
                    Intelligent Optimization · {activeResult.intelligentStrategy.completionStatus ?? 'Complete'}
                  </div>
                  <div className="font-mono text-[#17191D] tabular-nums">
                    Dispatch {activeResult.intelligentStrategy.dispatchSec}s · Suit. {activeResult.intelligentStrategy.suitabilityPct}%
                  </div>
                  <div className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                    Util {activeResult.intelligentStrategy.resourceUtilizationPct ?? 0}% · Unserved {activeResult.intelligentStrategy.unservedIncidents ?? 0}
                  </div>
                </div>
              </div>
            </section>

            <section className="lg:col-span-6 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-3 shadow-xs">
              <h2 className="text-sm font-bold text-[#17191D]">Simulation event timeline</h2>
              <div className="divide-y divide-[#E5E7EB] max-h-72 overflow-y-auto text-xs">
                {activeResult.events.map((ev, i) => (
                  <div key={i} className="py-2 flex items-start gap-3">
                    <span className="font-mono font-semibold text-[#6B7280] tabular-nums shrink-0 w-12">T+{ev.simSec}s</span>
                    <div className="space-y-0.5">
                      <span
                        className={`font-semibold ${
                          ev.strategy === 'Intelligent'
                            ? 'text-[#1B6EC2]'
                            : ev.strategy === 'Nearest'
                              ? 'text-[#B86E00]'
                              : 'text-[#17191D]'
                        }`}
                      >
                        {ev.strategy}
                      </span>
                      <p className="text-[#4B5563]">{ev.label}</p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
