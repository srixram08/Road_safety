import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { formatTimeShort } from '../components/StatusText.tsx';

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E5E7EB',
  borderRadius: 6,
  fontSize: 12,
  color: '#17191D',
  boxShadow: '0 4px 12px rgba(23, 25, 29, 0.08)',
};

export function ReportsPage() {
  const { snapshot } = useEcosystem();

  const downloadJson = () => {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'rapidresqx-operational-report.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const fleetCounts = ['Available', 'En Route', 'At Incident', 'Transporting Patient', 'At Hospital', 'Unavailable'].map(
    (status) => ({
      status,
      count: snapshot.ambulances.filter((a) => a.status === status).length,
    }),
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-[#4B5563]">
          Operational summary, fleet utilization, and immutable audit log reflecting live ecosystem activity.
        </p>
        <button
          onClick={downloadJson}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#17191D] hover:bg-[#25282D] text-white rounded-md cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" /> Export Snapshot JSON
        </button>
      </div>

      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
        <h2 className="text-sm font-bold text-[#17191D]">Ambulance fleet status distribution</h2>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={fleetCounts}>
              <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="status" stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis allowDecimals={false} stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} width={28} />
              <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
              <Bar dataKey="count" fill="#238BFF" radius={[3, 3, 0, 0]} name="Units" />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Audit log ({snapshot.auditLogs.length})</h2>
          <span className="text-xs text-[#6B7280]">Append-only action trail</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Time</th>
                <th className="px-4 py-2.5 font-semibold">Actor</th>
                <th className="px-4 py-2.5 font-semibold">Role</th>
                <th className="px-4 py-2.5 font-semibold">Action</th>
                <th className="px-5 py-2.5 font-semibold">Summary</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {snapshot.auditLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-2.5 font-mono text-[#6B7280] tabular-nums whitespace-nowrap">
                    {formatTimeShort(log.timestamp)}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-[#17191D] whitespace-nowrap">{log.actorName}</td>
                  <td className="px-4 py-2.5 text-[#4B5563] whitespace-nowrap">{log.actorRole}</td>
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#1B6EC2] whitespace-nowrap">{log.action}</td>
                  <td className="px-5 py-2.5 text-[#4B5563]">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
