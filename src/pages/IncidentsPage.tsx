import { useEffect, useMemo, useState } from 'react';
import { Check, Search, ShieldAlert, X } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import {
  formatTimeShort,
  incidentStatusColorClass,
  priorityColorClass,
} from '../components/StatusText.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { optimizeDispatchCombinations, rankAmbulances, rankHospitals } from '../lib/engines.ts';
import type { IncidentPriority, IncidentStatus } from '../types/ecosystem.ts';

const STATUS_FILTERS: ('All' | IncidentStatus)[] = [
  'All',
  'Pending Verification',
  'Confirmed',
  'En Route',
  'At Incident',
  'Transporting Patient',
  'At Hospital',
  'Resolved',
];

const NEXT_STATUS_OPTIONS: Record<IncidentStatus, IncidentStatus[]> = {
  Detected: ['Pending Verification'],
  'Pending Verification': ['Confirmed', 'False Alarm'],
  Confirmed: ['En Route', 'False Alarm'],
  Dispatched: ['En Route'],
  'En Route': ['At Incident'],
  'At Incident': ['Transporting Patient'],
  'Transporting Patient': ['At Hospital'],
  'At Hospital': ['Resolved'],
  Resolved: [],
  'False Alarm': [],
};

export function IncidentsPage() {
  const {
    snapshot,
    selectedIncidentId,
    setSelectedIncidentId,
    verifyIncident,
    confirmDispatch,
    updateIncidentStatus,
    submitHospitalResponse,
  } = useEcosystem();

  const [filter, setFilter] = useState<'All' | IncidentStatus>('All');
  const [search, setSearch] = useState('');
  const [priorityChoice, setPriorityChoice] = useState<IncidentPriority>('Critical');
  const [chosenAmbId, setChosenAmbId] = useState('');
  const [chosenHospId, setChosenHospId] = useState('');

  const filtered = useMemo(() => {
    return snapshot.incidents.filter((inc) => {
      if (filter !== 'All' && inc.status !== filter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        return (
          inc.id.toLowerCase().includes(q) ||
          inc.title.toLowerCase().includes(q) ||
          inc.locationName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [filter, search, snapshot.incidents]);

  const activeIncident = useMemo(
    () => snapshot.incidents.find((i) => i.id === selectedIncidentId) ?? filtered[0] ?? null,
    [filtered, selectedIncidentId, snapshot.incidents],
  );

  const ambCandidates = useMemo(() => {
    if (!activeIncident) return [];
    return rankAmbulances(activeIncident, snapshot.ambulances, snapshot.settings);
  }, [activeIncident, snapshot.ambulances, snapshot.settings]);

  const hospCandidates = useMemo(() => {
    if (!activeIncident) return [];
    return rankHospitals(activeIncident, snapshot.hospitals, snapshot.settings.trafficMultiplier);
  }, [activeIncident, snapshot.hospitals, snapshot.settings.trafficMultiplier]);

  const jointOptions = useMemo(() => {
    if (!activeIncident) return [];
    const rejectedIds =
      activeIncident.hospitalResponse?.status === 'Rejected' && activeIncident.assignedHospitalId
        ? [activeIncident.assignedHospitalId]
        : [];
    return optimizeDispatchCombinations(
      activeIncident,
      snapshot.ambulances,
      snapshot.hospitals,
      snapshot.settings,
      rejectedIds,
    );
  }, [activeIncident, snapshot.ambulances, snapshot.hospitals, snapshot.settings]);

  useEffect(() => {
    if (!activeIncident) return;
    setPriorityChoice(activeIncident.priority);
    const bestAmb = ambCandidates.find((a) => a.eligible)?.ambulanceId ?? '';
    const bestHosp = hospCandidates.find((h) => h.acceptanceStatus !== 'Closed')?.hospitalId ?? '';
    setChosenAmbId(activeIncident.assignedAmbulanceId || bestAmb);
    setChosenHospId(activeIncident.assignedHospitalId || bestHosp);
  }, [activeIncident?.id, activeIncident?.assignedAmbulanceId, activeIncident?.assignedHospitalId, activeIncident?.priority]);

  const routeOverlays = useMemo(() => {
    if (!activeIncident) return [];
    const list: { route: NonNullable<typeof activeIncident.activeRoute>; color: string; dashed?: boolean }[] = [];
    if (activeIncident.activeRoute) list.push({ route: activeIncident.activeRoute, color: '#238BFF' });
    if (activeIncident.altRoute) list.push({ route: activeIncident.altRoute, color: '#6B7280', dashed: true });
    if (activeIncident.hospitalRoute) list.push({ route: activeIncident.hospitalRoute, color: '#20A36B', dashed: true });
    return list;
  }, [activeIncident]);

  const assignedAmb = snapshot.ambulances.find((a) => a.id === activeIncident?.assignedAmbulanceId);
  const assignedHosp = snapshot.hospitals.find((h) => h.id === activeIncident?.assignedHospitalId);
  const bestAmbId = ambCandidates.find((a) => a.eligible)?.ambulanceId;

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="relative w-full md:max-w-xs">
          <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search ID, title, or corridor..."
            className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-[#D1D5DB] rounded-md text-[#17191D] placeholder:text-[#6B7280] focus:outline-none focus:border-[#238BFF]"
          />
        </div>
        <div className="flex items-center gap-1 overflow-x-auto pb-1">
          {STATUS_FILTERS.map((st) => (
            <button
              key={st}
              onClick={() => setFilter(st)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                filter === st
                  ? 'bg-[#17191D] text-white'
                  : 'text-[#4B5563] hover:text-[#17191D] hover:bg-[#E5E7EB]/60'
              }`}
            >
              {st}
            </button>
          ))}
        </div>
      </div>

      {/* Main split */}
      <div className="grid lg:grid-cols-12 gap-5 items-start">
        {/* Incident list */}
        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between text-xs bg-[#F9FAFB]">
            <span className="font-bold text-[#17191D]">Incidents ({filtered.length})</span>
            <span className="text-[#6B7280]">Live synchronized</span>
          </div>
          <div className="divide-y divide-[#E5E7EB] max-h-[720px] overflow-y-auto">
            {filtered.length === 0 ? (
              <div className="p-6 text-xs text-[#6B7280] text-center">No incidents match the selected filter.</div>
            ) : (
              filtered.map((inc) => {
                const selected = activeIncident?.id === inc.id;
                return (
                  <button
                    key={inc.id}
                    onClick={() => setSelectedIncidentId(inc.id)}
                    className={`w-full text-left px-4 py-3 transition-colors cursor-pointer space-y-1 ${
                      selected ? 'bg-[#F4F5F7]' : 'hover:bg-[#F9FAFB]'
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-mono font-semibold text-[#17191D] tabular-nums">
                        {inc.id}{' '}
                        <span className="text-[#D1D5DB]">·</span>{' '}
                        <span className={priorityColorClass(inc.priority)}>{inc.priority}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[#6B7280] tabular-nums">
                        {formatTimeShort(inc.detectedAt)}
                      </span>
                    </div>
                    <div className="text-[13px] font-semibold text-[#17191D] truncate">{inc.title}</div>
                    <div className="text-xs text-[#4B5563] truncate">{inc.locationName}</div>
                    <div className="flex items-center gap-2 text-[11px]">
                      <span className={`font-medium ${incidentStatusColorClass(inc.status)}`}>{inc.status}</span>
                      <span className="text-[#D1D5DB]">·</span>
                      <span className="text-[#6B7280]">{inc.source}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Active Incident Workbench */}
        <section className="lg:col-span-8 space-y-5">
          {!activeIncident ? (
            <div className="bg-white border border-[#E5E7EB] rounded-lg p-10 text-center text-sm text-[#6B7280] shadow-xs">
              Select an incident to inspect verification evidence, AI priority reasoning, dispatch ranking, and route telemetry.
            </div>
          ) : (
            <>
              {/* Header & Status Progression */}
              <div className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono font-bold text-[#17191D] tabular-nums">{activeIncident.id}</span>
                      <span className="text-[#D1D5DB]">·</span>
                      <span className={`font-semibold ${priorityColorClass(activeIncident.priority)}`}>
                        {activeIncident.priority} priority
                      </span>
                      <span className="text-[#D1D5DB]">·</span>
                      <span className={`font-medium ${incidentStatusColorClass(activeIncident.status)}`}>{activeIncident.status}</span>
                      <span className="text-[#D1D5DB]">·</span>
                      <span className="text-[#6B7280]">{activeIncident.isSimulated ? 'Simulated event' : 'Live hardware'}</span>
                    </div>
                    <h2 className="text-lg font-bold text-[#17191D]">{activeIncident.title}</h2>
                    <p className="text-xs text-[#4B5563]">
                      {activeIncident.locationName} · GPS{' '}
                      <span className="font-mono tabular-nums text-[#17191D]">
                        {activeIncident.lat.toFixed(4)}, {activeIncident.lng.toFixed(4)}
                      </span>
                    </p>
                  </div>

                  {/* Lifecycle action buttons */}
                  <div className="flex flex-wrap items-center gap-2">
                    {NEXT_STATUS_OPTIONS[activeIncident.status]
                      .filter((st) => st !== 'False Alarm' && activeIncident.status !== 'Pending Verification')
                      .map((nextSt) => (
                        <button
                          key={nextSt}
                          onClick={() => void updateIncidentStatus(activeIncident.id, nextSt)}
                          className="px-3.5 py-1.5 text-xs font-semibold bg-[#238BFF] hover:bg-[#1B6EC2] text-white rounded-md transition-colors cursor-pointer"
                        >
                          Advance to {nextSt}
                        </button>
                      ))}
                  </div>
                </div>

                {/* Verification Gate */}
                {activeIncident.status === 'Pending Verification' && (
                  <div className="p-4 rounded-md bg-[#FFF8EB] border border-[#F0A52B]/60 space-y-3">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 text-[#B86E00] shrink-0 mt-0.5" />
                      <div className="text-xs space-y-1">
                        <div className="font-bold text-[#9A5B00]">
                          Human verification required before dispatch
                        </div>
                        <p className="text-[#4B5563]">
                          Sensor evidence alone never triggers an automatic confirmed emergency. Review the telemetry below and confirm or cancel as false alarm.
                        </p>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="text-xs text-[#17191D] font-medium flex items-center gap-2">
                        Final priority:
                        <select
                          value={priorityChoice}
                          onChange={(e) => setPriorityChoice(e.target.value as IncidentPriority)}
                          className="h-8 px-2 text-xs bg-white border border-[#D1D5DB] rounded text-[#17191D]"
                        >
                          <option value="Critical">Critical</option>
                          <option value="High">High</option>
                          <option value="Moderate">Moderate</option>
                          <option value="Low">Low</option>
                        </select>
                      </label>
                      <button
                        onClick={() => void verifyIncident(activeIncident.id, 'confirm', priorityChoice)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#20A36B] hover:bg-[#187A50] text-white rounded-md cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" /> Confirm Emergency
                      </button>
                      <button
                        onClick={() => void verifyIncident(activeIncident.id, 'cancel')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-white border border-[#D1D5DB] text-[#4B5563] hover:text-[#17191D] hover:bg-[#F4F5F7] rounded-md cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" /> Cancel False Alarm
                      </button>
                    </div>
                  </div>
                )}

                {/* Map */}
                <EmergencyMap
                  incidents={[activeIncident]}
                  ambulances={assignedAmb ? [assignedAmb] : snapshot.ambulances.filter((a) => a.status === 'Available')}
                  hospitals={assignedHosp ? [assignedHosp] : snapshot.hospitals}
                  routes={routeOverlays}
                  selectedIncidentId={activeIncident.id}
                  center={[activeIncident.lat, activeIncident.lng]}
                  zoom={13}
                  heightClass="h-[260px]"
                />
              </div>

              {/* Explainable AI Priority Assessment */}
              <div className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-[#17191D]">AI-assisted priority assessment</h3>
                    <p className="text-xs text-[#4B5563] mt-0.5">
                      Explainable factor breakdown · Recommended:{' '}
                      <span className={`font-semibold ${priorityColorClass(activeIncident.assessment.recommendedPriority)}`}>
                        {activeIncident.assessment.recommendedPriority}
                      </span>{' '}
                      · Score <span className="font-mono tabular-nums font-semibold text-[#17191D]">{activeIncident.assessment.score}/100</span>{' '}
                      · Confidence{' '}
                      <span className="font-mono tabular-nums font-semibold text-[#1B6EC2]">{activeIncident.assessment.confidencePct}%</span>{' '}
                      · Uncertainty: {activeIncident.assessment.uncertaintyLabel}
                    </p>
                  </div>
                </div>
                <p className="text-xs text-[#4B5563] leading-relaxed">{activeIncident.assessment.explanation}</p>
                <div className="divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
                  {activeIncident.assessment.factors.map((f) => (
                    <div key={f.label} className="py-2 flex items-center justify-between gap-4 text-xs">
                      <div className="min-w-0">
                        <span className="text-[#17191D] font-semibold">{f.label}</span>
                        <span className="text-[#6B7280]"> · {f.evidence}</span>
                      </div>
                      <span className="font-mono font-semibold text-[#1B6EC2] tabular-nums shrink-0">+{f.contribution} pts</span>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-[#6B7280]">{activeIncident.assessment.disclaimer}</p>
              </div>

              {/* Intelligent Dispatch & Hospital Matching */}
              {activeIncident.verificationStatus === 'Verified' &&
                !['Resolved', 'False Alarm'].includes(activeIncident.status) && (
                  <div className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h3 className="text-sm font-bold text-[#17191D]">Intelligent dispatch &amp; hospital matching</h3>
                        <p className="text-xs text-[#6B7280]">
                          Evaluates ETA, equipment suitability, crew capability, verified hospital beds, and acceptance status
                        </p>
                      </div>
                      {assignedAmb && assignedHosp && (
                        <span className="text-xs text-[#187A50] font-semibold">
                          Active: {assignedAmb.callsign} → {assignedHosp.shortName}
                        </span>
                      )}
                    </div>

                    <div className="grid md:grid-cols-2 gap-4">
                      {/* Ambulance candidates */}
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-[#17191D]">Ranked ambulance candidates</div>
                        <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-md bg-[#F9FAFB] overflow-hidden">
                          {ambCandidates.slice(0, 5).map((cand) => (
                            <label
                              key={cand.ambulanceId}
                              className={`flex items-start gap-2.5 p-2.5 text-xs ${
                                cand.eligible ? 'cursor-pointer hover:bg-[#F4F5F7]' : 'opacity-45 cursor-not-allowed'
                              }`}
                            >
                              <input
                                type="radio"
                                name="amb-choice"
                                disabled={!cand.eligible}
                                checked={chosenAmbId === cand.ambulanceId}
                                onChange={() => setChosenAmbId(cand.ambulanceId)}
                                className="mt-0.5 accent-[#238BFF]"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-mono font-semibold text-[#17191D]">
                                    {cand.callsign}
                                    {cand.ambulanceId === bestAmbId && (
                                      <span className="ml-2 font-sans text-[11px] text-[#187A50] font-semibold">Recommended</span>
                                    )}
                                  </span>
                                  <span className="font-mono font-semibold text-[#1B6EC2] tabular-nums">
                                    {cand.eligible ? `${cand.score}/100` : cand.availabilityLabel}
                                  </span>
                                </div>
                                <div className="text-[11px] text-[#4B5563]">
                                  {cand.etaMinutes} min · {cand.distanceKm} km · Eq {cand.equipmentScore}% · Crew {cand.crewScore}%
                                </div>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>

                      {/* Hospital candidates */}
                      <div className="space-y-2">
                        <div className="text-xs font-semibold text-[#17191D]">Ranked hospital matches (demo records)</div>
                        <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-md bg-[#F9FAFB] overflow-hidden">
                          {hospCandidates.map((hosp) => (
                            <label
                              key={hosp.hospitalId}
                              className={`flex items-start gap-2.5 p-2.5 text-xs ${
                                hosp.acceptanceStatus !== 'Closed'
                                  ? 'cursor-pointer hover:bg-[#F4F5F7]'
                                  : 'opacity-45 cursor-not-allowed'
                              }`}
                            >
                              <input
                                type="radio"
                                name="hosp-choice"
                                disabled={hosp.acceptanceStatus === 'Closed'}
                                checked={chosenHospId === hosp.hospitalId}
                                onChange={() => setChosenHospId(hosp.hospitalId)}
                                className="mt-0.5 accent-[#20A36B]"
                              />
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="font-semibold text-[#17191D] truncate">{hosp.name}</span>
                                  <span className="font-mono font-semibold text-[#187A50] tabular-nums shrink-0">{hosp.score}/100</span>
                                </div>
                                <div className="text-[11px] text-[#4B5563]">
                                  {hosp.etaMinutes} min · Match {hosp.capabilityMatchPct}% ·{' '}
                                  <span className={hosp.resourcesVerified ? 'text-[#187A50] font-medium' : 'text-[#B86E00] font-medium'}>
                                    {hosp.resourcesVerified ? 'Verified capacity' : 'Unverified beds'}
                                  </span>
                                </div>
                              </div>
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>

                    {jointOptions.length > 0 && (
                      <div className="pt-3 border-t border-[#E5E7EB] space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="font-bold text-[#17191D]">Joint Ambulance–Hospital–Route Optimization</span>
                          <span className="text-[11px] text-[#6B7280]">
                            Minimizes: Amb ETA + Hosp ETA + Suitability Penalty + Constraint Penalty
                          </span>
                        </div>
                        <div className="overflow-x-auto border border-[#E5E7EB] rounded-md bg-white">
                          <table className="w-full text-[11px]">
                            <thead>
                              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                                <th className="px-3 py-2 font-semibold">Ambulance</th>
                                <th className="px-3 py-2 font-semibold">Hospital</th>
                                <th className="px-3 py-2 font-semibold text-right">Amb+Hosp</th>
                                <th className="px-3 py-2 font-semibold text-right">Suit.</th>
                                <th className="px-3 py-2 font-semibold text-right">Total Cost</th>
                                <th className="px-3 py-2 font-semibold">Explanation</th>
                                <th className="px-3 py-2 font-semibold text-right">Select</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#E5E7EB]">
                              {jointOptions.slice(0, 5).map((opt, idx) => (
                                <tr key={opt.id} className={idx === 0 ? 'bg-[#F0F9F4]' : 'hover:bg-[#F9FAFB]'}>
                                  <td className="px-3 py-2 font-mono font-semibold text-[#17191D] whitespace-nowrap">{opt.ambulanceCallsign}</td>
                                  <td className="px-3 py-2 text-[#17191D] whitespace-nowrap">
                                    {opt.hospitalName}{' '}
                                    {!opt.resourcesVerified && <span className="text-[#B86E00] font-medium">(unverified)</span>}
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-[#1B6EC2] font-medium">
                                    {opt.ambulanceTravelMin}+{opt.hospitalTravelMin}m
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-[#17191D]">
                                    {opt.suitabilityPct}%
                                  </td>
                                  <td className="px-3 py-2 text-right font-mono tabular-nums text-[#187A50] font-bold">
                                    {opt.totalCost}
                                  </td>
                                  <td className="px-3 py-2 text-[#4B5563] max-w-[200px] truncate" title={opt.explanation}>
                                    {opt.explanation}
                                  </td>
                                  <td className="px-3 py-2 text-right">
                                    <button
                                      onClick={() => {
                                        setChosenAmbId(opt.ambulanceId);
                                        setChosenHospId(opt.hospitalId);
                                      }}
                                      className="px-2 py-0.5 bg-white border border-[#D1D5DB] hover:border-[#17191D] text-[#17191D] font-medium rounded cursor-pointer"
                                    >
                                      {idx === 0 ? 'Use Best' : 'Pick'}
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <div className="text-[11px] text-[#6B7280]">
                        Coordinator retains override authority. Unavailable ambulances cannot be assigned.
                      </div>
                      <div className="flex items-center gap-2">
                        {assignedHosp && activeIncident.hospitalResponse?.status === 'Pending' && (
                          <button
                            onClick={() =>
                              void submitHospitalResponse(
                                assignedHosp.id,
                                activeIncident.id,
                                'Accepted',
                                'Emergency bay confirmed ready via coordinator check.',
                              )
                            }
                            className="px-3 py-1.5 text-xs font-semibold border border-[#20A36B]/60 text-[#187A50] hover:bg-[#F0F9F4] rounded-md cursor-pointer"
                          >
                            Record Hospital Accept
                          </button>
                        )}
                        <button
                          disabled={!chosenAmbId || !chosenHospId}
                          onClick={() =>
                            void confirmDispatch(
                              activeIncident.id,
                              chosenAmbId,
                              chosenHospId,
                              chosenAmbId !== bestAmbId,
                            )
                          }
                          className="px-4 py-1.5 text-xs font-semibold bg-[#E52B32] hover:bg-[#D02229] disabled:opacity-40 text-white rounded-md cursor-pointer"
                        >
                          {chosenAmbId === bestAmbId ? 'Approve & Dispatch Recommended' : 'Dispatch with Manual Override'}
                        </button>
                      </div>
                    </div>
                  </div>
                )}

              {/* Timeline */}
              <div className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-3 shadow-xs">
                <h3 className="text-sm font-bold text-[#17191D]">Mission &amp; audit timeline</h3>
                <div className="divide-y divide-[#E5E7EB]">
                  {activeIncident.timeline.map((t) => (
                    <div key={t.id} className="py-2 flex items-start justify-between gap-4 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-semibold text-[#17191D]">
                          {t.stage} <span className="text-[#D1D5DB]">·</span>{' '}
                          <span className="text-[#6B7280] font-normal">{t.actor}</span>
                        </div>
                        <div className="text-[#4B5563]">{t.detail}</div>
                      </div>
                      <span className="font-mono text-[11px] text-[#6B7280] tabular-nums shrink-0">
                        {formatTimeShort(t.timestamp)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
