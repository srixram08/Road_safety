import { useState } from 'react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { priorityColorClass } from '../components/StatusText.tsx';

export function HazardsPage() {
  const { snapshot, broadcastHazard } = useEcosystem();
  const activeIncidents = snapshot.incidents.filter((i) => !['Resolved', 'False Alarm'].includes(i.status));
  const [selectedIncId, setSelectedIncId] = useState(activeIncidents[0]?.id || snapshot.incidents[0]?.id || '');
  const [radiusMeters, setRadiusMeters] = useState(350);
  const [ledMessage, setLedMessage] = useState(
    'WARNING: Accident reported ahead. Exercise caution and keep emergency lane clear.',
  );

  return (
    <div className="space-y-6">
      <div className="text-xs text-[#9A5B00] bg-[#FFF8EB] border border-[#F0A52B]/60 rounded-md px-4 py-2.5 font-medium">
        Simulated infrastructure preview: roadside LED boards and nearby vehicle proximity counts are simulated and are not connected to live municipal traffic signals.
      </div>

      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7">
          <EmergencyMap
            incidents={activeIncidents}
            hazards={snapshot.hazards}
            heightClass="h-[380px]"
          />
        </div>

        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <h2 className="text-sm font-bold text-[#17191D]">Simulate roadside warning broadcast</h2>
          <div className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Target incident zone</span>
              <select
                value={selectedIncId}
                onChange={(e) => setSelectedIncId(e.target.value)}
                className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              >
                {snapshot.incidents.map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.id} · {i.locationName}
                  </option>
                ))}
              </select>
            </label>
            <label className="block space-y-1">
              <div className="flex justify-between text-[#4B5563] font-medium">
                <span>Risk radius</span>
                <span className="font-mono font-bold text-[#17191D] tabular-nums">{radiusMeters} m</span>
              </div>
              <input
                type="range"
                min={100}
                max={800}
                step={50}
                value={radiusMeters}
                onChange={(e) => setRadiusMeters(Number(e.target.value))}
                className="w-full accent-[#F0A52B]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">LED warning message</span>
              <textarea
                rows={3}
                value={ledMessage}
                onChange={(e) => setLedMessage(e.target.value)}
                className="w-full p-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] resize-none focus:outline-none focus:border-[#238BFF]"
              />
            </label>
            <button
              onClick={() => void broadcastHazard(selectedIncId, radiusMeters, ledMessage)}
              className="w-full h-9 bg-[#F0A52B] hover:bg-[#D9911E] text-[#17191D] font-bold rounded-md cursor-pointer"
            >
              Update Simulated Warning Board
            </button>
          </div>
        </section>
      </div>

      {/* Realistic dark-graphite simulated LED warning boards */}
      <section className="grid md:grid-cols-2 gap-4">
        {snapshot.hazards
          .filter((h) => h.active)
          .map((haz) => (
            <div key={haz.id} className="bg-[#17191D] border border-[#2D3139] rounded-lg p-5 space-y-3 shadow-sm">
              <div className="flex items-center justify-between text-xs">
                <span className="font-mono text-[#9CA3AF] tabular-nums">{haz.incidentId} · Radius {haz.radiusMeters}m</span>
                <span className={`font-semibold ${priorityColorClass(haz.severity)}`}>{haz.severity}</span>
              </div>
              <div className="font-mono text-sm leading-relaxed text-[#F0A52B] bg-black/70 border border-[#F0A52B]/40 rounded p-3.5 tracking-wide">
                {haz.ledMessage}
              </div>
              <div className="flex items-center justify-between text-[11px] text-[#9CA3AF]">
                <span>{haz.locationName}</span>
                <span className="font-mono tabular-nums">{haz.nearbyVehiclesCount} nearby vehicles (simulated)</span>
              </div>
            </div>
          ))}
      </section>
    </div>
  );
}
