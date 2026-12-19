import { useCallback, useEffect, useRef, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import type { RouteOption } from '../types/ecosystem.ts';

function isValidRoutePair(
  pair: { fastest?: RouteOption; alternative?: RouteOption } | null | undefined,
): pair is { fastest: RouteOption; alternative: RouteOption } {
  return Boolean(
    pair &&
      pair.fastest &&
      typeof pair.fastest.distanceKm === 'number' &&
      pair.alternative &&
      typeof pair.alternative.distanceKm === 'number',
  );
}

export function RoutingPage() {
  const { snapshot, updateSettings, optimizeRoute } = useEcosystem();
  const [ambId, setAmbId] = useState(snapshot.ambulances[0]?.id || '');
  const [incId, setIncId] = useState(snapshot.incidents[0]?.id || '');
  const [hospId, setHospId] = useState(snapshot.hospitals[0]?.id || '');
  const [ambToInc, setAmbToInc] = useState<{ fastest: RouteOption; alternative: RouteOption } | null>(null);
  const [incToHosp, setIncToHosp] = useState<{ fastest: RouteOption; alternative: RouteOption } | null>(null);
  const [busy, setBusy] = useState(false);
  const [routeError, setRouteError] = useState<string | null>(null);
  const requestSeqRef = useRef(0);

  // Keep selections valid if snapshot items change (e.g., after state init or demo reset)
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

  const recalculate = useCallback(async () => {
    if (!amb || !inc || !hosp) return;
    const seq = ++requestSeqRef.current;
    setBusy(true);
    setRouteError(null);
    try {
      const [r1, r2] = await Promise.all([
        optimizeRoute([amb.lat, amb.lng], [inc.lat, inc.lng], inc.corridor),
        optimizeRoute([inc.lat, inc.lng], [hosp.lat, hosp.lng], `${hosp.shortName} Approach`),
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
  }, [amb, hosp, inc, optimizeRoute]);

  useEffect(() => {
    void recalculate();
  }, [recalculate]);

  const routeOverlays = [
    ...(isValidRoutePair(ambToInc)
      ? [
          { route: ambToInc.fastest, color: '#238BFF' },
          { route: ambToInc.alternative, color: '#6B7280', dashed: true },
        ]
      : []),
    ...(isValidRoutePair(incToHosp) ? [{ route: incToHosp.fastest, color: '#20A36B' }] : []),
  ];

  return (
    <div className="space-y-5">
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <div>
            <h2 className="text-sm font-bold text-[#17191D]">Dynamic route parameters</h2>
            <p className="text-xs text-[#6B7280]">
              {snapshot.settings.osrmEnabled ? 'OSRM road geometry with corridor fallback' : 'Local corridor fallback active'} · Traffic is simulated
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
              <span className="text-[#4B5563] font-medium">Destination hospital (demo)</span>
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

          {isValidRoutePair(ambToInc) && isValidRoutePair(incToHosp) && (
            <div className="divide-y divide-[#E5E7EB] border-t border-[#E5E7EB] pt-2 text-xs">
              <div className="py-2.5 space-y-1">
                <div className="font-semibold text-[#1B6EC2]">Leg 1 · Fastest ambulance → incident</div>
                <div className="font-mono font-semibold text-[#17191D] tabular-nums">
                  {ambToInc.fastest.distanceKm} km · ETA {ambToInc.fastest.etaMinutes} min
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  {ambToInc.fastest.source} · {ambToInc.fastest.trafficStatus}
                </div>
              </div>
              <div className="py-2.5 space-y-1">
                <div className="font-semibold text-[#4B5563]">Alternative bypass route</div>
                <div className="font-mono text-[#17191D] tabular-nums">
                  {ambToInc.alternative.distanceKm} km · ETA {ambToInc.alternative.etaMinutes} min
                </div>
              </div>
              <div className="py-2.5 space-y-1">
                <div className="font-semibold text-[#187A50]">Leg 2 · Incident → hospital transport</div>
                <div className="font-mono font-semibold text-[#17191D] tabular-nums">
                  {incToHosp.fastest.distanceKm} km · ETA {incToHosp.fastest.etaMinutes} min
                </div>
                <div className="text-[11px] text-[#6B7280]">
                  Total mission transit: {(ambToInc.fastest.etaMinutes + incToHosp.fastest.etaMinutes).toFixed(1)} min (est.)
                </div>
              </div>
            </div>
          )}
        </section>

        <section className="lg:col-span-8">
          <EmergencyMap
            ambulances={amb ? [amb] : []}
            incidents={inc ? [inc] : []}
            hospitals={hosp ? [hosp] : []}
            routes={routeOverlays}
            heightClass="h-[520px]"
          />
        </section>
      </div>
    </div>
  );
}
