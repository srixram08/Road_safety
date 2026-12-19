import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { DataSourceTag } from '../components/StatusText.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import type { RouteOption } from '../types/ecosystem.ts';

function isValidRoutePair(
  pair: { fastest?: RouteOption; alternative?: RouteOption } | null | undefined,
): pair is { fastest: RouteOption; alternative: RouteOption; alternatives?: RouteOption[]; trafficProvider?: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE' } {
  return Boolean(
    pair &&
      pair.fastest &&
      typeof pair.fastest.distanceKm === 'number' &&
      pair.alternative &&
      typeof pair.alternative.distanceKm === 'number',
  );
}

export function RoutingPage() {
  const {
    snapshot,
    updateSettings,
    optimizeRoute,
    selectIncidentRoute,
    addRoadClosure,
    removeRoadClosure,
  } = useEcosystem();
  const [ambId, setAmbId] = useState(snapshot.ambulances[0]?.id || '');
  const [incId, setIncId] = useState(snapshot.incidents[0]?.id || '');
  const [hospId, setHospId] = useState(snapshot.hospitals[0]?.id || '');
  const [avoidHazards, setAvoidHazards] = useState(true);
  const [closureLabel, setClosureLabel] = useState('');
  const [ambToInc, setAmbToInc] = useState<{ fastest: RouteOption; alternative: RouteOption; alternatives?: RouteOption[]; trafficProvider?: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE' } | null>(null);
  const [incToHosp, setIncToHosp] = useState<{ fastest: RouteOption; alternative: RouteOption; alternatives?: RouteOption[]; trafficProvider?: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  useEffect(() => {
    if (!snapshot.ambulances.some((a) => a.id === ambId) && snapshot.ambulances[0]) {
      setAmbId(snapshot.ambulances[0].id);
    }
    if (!snapshot.incidents.some((i) => i.id === incId) && snapshot.incidents[0]) {
      setIncId(snapshot.incidents[0].id);
    }
    if (!snapshot.hospitals.some((h) => h.id === hospId) && snapshot.hospitals[0]) {
      setHospId(snapshot.hospitals[0].id);
    }
  }, [snapshot.ambulances, snapshot.incidents, snapshot.hospitals, ambId, incId, hospId]);

  const amb = snapshot.ambulances.find((a) => a.id === ambId);
  const inc = snapshot.incidents.find((i) => i.id === incId);
  const hosp = snapshot.hospitals.find((h) => h.id === hospId);
  const closures = snapshot.roadClosures ?? [];

  const recalculate = useCallback(async () => {
    if (!amb || !inc || !hosp) return;
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setRouteError(null);
    try {
      const [r1, r2] = await Promise.all([
        optimizeRoute([amb.lat, amb.lng], [inc.lat, inc.lng], inc.corridor, avoidHazards),
        optimizeRoute([inc.lat, inc.lng], [hosp.lat, hosp.lng], `${hosp.shortName} Approach`, avoidHazards),
      ]);
      if (seq !== requestSeqRef.current) return;
      if (isValidRoutePair(r1) && isValidRoutePair(r2)) {
        setAmbToInc(r1);
        setIncToHosp(r2);
      } else {
        setAmbToInc(null);
        setIncToHosp(null);
        setRouteError('Route service returned an incomplete response. Please try recalculating.');
      }
    } catch {
      if (seq !== requestSeqRef.current) return;
      setAmbToInc(null);
      setIncToHosp(null);
      setRouteError('Unable to calculate routes right now. Check connectivity and try again.');
    } finally {
      if (seq === requestSeqRef.current) {
        setBusy(false);
      }
    }
  }, [amb, avoidHazards, hosp, inc, optimizeRoute]);

  useEffect(() => {
    void recalculate();
  }, [recalculate]);

  const leg1List = ambToInc?.alternatives?.length ? ambToInc.alternatives : ambToInc ? [ambToInc.fastest, ambToInc.alternative] : [];
  const routeOverlays = [
    ...(leg1List[0] ? [{ route: leg1List[0], color: '#238BFF' }] : []),
    ...(leg1List[1] ? [{ route: leg1List[1], color: '#6B7280', dashed: true }] : []),
    ...(leg1List[2] ? [{ route: leg1List[2], color: '#F0A52B', dashed: true }] : []),
    ...(isValidRoutePair(incToHosp) ? [{ route: incToHosp.fastest, color: '#20A36B' }] : []),
  ];

  const handleAddClosure = async () => {
    if (!amb || !inc) return;
    const midLat = Number(((amb.lat + inc.lat) / 2).toFixed(5));
    const midLng = Number(((amb.lng + inc.lng) / 2).toFixed(5));
    const label = closureLabel.trim() || `${inc.corridor} Closure`;
    await addRoadClosure({
      label,
      lat: midLat,
      lng: midLng,
      radiusMeters: 400,
      reason: 'Operator-declared roadblock / obstruction',
    });
    setClosureLabel('');
  };

  return (
    <div className="space-y-5">
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <div>
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#17191D]">Dynamic route parameters</h2>
              <DataSourceTag
                label={ambToInc?.trafficProvider === 'LIVE_PROVIDER' ? 'LIVE' : 'SIMULATED'}
              />
            </div>
            <p className="text-xs text-[#6B7280] mt-0.5">
              {snapshot.settings.osrmEnabled ? 'OSRM road geometry + fallback' : 'Local corridor fallback'} · Traffic is{' '}
              {ambToInc?.trafficProvider === 'LIVE_PROVIDER' ? 'live feed' : 'simulated'}
            </p>
          </div>

          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Origin ambulance</span>
              <select
                value={ambId}
                onChange={(e) => setAmbId(e.target.value)}
                className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              >
                {snapshot.ambulances.map((a) => (
                  <option key={a.id} value={a.id}>{a.callsign} · {a.status}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Incident scene</span>
              <select
                value={incId}
                onChange={(e) => setIncId(e.target.value)}
                className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              >
                {snapshot.incidents.map((i) => (
                  <option key={i.id} value={i.id}>{i.id} · {i.locationName}</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Destination hospital</span>
              <select
                value={hospId}
                onChange={(e) => setHospId(e.target.value)}
                className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              >
                {snapshot.hospitals.map((h) => (
                  <option key={h.id} value={h.id}>{h.shortName} ({h.acceptanceStatus})</option>
                ))}
              </select>
            </label>
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between text-[#4B5563] font-medium">
                <span>Simulated traffic multiplier</span>
                <span className="font-mono font-bold text-[#17191D] tabular-nums">{snapshot.settings.trafficMultiplier.toFixed(2)}×</span>
              </div>
              <input
                type="range"
                min={0.8}
                max={2.1}
                step={0.05}
                value={snapshot.settings.trafficMultiplier}
                onChange={(e) => void updateSettings({ trafficMultiplier: Number(e.target.value) })}
                className="w-full accent-[#238BFF]"
              />
            </label>
            <label className="flex items-center gap-2 text-[#17191D] font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={avoidHazards}
                onChange={(e) => setAvoidHazards(e.target.checked)}
                className="accent-[#238BFF]"
              />
              Avoid active hazard zones &amp; road closures
            </label>
            <button
              onClick={() => void recalculate()}
              disabled={busy}
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 bg-[#17191D] hover:bg-[#25282D] disabled:opacity-50 text-white font-semibold rounded-md cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busy ? 'animate-spin' : ''}`} />
              Recalculate Routes
            </button>
          </div>

          {routeError && (
            <div className="p-3 rounded-md bg-[#FEF2F2] border border-[#E52B32]/40 text-xs text-[#E52B32]">
              {routeError}
            </div>
          )}

          {/* Road closures control */}
          <div className="pt-3 border-t border-[#E5E7EB] space-y-2 text-xs">
            <div className="font-semibold text-[#17191D]">Road closures ({closures.length})</div>
            <div className="flex gap-1.5">
              <input
                type="text"
                value={closureLabel}
                onChange={(e) => setClosureLabel(e.target.value)}
                placeholder="Closure label along route"
                className="flex-1 h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] placeholder:text-[#6B7280]"
              />
              <button
                onClick={() => void handleAddClosure()}
                className="px-2.5 h-8 bg-[#FFF8EB] border border-[#F0A52B]/70 text-[#9A5B00] font-semibold rounded cursor-pointer whitespace-nowrap"
              >
                Block Midpoint
              </button>
            </div>
            {closures.map((cls) => (
              <div key={cls.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
                <span className="truncate text-[#17191D] font-medium">{cls.label}</span>
                <button
                  onClick={() => void removeRoadClosure(cls.id)}
                  className="text-[#6B7280] hover:text-[#E52B32] cursor-pointer"
                  aria-label={`Remove ${cls.label}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="lg:col-span-8 space-y-4">
          <EmergencyMap
            ambulances={amb ? [amb] : []}
            incidents={inc ? [inc] : []}
            hospitals={hosp ? [hosp] : []}
            hazards={snapshot.hazards}
            routes={routeOverlays}
            heightClass="h-[440px]"
          />

          {/* Alternative Routes Comparison Table */}
          {leg1List.length > 0 && isValidRoutePair(incToHosp) && (
            <div className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
              <div className="px-4 py-2.5 border-b border-[#E5E7EB] bg-[#F9FAFB] flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-[#17191D]">Leg 1 Route Alternatives (Ambulance → Incident)</span>
                <span className="text-[#6B7280] font-mono tabular-nums">
                  Leg 2 Hospital: {incToHosp.fastest.distanceKm} km · {incToHosp.fastest.etaMinutes} min
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-[11px]">
                  <thead>
                    <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-left text-[#6B7280]">
                      <th className="px-3 py-2 font-semibold">Route</th>
                      <th className="px-3 py-2 font-semibold text-right">Dist.</th>
                      <th className="px-3 py-2 font-semibold text-right">ETA</th>
                      <th className="px-3 py-2 font-semibold">Hazards</th>
                      <th className="px-3 py-2 font-semibold">Closures</th>
                      <th className="px-3 py-2 font-semibold">Source</th>
                      <th className="px-3 py-2 font-semibold text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]">
                    {leg1List.map((r, idx) => (
                      <tr key={r.id} className={idx === 0 ? 'bg-[#F0F7FF]' : 'hover:bg-[#F9FAFB]'}>
                        <td className="px-3 py-2 font-semibold text-[#17191D]">{r.label}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">{r.distanceKm} km</td>
                        <td className="px-3 py-2 text-right font-mono font-bold tabular-nums text-[#1B6EC2]">{r.etaMinutes}m</td>
                        <td className="px-3 py-2 font-mono tabular-nums text-[#B86E00]">{r.hazardsCrossed ?? 0}</td>
                        <td className="px-3 py-2 font-semibold">
                          <span className={r.avoidsClosures === false ? 'text-[#E52B32]' : 'text-[#187A50]'}>
                            {r.avoidsClosures === false ? 'Crosses closure' : 'Clear'}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-[#6B7280]">{r.source}</td>
                        <td className="px-3 py-2 text-right">
                          {inc && (
                            <button
                              onClick={() => void selectIncidentRoute(inc.id, r, 'scene')}
                              className="px-2 py-0.5 bg-white border border-[#D1D5DB] hover:border-[#17191D] text-[#17191D] font-semibold rounded cursor-pointer"
                            >
                              {inc.selectedRouteId === r.id ? 'Selected' : 'Apply'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
