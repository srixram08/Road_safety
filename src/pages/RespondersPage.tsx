import { useState } from 'react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { haversineKm } from '../lib/engines.ts';

export function RespondersPage() {
  const { snapshot, registerResponder, toggleResponderAvailability, respondAsFirstResponder } = useEcosystem();
  const activeInc = snapshot.incidents.find((i) => !['Resolved', 'False Alarm'].includes(i.status)) ?? snapshot.incidents[0];

  const [name, setName] = useState('');
  const [qualification, setQualification] = useState('First Aid & CPR Certified');
  const [area, setArea] = useState('Peelamedu');

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    await registerResponder({
      name: name.trim(),
      qualification: qualification.trim(),
      area: area.trim(),
      lat: 11.0168 + (Math.random() - 0.5) * 0.03,
      lng: 76.9685 + (Math.random() - 0.5) * 0.03,
    });
    setName('');
  };

  return (
    <div className="space-y-6">
      <div className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 space-y-5">
          <EmergencyMap
            responders={snapshot.responders}
            incidents={activeInc ? [activeInc] : []}
            heightClass="h-[340px]"
          />

          <div className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-2.5 shadow-xs">
            <h2 className="text-sm font-bold text-[#17191D]">First-aid guidance placeholder</h2>
            <p className="text-xs font-semibold text-[#B86E00]">
              Medically reviewed validation required prior to field deployment — placeholder checklist only.
            </p>
            <ul className="text-xs text-[#4B5563] space-y-1.5 list-disc pl-4 leading-relaxed">
              <li>Assess roadway traffic danger before approaching any vehicle; wear high-visibility gear.</li>
              <li>Do not move occupants unless immediate fire or secondary collision danger exists.</li>
              <li>Share only anonymized scene safety updates with dispatch until ambulance crew arrives.</li>
            </ul>
            <p className="text-[11px] text-[#6B7280]">
              Victim privacy: personal identity and contact details are withheld from community responders.
            </p>
          </div>
        </div>

        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <h2 className="text-sm font-bold text-[#17191D]">Register community responder</h2>
          <form onSubmit={(e) => void handleRegister(e)} className="space-y-3 text-xs">
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Full name</span>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g., S. Pradeep"
                className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] placeholder:text-[#6B7280] focus:outline-none focus:border-[#238BFF]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Qualification / training</span>
              <input
                value={qualification}
                onChange={(e) => setQualification(e.target.value)}
                className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              />
            </label>
            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Coverage area</span>
              <input
                value={area}
                onChange={(e) => setArea(e.target.value)}
                className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] focus:outline-none focus:border-[#238BFF]"
              />
            </label>
            <button
              type="submit"
              className="w-full h-9 bg-[#17191D] hover:bg-[#25282D] text-white font-semibold rounded-md cursor-pointer"
            >
              Add Volunteer Responder
            </button>
          </form>
        </section>
      </div>

      {/* Responder directory */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Nearby volunteer grid ({snapshot.responders.length})</h2>
          <span className="text-xs text-[#6B7280]">
            Distance relative to {activeInc ? activeInc.id : 'city center'}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Responder</th>
                <th className="px-4 py-2.5 font-semibold">Qualification</th>
                <th className="px-4 py-2.5 font-semibold">Area</th>
                <th className="px-4 py-2.5 font-semibold text-right">Distance</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-5 py-2.5 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {snapshot.responders.map((r) => {
                const dist = activeInc ? haversineKm(r.lat, r.lng, activeInc.lat, activeInc.lng) : 0;
                return (
                  <tr key={r.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-3 font-semibold text-[#17191D]">{r.name}</td>
                    <td className="px-4 py-3 text-[#4B5563]">{r.qualification}</td>
                    <td className="px-4 py-3 text-[#4B5563]">{r.area}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#1B6EC2] tabular-nums">{dist.toFixed(1)} km</td>
                    <td className="px-4 py-3">
                      <span className={`font-semibold ${r.responseStatus === 'Accepted' || r.responseStatus === 'On Scene' ? 'text-[#187A50]' : r.available ? 'text-[#1B6EC2]' : 'text-[#6B7280]'}`}>
                        {r.available ? r.responseStatus : 'Unavailable'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        onClick={() => void toggleResponderAvailability(r.id, !r.available)}
                        className="px-2 py-1 bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded font-medium cursor-pointer"
                      >
                        {r.available ? 'Set Offline' : 'Set Ready'}
                      </button>
                      {r.available && activeInc && (
                        <>
                          <button
                            onClick={() => void respondAsFirstResponder(r.id, 'Accepted', activeInc.id)}
                            className="px-2 py-1 bg-[#20A36B] hover:bg-[#187A50] text-white font-semibold rounded cursor-pointer"
                          >
                            Accept
                          </button>
                          <button
                            onClick={() => void respondAsFirstResponder(r.id, 'Declined', activeInc.id)}
                            className="px-2 py-1 bg-[#FEF2F2] border border-[#E52B32]/40 text-[#E52B32] hover:bg-[#FEE2E2] font-semibold rounded cursor-pointer"
                          >
                            Decline
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
