import { useState } from 'react';
import { DataSourceTag, formatRelativeMin } from '../components/StatusText.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import type { HospitalAcceptanceStatus, HospitalMatchCandidate } from '../types/ecosystem.ts';

export function HospitalsPage() {
  const { snapshot, updateHospitalResources, submitHospitalResponse, notifyHospitalArrival } = useEcosystem();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [icuInput, setIcuInput] = useState(4);
  const [erInput, setErInput] = useState(3);
  const [totalBedsInput, setTotalBedsInput] = useState(24);
  const [readinessInput, setReadinessInput] = useState<'Ready' | 'Busy' | 'Diversion'>('Ready');
  const [acceptInput, setAcceptInput] = useState<'Accepting' | 'Conditional' | 'Closed'>('Accepting');
  const [rejectedAltsByInc, setRejectedAltsByInc] = useState<Record<string, HospitalMatchCandidate[]>>({});

  const activeAssigned = snapshot.incidents.filter(
    (i) => i.assignedHospitalId && !['Resolved', 'False Alarm'].includes(i.status),
  );

  const openVerify = (
    id: string,
    icu: number | null,
    er: number | null,
    totalBeds: number | null | undefined,
    ready: 'Ready' | 'Busy' | 'Diversion',
    acc: 'Accepting' | 'Conditional' | 'Closed',
  ) => {
    setEditingId(id);
    setIcuInput(icu ?? 2);
    setErInput(er ?? 3);
    setTotalBedsInput(totalBeds ?? 20);
    setReadinessInput(ready);
    setAcceptInput(acc);
  };

  return (
    <div className="space-y-6">
      <div className="text-xs text-[#4B5563]">
        Hospital profiles distinguish <DataSourceTag label="SIMULATED" /> seeded records from staff-verified capacity (<DataSourceTag label="LIVE" />). Unverified beds receive explicit ranking penalties.
      </div>

      {/* Incoming pre-notifications */}
      {activeAssigned.length > 0 && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-5 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB]">
            <h2 className="text-sm font-bold text-[#17191D]">Incoming advance notifications</h2>
          </div>
          <div className="divide-y divide-[#E5E7EB]">
            {activeAssigned.map((inc) => {
              const hosp = snapshot.hospitals.find((h) => h.id === inc.assignedHospitalId);
              if (!hosp) return null;
              const respStatus = inc.hospitalResponse?.status ?? 'Pending';
              const alts = rejectedAltsByInc[inc.id] ?? [];
              return (
                <div key={inc.id} className="px-5 py-3.5 space-y-2.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-4">
                    <div className="space-y-0.5 min-w-0">
                      <div className="font-semibold text-[#17191D]">
                        <span className="font-mono">{inc.id}</span> · {inc.priority} → {hosp.name}
                      </div>
                      <div className="text-[#4B5563]">
                        Current response:{' '}
                        <span
                          className={`font-semibold ${
                            respStatus === 'Accepted'
                              ? 'text-[#187A50]'
                              : respStatus === 'Rejected'
                                ? 'text-[#E52B32]'
                                : 'text-[#B86E00]'
                          }`}
                        >
                          {respStatus}
                        </span>{' '}
                        · {inc.hospitalResponse?.note}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        onClick={() => void notifyHospitalArrival(hosp.id, inc.id, inc.hospitalRoute?.etaMinutes)}
                        className="px-2.5 py-1.5 rounded text-xs font-semibold border border-[#238BFF]/40 text-[#1B6EC2] bg-[#F0F7FF] hover:bg-[#DBEAFE] cursor-pointer"
                      >
                        Send Arrival Alert
                      </button>
                      {(['Accepted', 'Update Requested', 'Rejected'] as HospitalAcceptanceStatus[]).map((action) => (
                        <button
                          key={action}
                          onClick={async () => {
                            const nextAlts = await submitHospitalResponse(
                              hosp.id,
                              inc.id,
                              action,
                              action === 'Accepted'
                                ? 'ED bay prepared for incoming unit.'
                                : action === 'Update Requested'
                                  ? 'Requesting patient vitals and ETA confirmation.'
                                  : 'Temporary diversion — reroute to alternate hospital.',
                            );
                            if (action === 'Rejected') {
                              setRejectedAltsByInc((prev) => ({ ...prev, [inc.id]: nextAlts }));
                            }
                          }}
                          className={`px-2.5 py-1.5 rounded text-xs font-semibold border cursor-pointer transition-colors ${
                            action === 'Accepted'
                              ? 'border-[#20A36B]/50 text-[#187A50] bg-[#F0F9F4] hover:bg-[#DCFCE7]'
                              : action === 'Rejected'
                                ? 'border-[#E52B32]/40 text-[#E52B32] bg-[#FEF2F2] hover:bg-[#FEE2E2]'
                                : 'border-[#D1D5DB] text-[#17191D] bg-white hover:bg-[#F4F5F7]'
                          }`}
                        >
                          {action === 'Accepted' ? 'Accept' : action === 'Rejected' ? 'Reject' : 'Request Update'}
                        </button>
                      ))}
                    </div>
                  </div>
                  {respStatus === 'Rejected' && alts.length > 0 && (
                    <div className="p-3 rounded-md bg-[#FEF2F2] border border-[#E52B32]/30 space-y-1.5">
                      <div className="font-bold text-[#E52B32]">Automatic alternative hospitals ranked for {inc.id}</div>
                      <div className="grid sm:grid-cols-3 gap-2 text-[11px]">
                        {alts.slice(0, 3).map((alt) => (
                          <div key={alt.hospitalId} className="p-2 rounded bg-white border border-[#E5E7EB]">
                            <div className="font-semibold text-[#17191D] truncate">{alt.name}</div>
                            <div className="font-mono text-[#1B6EC2] tabular-nums mt-0.5">
                              Score {alt.score}/100 · {alt.etaMinutes}m · {alt.distanceKm} km
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Hospital table */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Hospital network directory ({snapshot.hospitals.length})</h2>
        </div>
        <div className="divide-y divide-[#E5E7EB]">
          {snapshot.hospitals.map((h) => (
            <div key={h.id} className="p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="text-sm font-bold text-[#17191D]">{h.name}</span>
                    <DataSourceTag label={h.dataOrigin === 'VERIFIED_STAFF' ? 'LIVE' : 'SIMULATED'} />
                    <span className="text-[#D1D5DB]">·</span>
                    <span
                      className={`font-semibold ${
                        h.acceptanceStatus === 'Accepting'
                          ? 'text-[#187A50]'
                          : h.acceptanceStatus === 'Conditional'
                            ? 'text-[#B86E00]'
                            : 'text-[#E52B32]'
                      }`}
                    >
                      {h.acceptanceStatus}
                    </span>
                    <span className="text-[#D1D5DB]">·</span>
                    <span className="text-[#4B5563]">ED {h.edReadiness}</span>
                  </div>
                  <div className="text-xs text-[#4B5563]">
                    {h.address} · <span className="font-mono text-[#17191D]">{h.contactPhone}</span>
                  </div>
                  <div className="text-xs text-[#6B7280]">
                    Capabilities: {h.capabilities.join(' · ')}
                  </div>
                  {h.specialistsAvailable && h.specialistsAvailable.length > 0 && (
                    <div className="text-xs text-[#1B6EC2]">
                      Specialists on call: {h.specialistsAvailable.join(' · ')}
                    </div>
                  )}
                </div>

                <div className="flex flex-col items-end gap-1.5 text-xs">
                  <div className="font-mono tabular-nums font-semibold">
                    {h.resourcesVerified ? (
                      <span className="text-[#187A50]">
                        Verified ({h.erBaysAvailable} ER / {h.icuBedsAvailable} ICU{h.totalBedsAvailable ? ` / ${h.totalBedsAvailable} Total` : ''})
                      </span>
                    ) : (
                      <span className="text-[#B86E00]">Resources unverified</span>
                    )}
                  </div>
                  <div className="text-[11px] text-[#6B7280]">Updated {formatRelativeMin(h.lastVerifiedAt)}</div>
                  <button
                    onClick={() => openVerify(h.id, h.icuBedsAvailable, h.erBaysAvailable, h.totalBedsAvailable, h.edReadiness, h.acceptanceStatus)}
                    className="mt-1 px-3 py-1 text-xs font-semibold bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded cursor-pointer"
                  >
                    Verify / Update Capacity
                  </button>
                </div>
              </div>

              {editingId === h.id && (
                <div className="pt-3 border-t border-[#E5E7EB] flex flex-wrap items-end gap-3 text-xs">
                  <label className="space-y-1">
                    <span className="block text-[#4B5563] font-medium">ER bays</span>
                    <input
                      type="number"
                      min={0}
                      max={40}
                      value={erInput}
                      onChange={(e) => setErInput(Number(e.target.value))}
                      className="w-20 h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[#4B5563] font-medium">ICU beds</span>
                    <input
                      type="number"
                      min={0}
                      max={40}
                      value={icuInput}
                      onChange={(e) => setIcuInput(Number(e.target.value))}
                      className="w-20 h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[#4B5563] font-medium">Total beds</span>
                    <input
                      type="number"
                      min={0}
                      max={500}
                      value={totalBedsInput}
                      onChange={(e) => setTotalBedsInput(Number(e.target.value))}
                      className="w-20 h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[#4B5563] font-medium">ED readiness</span>
                    <select
                      value={readinessInput}
                      onChange={(e) => setReadinessInput(e.target.value as 'Ready' | 'Busy' | 'Diversion')}
                      className="h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
                    >
                      <option value="Ready">Ready</option>
                      <option value="Busy">Busy</option>
                      <option value="Diversion">Diversion</option>
                    </select>
                  </label>
                  <label className="space-y-1">
                    <span className="block text-[#4B5563] font-medium">Acceptance</span>
                    <select
                      value={acceptInput}
                      onChange={(e) => setAcceptInput(e.target.value as 'Accepting' | 'Conditional' | 'Closed')}
                      className="h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
                    >
                      <option value="Accepting">Accepting</option>
                      <option value="Conditional">Conditional</option>
                      <option value="Closed">Closed</option>
                    </select>
                  </label>
                  <button
                    onClick={() => {
                      void updateHospitalResources(h.id, {
                        erBaysAvailable: erInput,
                        icuBedsAvailable: icuInput,
                        totalBedsAvailable: totalBedsInput,
                        edReadiness: readinessInput,
                        acceptanceStatus: acceptInput,
                      });
                      setEditingId(null);
                    }}
                    className="h-8 px-3 bg-[#20A36B] hover:bg-[#187A50] text-white font-semibold rounded cursor-pointer"
                  >
                    Save Verified
                  </button>
                  <button
                    onClick={() => setEditingId(null)}
                    className="h-8 px-3 bg-white border border-[#D1D5DB] text-[#4B5563] hover:text-[#17191D] rounded cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
