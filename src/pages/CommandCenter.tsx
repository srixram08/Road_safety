import { useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ArrowRight } from 'lucide-react';
import { EmergencyMap } from '../components/EmergencyMap.tsx';
import {
  DataSourceTag,
  formatRelativeMin,
  incidentStatusColorClass,
  priorityColorClass,
} from '../components/StatusText.tsx';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { deriveMissionLifecycle } from '../lib/engines.ts';

const PRIORITY_COLORS = {
  Critical: '#E52B32',
  High: '#F0A52B',
  Moderate: '#238BFF',
  Low: '#20A36B',
};

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E5E7EB',
  borderRadius: 6,
  fontSize: 12,
  color: '#17191D',
  boxShadow: '0 4px 12px rgba(23, 25, 29, 0.08)',
};

export function CommandCenter() {
  const { snapshot, setSelectedIncidentId, retryNotifications } = useEcosystem();
  const navigate = useNavigate();

  const metrics = useMemo(() => {
    const active = snapshot.incidents.filter((i) => !['Resolved', 'False Alarm'].includes(i.status));
    const critical = active.filter((i) => i.priority === 'Critical');
    const pendingVerify = active.filter((i) => i.status === 'Pending Verification');
    const pendingDispatch = active.filter((i) => i.status === 'Confirmed');
    const ambAvail = snapshot.ambulances.filter((a) => a.status === 'Available').length;
    const ambMission = snapshot.ambulances.filter((a) => !['Available', 'Unavailable'].includes(a.status)).length;
    const hospAccepting = snapshot.hospitals.filter((h) => h.acceptanceStatus === 'Accepting').length;
    const avgResp =
      snapshot.hotspots.reduce((sum, h) => sum + h.avgResponseMin, 0) /
      Math.max(1, snapshot.hotspots.length);

    return {
      activeCount: active.length,
      criticalCount: critical.length,
      pendingVerifyCount: pendingVerify.length,
      pendingDispatchCount: pendingDispatch.length,
      ambAvail,
      ambMission,
      hospAccepting,
      avgResp: avgResp.toFixed(1),
    };
  }, [snapshot]);

  const activeRoutes = useMemo(() => {
    const items: { route: NonNullable<(typeof snapshot.incidents)[0]['activeRoute']>; color: string; dashed?: boolean }[] = [];
    for (const inc of snapshot.incidents) {
      if (['Resolved', 'False Alarm'].includes(inc.status)) continue;
      if (inc.activeRoute) items.push({ route: inc.activeRoute, color: '#238BFF' });
      if (inc.hospitalRoute) items.push({ route: inc.hospitalRoute, color: '#20A36B', dashed: true });
    }
    return items;
  }, [snapshot.incidents]);

  const priorityChartData = useMemo(() => {
    const counts = { Critical: 0, High: 0, Moderate: 0, Low: 0 };
    for (const inc of snapshot.incidents) {
      if (inc.status === 'False Alarm') continue;
      counts[inc.priority] += 1;
    }
    return (Object.keys(counts) as (keyof typeof counts)[]).map((name) => ({
      name,
      count: counts[name],
      color: PRIORITY_COLORS[name],
    }));
  }, [snapshot.incidents]);

  const responseTrendData = [
    { window: '00:00', target: 8.0, actual: 6.4 },
    { window: '04:00', target: 8.0, actual: 5.9 },
    { window: '08:00', target: 8.0, actual: 8.7 },
    { window: '12:00', target: 8.0, actual: 7.4 },
    { window: '16:00', target: 8.0, actual: 8.2 },
    { window: '20:00', target: 8.0, actual: 9.1 },
  ];

  return (
    <div className="space-y-6">
      {/* Top KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-px bg-[#E5E7EB] border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        {[
          { label: 'Active Incidents', value: metrics.activeCount, tone: 'text-[#17191D]', sub: `${metrics.pendingVerifyCount} pending review` },
          { label: 'Critical Alerts', value: metrics.criticalCount, tone: 'text-[#E52B32]', sub: 'Immediate escalation' },
          { label: 'Pending Dispatch', value: metrics.pendingDispatchCount, tone: 'text-[#B86E00]', sub: 'Confirmed queue' },
          { label: 'Available Ambulances', value: metrics.ambAvail, tone: 'text-[#187A50]', sub: `${metrics.ambMission} on mission` },
          { label: 'Hospitals Ready', value: metrics.hospAccepting, tone: 'text-[#1B6EC2]', sub: `of ${snapshot.hospitals.length} demo nodes` },
          { label: 'Avg Response Time', value: `${metrics.avgResp}m`, tone: 'text-[#17191D]', sub: 'Historical + simulated' },
        ].map((kpi) => (
          <div key={kpi.label} className="bg-white px-4 py-4">
            <div className="text-[11px] font-medium uppercase tracking-wider text-[#6B7280]">{kpi.label}</div>
            <div className={`text-2xl font-bold font-mono tabular-nums mt-1.5 ${kpi.tone}`}>{kpi.value}</div>
            <div className="text-[11px] text-[#6B7280] mt-1">{kpi.sub}</div>
          </div>
        ))}
      </div>

      {/* Map + Live incident queue */}
      <div className="grid lg:grid-cols-12 gap-5 items-stretch">
        <section className="lg:col-span-8 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#17191D]">Live emergency map</h2>
              <p className="text-xs text-[#6B7280]">
                Coimbatore operational grid · Simulated fleet &amp; seeded hospitals · Click any marker to inspect
              </p>
            </div>
            <button
              onClick={() => navigate('/routing')}
              className="text-xs font-semibold text-[#1B6EC2] hover:text-[#17191D] inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              Route intelligence <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <EmergencyMap
            incidents={snapshot.incidents}
            ambulances={snapshot.ambulances}
            hospitals={snapshot.hospitals}
            responders={snapshot.responders}
            hazards={snapshot.hazards}
            routes={activeRoutes}
            heightClass="h-[430px]"
            onSelectIncident={(inc) => {
              setSelectedIncidentId(inc.id);
              navigate('/incidents');
            }}
          />
        </section>

        <section className="lg:col-span-4 flex flex-col bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
            <h2 className="text-sm font-bold text-[#17191D]">Active incident feed</h2>
            <button
              onClick={() => navigate('/incidents')}
              className="text-xs font-semibold text-[#E52B32] hover:text-[#D02229] cursor-pointer"
            >
              Manage all
            </button>
          </div>
          <div className="flex-1 divide-y divide-[#E5E7EB] overflow-y-auto max-h-[430px]">
            {snapshot.incidents.map((inc) => {
              const amb = snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
              const hosp = snapshot.hospitals.find((h) => h.id === inc.assignedHospitalId);
              const steps = deriveMissionLifecycle(inc);
              const liveStep =
                steps.find((s) => s.state === 'active') ??
                steps.find((s) => s.state === 'blocked') ??
                steps[steps.length - 1];
              return (
                <button
                  key={inc.id}
                  onClick={() => {
                    setSelectedIncidentId(inc.id);
                    navigate('/incidents');
                  }}
                  className="w-full text-left px-4 py-3 hover:bg-[#F4F5F7] transition-colors cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#17191D] tabular-nums inline-flex items-center gap-1.5 flex-wrap">
                      {inc.id}{' '}
                      <span className="text-[#D1D5DB]">·</span>{' '}
                      <span className={priorityColorClass(inc.priority)}>{inc.priority}</span>
                      {inc.source === 'Citizen SOS' && (
                        <DataSourceTag label={inc.isSimulated ? 'SIMULATED' : 'LIVE'} />
                      )}
                    </span>
                    <span className="font-mono text-[11px] text-[#6B7280] tabular-nums shrink-0">
                      {formatRelativeMin(inc.detectedAt)}
                    </span>
                  </div>
                  <div className="text-[13px] font-semibold text-[#17191D] truncate">{inc.title}</div>
                  <div className="text-xs text-[#4B5563] truncate">{inc.locationName}</div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#6B7280]">
                    <span className={`font-medium ${incidentStatusColorClass(inc.status)}`}>{inc.status}</span>
                    <span className="text-[#D1D5DB]">·</span>
                    <span>{amb ? amb.callsign : 'Unassigned'}</span>
                    {hosp && (
                      <>
                        <span className="text-[#D1D5DB]">·</span>
                        <span>{hosp.shortName}</span>
                      </>
                    )}
                  </div>
                  {liveStep && (
                    <div className="text-[10px] font-mono text-[#1B6EC2] bg-[#F0F7FF] border border-[#238BFF]/25 rounded px-2 py-0.5 inline-flex items-center gap-1.5">
                      <span>Step {liveStep.stepNumber}/13</span>
                      <span className="text-[#93C5FD]">·</span>
                      <span className="font-sans font-medium text-[#17191D]">{liveStep.label}</span>
                    </div>
                  )}
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Resource monitoring + Analytics */}
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
            <h2 className="text-sm font-bold text-[#17191D]">Response time trend (min)</h2>
            <span className="text-[11px] text-[#6B7280]">Simulated baseline</span>
          </div>
          <div className="p-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={responseTrendData}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="window" stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} width={28} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Line type="monotone" dataKey="target" stroke="#9CA3AF" strokeDasharray="4 4" dot={false} strokeWidth={1.5} name="Target (8m)" />
                <Line type="monotone" dataKey="actual" stroke="#238BFF" strokeWidth={2.25} dot={{ r: 3.5, fill: '#238BFF' }} name="Actual (min)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-3 bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB]">
            <h2 className="text-sm font-bold text-[#17191D]">Incidents by priority</h2>
          </div>
          <div className="p-4 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={priorityChartData}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} width={24} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Bar dataKey="count" radius={[3, 3, 0, 0]} name="Incidents">
                  {priorityChartData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-4 bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs flex flex-col">
          <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
            <h2 className="text-sm font-bold text-[#17191D]">Resource readiness</h2>
            <button onClick={() => navigate('/hospitals')} className="text-xs font-semibold text-[#1B6EC2] hover:text-[#17191D] cursor-pointer">
              Hospitals
            </button>
          </div>
          <div className="divide-y divide-[#E5E7EB] flex-1 overflow-y-auto">
            {snapshot.hospitals.map((h) => (
              <div key={h.id} className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="text-[#17191D] font-semibold truncate">{h.shortName}</div>
                  <div className="text-[#6B7280] text-[11px] truncate font-mono tabular-nums">
                    {h.resourcesVerified
                      ? `Verified · ${h.erBaysAvailable ?? '?'} ER / ${h.icuBedsAvailable ?? '?'} ICU`
                      : 'Unverified capacity'}
                  </div>
                </div>
                <span
                  className={`shrink-0 font-semibold ${
                    h.acceptanceStatus === 'Accepting'
                      ? 'text-[#187A50]'
                      : h.acceptanceStatus === 'Conditional'
                        ? 'text-[#B86E00]'
                        : 'text-[#E52B32]'
                  }`}
                >
                  {h.acceptanceStatus}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Unified Pending Operator Decisions & Live Multi-Channel Notifications */}
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] flex items-center justify-between">
            <h2 className="text-sm font-bold text-[#17191D]">Pending operator decisions</h2>
            <span className="font-mono text-[11px] font-semibold text-[#E52B32] tabular-nums">
              {snapshot.incidents.filter(
                (i) =>
                  i.status === 'Pending Verification' ||
                  i.status === 'Confirmed' ||
                  i.hospitalResponse?.status === 'Rejected' ||
                  Boolean(i.citizenReport?.cancellationRequestedAt),
              ).length} action items
            </span>
          </div>
          <div className="divide-y divide-[#E5E7EB] max-h-60 overflow-y-auto text-xs">
            {snapshot.incidents
              .filter(
                (i) =>
                  i.status === 'Pending Verification' ||
                  i.status === 'Confirmed' ||
                  i.hospitalResponse?.status === 'Rejected' ||
                  Boolean(i.citizenReport?.cancellationRequestedAt),
              )
              .map((inc) => (
                <button
                  key={inc.id}
                  onClick={() => {
                    setSelectedIncidentId(inc.id);
                    navigate('/incidents');
                  }}
                  className="w-full text-left px-4 py-2.5 hover:bg-[#F4F5F7] flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[#17191D] truncate">
                      <span className="font-mono">{inc.id}</span> · {inc.locationName}
                    </div>
                    <div className="text-[11px] text-[#4B5563]">
                      {inc.hospitalResponse?.status === 'Rejected'
                        ? 'Hospital rejected — reroute required'
                        : inc.citizenReport?.cancellationRequestedAt
                          ? 'Citizen cancellation request pending'
                          : inc.status === 'Pending Verification'
                            ? 'Verification required before dispatch'
                            : 'Confirmed — awaiting ambulance dispatch'}
                    </div>
                  </div>
                  <ArrowRight className="w-3.5 h-3.5 text-[#E52B32] shrink-0" />
                </button>
              ))}
          </div>
        </section>

        <section className="lg:col-span-7 bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
          <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-[#17191D]">Live notifications &amp; delivery state</h2>
              <DataSourceTag label="LIVE" />
            </div>
            <button
              onClick={() => void retryNotifications()}
              className="text-[11px] font-semibold text-[#1B6EC2] hover:text-[#17191D] cursor-pointer"
            >
              Retry pending
            </button>
          </div>
          <div className="divide-y divide-[#E5E7EB] max-h-60 overflow-y-auto text-xs">
            {snapshot.notifications.slice(0, 8).map((n) => (
              <div key={n.id} className="px-4 py-2.5 flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold text-[#17191D] truncate">{n.title}</div>
                  <div className="text-[11px] text-[#4B5563] truncate">{n.message}</div>
                </div>
                <div className="text-right shrink-0 space-y-0.5">
                  <div className="font-mono text-[10px] uppercase text-[#6B7280]">
                    {n.channel ?? 'in_app'} · {n.deliveryState ?? 'Delivered'}
                  </div>
                  <div className="font-mono text-[10px] text-[#6B7280] tabular-nums">
                    {formatRelativeMin(n.timestamp)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
