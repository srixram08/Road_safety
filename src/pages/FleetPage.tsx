import { useMemo, useState } from 'react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { ambulanceStatusColorClass } from '../components/StatusText.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { rankAmbulances } from '../lib/engines.ts';
import type { AmbulanceStatus } from '../types/ecosystem.ts';

const STATUS_OPTIONS: AmbulanceStatus[] = [
  'Available',
  'Dispatched',
  'En Route',
  'At Incident',
  'Transporting Patient',
  'At Hospital',
  'Unavailable',
];

export function FleetPage() {
  const { snapshot, updateAmbulanceStatus, confirmDispatch } = useEcosystem();
  const pendingIncidents = snapshot.incidents.filter((i) => i.status === 'Confirmed');
  const [targetIncId, setTargetIncId] = useState(pendingIncidents[0]?.id || snapshot.incidents[0]?.id || '');

  const targetInc = snapshot.incidents.find((i) => i.id === targetIncId) ?? null;
  const ranked = useMemo(() => {
    if (!targetInc) return [];
    return rankAmbulances(targetInc, snapshot.ambulances, snapshot.settings);
  }, [snapshot.ambulances, snapshot.settings, targetInc]);

  const bestHosp = snapshot.hospitals.find((h) => h.acceptanceStatus === 'Accepting') ?? snapshot.hospitals[0];

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7">
          <EmergencyMap
            ambulances={snapshot.ambulances}
            incidents={snapshot.incidents.filter((i) => !['Resolved', 'False Alarm'].includes(i.status))}
            hospitals={snapshot.hospitals}
            heightClass="h-[360px]"
          />
        </div>

        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <div className="space-y-1">
            <h2 className="text-sm font-bold text-[#17191D]">Dispatch ranking engine</h2>
            <p className="text-xs text-[#6B7280] font-mono tabular-nums">
              Weights: ETA {snapshot.settings.dispatchWeights.eta}% · Eq {snapshot.settings.dispatchWeights.equipment}% · Crew {snapshot.settings.dispatchWeights.crew}%
            </p>
          </div>
          <select
            value={targetIncId}
            onChange={(e) => setTargetIncId(e.target.value)}
            className="w-full h-9 px-2.5 text-xs bg-[#F4F5F7] border border-[#D1D5DB] rounded-md text-[#17191D] focus:outline-none focus:border-[#238BFF]"
          >
            {snapshot.incidents.map((i) => (
              <option key={i.id} value={i.id}>
                {i.id} · {i.priority} · {i.status} · {i.locationName}
              </option>
            ))}
          </select>

          <div className="divide-y divide-[#E5E7EB] max-h-[230px] overflow-y-auto">
            {ranked.map((c, idx) => (
              <div key={c.ambulanceId} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-mono font-semibold text-[#17191D]">
                    #{idx + 1} {c.callsign}{' '}
                    <span className="font-sans text-[11px] font-normal text-[#6B7280]">· {c.availabilityLabel}</span>
                  </div>
                  <div className="text-[11px] text-[#4B5563] mt-0.5 truncate font-mono tabular-nums">
                    {c.eligible ? `${c.etaMinutes}m ETA · ${c.distanceKm} km · Score ${c.score}/100` : c.reasons[0]}
                  </div>
                </div>
                {c.eligible && targetInc && !['Resolved', 'False Alarm'].includes(targetInc.status) && bestHosp && (
                  <button
                    onClick={() => void confirmDispatch(targetInc.id, c.ambulanceId, bestHosp.id, idx > 0)}
                    className="px-2.5 py-1 text-[11px] font-semibold bg-[#238BFF] hover:bg-[#1B6EC2] text-white rounded shrink-0 cursor-pointer"
                  >
                    Dispatch
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Fleet Table */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Ambulance fleet registry ({snapshot.ambulances.length})</h2>
          <span className="text-xs text-[#6B7280]">Simulated GPS fleet</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Callsign</th>
                <th className="px-4 py-2.5 font-semibold">Class</th>
                <th className="px-4 py-2.5 font-semibold">Crew lead</th>
                <th className="px-4 py-2.5 font-semibold">Equipment</th>
                <th className="px-4 py-2.5 font-semibold">Mission</th>
                <th className="px-5 py-2.5 font-semibold">Operational status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {snapshot.ambulances.map((amb) => (
                <tr key={amb.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-mono font-bold text-[#17191D]">{amb.callsign}</td>
                  <td className="px-4 py-3 text-[#4B5563]">{amb.vehicleType}</td>
                  <td className="px-4 py-3 text-[#17191D]">{amb.crewLead}</td>
                  <td className="px-4 py-3 text-[#4B5563] max-w-xs truncate">{amb.equipment.join(' · ')}</td>
                  <td className="px-4 py-3 font-mono text-[#4B5563] tabular-nums">
                    {amb.currentIncidentId || 'Standby'}
                  </td>
                  <td className="px-5 py-3">
                    <select
                      value={amb.status}
                      onChange={(e) => void updateAmbulanceStatus(amb.id, e.target.value as AmbulanceStatus)}
                      className={`h-8 px-2 text-xs bg-[#F4F5F7] border border-[#D1D5DB] rounded font-semibold ${ambulanceStatusColorClass(amb.status)}`}
                    >
                      {STATUS_OPTIONS.map((st) => (
                        <option key={st} value={st} className="text-[#17191D]">
                          {st}
                        </option>
                      ))}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
