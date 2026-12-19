import { useState } from 'react';
import { DEMO_ACCOUNTS, useEcosystem } from '../context/EcosystemContext.tsx';
import { formatRelativeMin } from '../components/StatusText.tsx';
import type { UserRole } from '../types/ecosystem.ts';

export function DevicesPage() {
  const { snapshot, registerDevice } = useEcosystem();
  const [vehicleLabel, setVehicleLabel] = useState('');
  const [plateNumber, setPlateNumber] = useState('');
  const [mode, setMode] = useState<'Simulation' | 'Hardware'>('Simulation');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vehicleLabel.trim() || !plateNumber.trim()) return;
    await registerDevice({ vehicleLabel: vehicleLabel.trim(), plateNumber: plateNumber.trim(), mode });
    setVehicleLabel('');
    setPlateNumber('');
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 shadow-xs">
        <h2 className="text-sm font-bold text-[#17191D] mb-3">Register ESP32 + MPU6050 vehicle node</h2>
        <form onSubmit={(e) => void handleSubmit(e)} className="grid sm:grid-cols-4 gap-3 text-xs items-end">
          <label className="space-y-1">
            <span className="text-[#4B5563] font-medium">Vehicle label</span>
            <input
              required
              value={vehicleLabel}
              onChange={(e) => setVehicleLabel(e.target.value)}
              placeholder="Campus EV Sedan"
              className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] placeholder:text-[#6B7280] focus:outline-none focus:border-[#238BFF]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] font-medium">Plate number</span>
            <input
              required
              value={plateNumber}
              onChange={(e) => setPlateNumber(e.target.value)}
              placeholder="TN 37 XX 9012"
              className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] placeholder:text-[#6B7280] focus:outline-none focus:border-[#238BFF]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] font-medium">Mode</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'Simulation' | 'Hardware')}
              className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
            >
              <option value="Simulation">Simulation</option>
              <option value="Hardware">Hardware</option>
            </select>
          </label>
          <button
            type="submit"
            className="h-9 px-4 bg-[#17191D] hover:bg-[#25282D] text-white font-semibold rounded-md cursor-pointer"
          >
            Register Node
          </button>
        </form>
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Connected IoT device registry ({snapshot.devices.length})</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Device ID</th>
                <th className="px-4 py-2.5 font-semibold">Vehicle</th>
                <th className="px-4 py-2.5 font-semibold">Plate</th>
                <th className="px-4 py-2.5 font-semibold">Mode</th>
                <th className="px-4 py-2.5 font-semibold">Thresholds</th>
                <th className="px-4 py-2.5 font-semibold">Status</th>
                <th className="px-5 py-2.5 font-semibold text-right">Last seen</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {snapshot.devices.map((d) => (
                <tr key={d.id} className="hover:bg-[#F9FAFB]">
                  <td className="px-5 py-3 font-mono font-bold text-[#17191D]">{d.id}</td>
                  <td className="px-4 py-3 text-[#17191D]">{d.vehicleLabel}</td>
                  <td className="px-4 py-3 font-mono text-[#4B5563]">{d.plateNumber}</td>
                  <td className="px-4 py-3 text-[#4B5563]">{d.mode}</td>
                  <td className="px-4 py-3 font-mono text-[#4B5563] tabular-nums">
                    {d.impactThresholdG}g · {d.gyroThresholdDps}°/s
                  </td>
                  <td className="px-4 py-3">
                    <span className={`font-semibold ${d.status === 'Online' ? 'text-[#187A50]' : d.status === 'Alert' ? 'text-[#E52B32]' : 'text-[#6B7280]'}`}>
                      {d.status}
                    </span>
                  </td>
                  <td className="px-5 py-3 text-right font-mono text-[#6B7280] tabular-nums">
                    {formatRelativeMin(d.lastSeenAt)}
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

const PERMISSION_MATRIX = [
  { role: 'Super Administrator', verify: true, dispatch: true, hospital: true, devices: true, users: true },
  { role: 'Emergency Coordinator', verify: true, dispatch: true, hospital: false, devices: false, users: false },
  { role: 'Ambulance Operator', verify: false, dispatch: false, hospital: false, devices: false, users: false },
  { role: 'Hospital Administrator', verify: false, dispatch: false, hospital: true, devices: false, users: false },
  { role: 'First Responder', verify: false, dispatch: false, hospital: false, devices: false, users: false },
  { role: 'Vehicle User', verify: false, dispatch: false, hospital: false, devices: true, users: false },
];

const ALL_ROLES: UserRole[] = [
  'Super Administrator',
  'Emergency Coordinator',
  'Ambulance Operator',
  'Hospital Administrator',
  'First Responder',
  'Vehicle User',
];

export function UsersPage() {
  const {
    user,
    switchDemoRole,
    serverUsers,
    refreshServerUsers,
    updateServerUserRole,
  } = useEcosystem();
  const [refreshing, setRefreshing] = useState(false);

  const isServerAdmin = Boolean(user && !user.isDemo && user.role === 'Super Administrator');

  const handleRefreshUsers = async () => {
    setRefreshing(true);
    try {
      await refreshServerUsers();
    } finally {
      setRefreshing(false);
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3 bg-[#F9FAFB]">
          <div>
            <h2 className="text-sm font-bold text-[#17191D]">Server-verified role registry</h2>
            <p className="text-xs text-[#6B7280]">
              Backend enforces roles strictly from verified Firebase ID tokens and server-side records.
            </p>
          </div>
          {isServerAdmin && (
            <button
              onClick={() => void handleRefreshUsers()}
              disabled={refreshing}
              className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded-md cursor-pointer disabled:opacity-50"
            >
              {refreshing ? 'Refreshing...' : 'Refresh Registry'}
            </button>
          )}
        </div>
        {isServerAdmin ? (
          serverUsers.length === 0 ? (
            <div className="px-5 py-4 text-xs text-[#4B5563]">
              No server-verified user records loaded yet. Click Refresh Registry to fetch accounts from the API.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                    <th className="px-5 py-2.5 font-semibold">User</th>
                    <th className="px-4 py-2.5 font-semibold">Email</th>
                    <th className="px-4 py-2.5 font-semibold">Server Role</th>
                    <th className="px-5 py-2.5 font-semibold text-right">Last Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {serverUsers.map((rec) => (
                    <tr key={rec.uid} className="hover:bg-[#F9FAFB]">
                      <td className="px-5 py-3 font-semibold text-[#17191D]">{rec.displayName}</td>
                      <td className="px-4 py-3 font-mono text-[#4B5563]">{rec.email || rec.uid}</td>
                      <td className="px-4 py-3">
                        <select
                          value={rec.role}
                          onChange={(e) => void updateServerUserRole(rec.uid, e.target.value as UserRole)}
                          aria-label={`Role for ${rec.displayName}`}
                          className="h-8 px-2 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-xs text-[#17191D]"
                        >
                          {ALL_ROLES.map((r) => (
                            <option key={r} value={r}>
                              {r}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-[#6B7280] tabular-nums">
                        {formatRelativeMin(rec.updatedAt)} · {rec.updatedBy}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : (
          <div className="px-5 py-4 text-xs text-[#4B5563]">
            {user?.isDemo
              ? 'Local Sandbox Mode is active. Demo accounts never call privileged admin endpoints or bypass backend authorization. Sign in with a verified Super Administrator Google account to manage server roles.'
              : 'Your verified account does not hold Super Administrator privileges. Server role changes are restricted to authorized administrators.'}
          </div>
        )}
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Local sandbox demo accounts</h2>
          <p className="text-xs text-[#6B7280]">
            Client-only sandbox views for workflow walkthroughs. Never used for live server authentication.
          </p>
        </div>
        <div className="divide-y divide-[#E5E7EB]">
          {DEMO_ACCOUNTS.map((acct) => (
            <div key={acct.role} className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-semibold text-[#17191D]">{acct.displayName}</div>
                <div className="text-[#4B5563]">
                  {acct.role} · <span className="font-mono text-[#6B7280]">{acct.email}</span>
                </div>
              </div>
              <button
                onClick={() => switchDemoRole(acct.role)}
                className={`px-3 py-1.5 rounded font-semibold cursor-pointer transition-colors ${
                  user?.isDemo && user?.role === acct.role
                    ? 'bg-[#F0F9F4] text-[#187A50] border border-[#20A36B]/50'
                    : 'bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7]'
                }`}
              >
                {user?.isDemo && user?.role === acct.role ? 'Active Sandbox View' : 'Switch Sandbox View'}
              </button>
            </div>
          ))}
        </div>
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] bg-[#F9FAFB]">
          <h2 className="text-sm font-bold text-[#17191D]">Role-based access matrix</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Role</th>
                <th className="px-4 py-2.5 font-semibold text-center">Verify Incidents</th>
                <th className="px-4 py-2.5 font-semibold text-center">Approve Dispatch</th>
                <th className="px-4 py-2.5 font-semibold text-center">Hospital Capacity</th>
                <th className="px-4 py-2.5 font-semibold text-center">Manage Devices</th>
                <th className="px-5 py-2.5 font-semibold text-center">User Admin</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {PERMISSION_MATRIX.map((row) => (
                <tr key={row.role}>
                  <td className="px-5 py-3 font-semibold text-[#17191D]">{row.role}</td>
                  {[row.verify, row.dispatch, row.hospital, row.devices, row.users].map((allowed, i) => (
                    <td key={i} className="px-4 py-3 text-center font-mono font-semibold">
                      <span className={allowed ? 'text-[#187A50]' : 'text-[#9CA3AF]'}>{allowed ? 'Yes' : '—'}</span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

export function SettingsPage() {
  const { snapshot, mqttStatus, refreshMqttStatus, updateSettings, resetDemoData } = useEcosystem();
  const [refreshingMqtt, setRefreshingMqtt] = useState(false);
  const s = snapshot.settings;

  const handleRefreshMqtt = async () => {
    setRefreshingMqtt(true);
    try {
      await refreshMqttStatus();
    } finally {
      setRefreshingMqtt(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-5 shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-[#17191D]">Detection &amp; verification policy</h2>
          <p className="text-xs text-[#6B7280]">Applies to Edge AI noise filtering and countdown verification.</p>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 text-xs">
          <label className="space-y-1">
            <span className="text-[#4B5563] font-medium">Countdown duration (sec)</span>
            <input
              type="number"
              min={5}
              max={60}
              value={s.verificationCountdownSec}
              onChange={(e) => void updateSettings({ verificationCountdownSec: Number(e.target.value) })}
              className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] font-medium">Impact threshold (g)</span>
            <input
              type="number"
              step={0.1}
              min={1.5}
              max={12}
              value={s.impactThresholdG}
              onChange={(e) => void updateSettings({ impactThresholdG: Number(e.target.value) })}
              className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
            />
          </label>
          <label className="space-y-1">
            <span className="text-[#4B5563] font-medium">Gyro threshold (°/s)</span>
            <input
              type="number"
              min={40}
              max={600}
              value={s.gyroThresholdDps}
              onChange={(e) => void updateSettings({ gyroThresholdDps: Number(e.target.value) })}
              className="w-full h-9 px-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
            />
          </label>
        </div>

        <div className="pt-4 border-t border-[#E5E7EB] space-y-3 text-xs">
          <div className="font-bold text-[#17191D]">Intelligent dispatch weight tuning</div>
          <div className="grid sm:grid-cols-3 gap-4">
            <label className="space-y-1">
              <div className="flex justify-between text-[#4B5563] font-medium">
                <span>ETA weight</span>
                <span className="font-mono font-bold text-[#17191D] tabular-nums">{s.dispatchWeights.eta}</span>
              </div>
              <input
                type="range"
                min={10}
                max={80}
                value={s.dispatchWeights.eta}
                onChange={(e) =>
                  void updateSettings({
                    dispatchWeights: { ...s.dispatchWeights, eta: Number(e.target.value) },
                  })
                }
                className="w-full accent-[#238BFF]"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[#4B5563] font-medium">
                <span>Equipment weight</span>
                <span className="font-mono font-bold text-[#17191D] tabular-nums">{s.dispatchWeights.equipment}</span>
              </div>
              <input
                type="range"
                min={10}
                max={80}
                value={s.dispatchWeights.equipment}
                onChange={(e) =>
                  void updateSettings({
                    dispatchWeights: { ...s.dispatchWeights, equipment: Number(e.target.value) },
                  })
                }
                className="w-full accent-[#238BFF]"
              />
            </label>
            <label className="space-y-1">
              <div className="flex justify-between text-[#4B5563] font-medium">
                <span>Crew weight</span>
                <span className="font-mono font-bold text-[#17191D] tabular-nums">{s.dispatchWeights.crew}</span>
              </div>
              <input
                type="range"
                min={10}
                max={80}
                value={s.dispatchWeights.crew}
                onChange={(e) =>
                  void updateSettings({
                    dispatchWeights: { ...s.dispatchWeights, crew: Number(e.target.value) },
                  })
                }
                className="w-full accent-[#238BFF]"
              />
            </label>
          </div>
        </div>

        <div className="pt-4 border-t border-[#E5E7EB] space-y-3 text-xs">
          <label className="flex items-center gap-2.5 text-[#17191D] cursor-pointer">
            <input
              type="checkbox"
              checked={s.osrmEnabled}
              onChange={(e) => void updateSettings({ osrmEnabled: e.target.checked })}
              className="accent-[#238BFF]"
            />
            Attempt live OSRM road geometry (falls back automatically to corridor model)
          </label>
        </div>
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#17191D]">MQTT hardware broker bridge</h2>
            <p className="text-xs text-[#6B7280]">Live connection telemetry from the backend MQTT client.</p>
          </div>
          <button
            onClick={() => void handleRefreshMqtt()}
            disabled={refreshingMqtt}
            className="px-3 py-1.5 text-xs font-semibold bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded-md cursor-pointer disabled:opacity-50"
          >
            {refreshingMqtt ? 'Checking...' : 'Refresh Status'}
          </button>
        </div>

        <div className="grid sm:grid-cols-2 gap-3 text-xs">
          <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded p-3 space-y-1">
            <div className="text-[#6B7280]">Connection status</div>
            <div
              className={`font-mono font-bold ${
                mqttStatus.connected
                  ? 'text-[#187A50]'
                  : mqttStatus.configured
                    ? 'text-[#B86E00]'
                    : 'text-[#17191D]'
              }`}
            >
              {mqttStatus.connected ? 'Connected' : mqttStatus.configured ? 'Disconnected' : 'Not Configured'}
            </div>
          </div>
          <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded p-3 space-y-1">
            <div className="text-[#6B7280]">Broker target</div>
            <div className="font-mono font-semibold text-[#17191D] truncate">{mqttStatus.brokerLabel}</div>
          </div>
          <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded p-3 space-y-1">
            <div className="text-[#6B7280]">Messages received / duplicates dropped</div>
            <div className="font-mono font-semibold text-[#17191D] tabular-nums">
              {mqttStatus.messagesReceived} / {mqttStatus.duplicatesDropped}
            </div>
          </div>
          <div className="bg-[#F9FAFB] border border-[#E5E7EB] rounded p-3 space-y-1">
            <div className="text-[#6B7280]">Last message</div>
            <div className="font-mono font-semibold text-[#17191D] tabular-nums">
              {mqttStatus.lastMessageAt ? formatRelativeMin(mqttStatus.lastMessageAt) : 'None yet'}
            </div>
          </div>
        </div>

        <div className="text-xs space-y-1">
          <div className="text-[#6B7280]">Subscribed topics</div>
          <div className="font-mono text-[#17191D] space-y-0.5 bg-[#F9FAFB] border border-[#E5E7EB] rounded p-3">
            {mqttStatus.subscribedTopics.map((t) => (
              <div key={t}>{t}</div>
            ))}
          </div>
        </div>

        {mqttStatus.error && (
          <div className="text-xs font-mono text-[#E52B32] bg-[#FEF2F2] border border-[#E52B32]/40 rounded p-2.5">
            Last broker error: {mqttStatus.error}
          </div>
        )}
      </section>

      <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 flex flex-wrap items-center justify-between gap-4 shadow-xs">
        <div>
          <h2 className="text-sm font-bold text-[#17191D]">Reset demonstration state</h2>
          <p className="text-xs text-[#6B7280]">Restores seeded incidents, fleet positions, hospital status, and clears queued events.</p>
        </div>
        <button
          onClick={() => void resetDemoData()}
          className="px-4 py-2 text-xs font-semibold bg-[#FEF2F2] border border-[#E52B32]/40 text-[#E52B32] hover:bg-[#FEE2E2] rounded-md cursor-pointer"
        >
          Reset Demo Data
        </button>
      </section>
    </div>
  );
}
