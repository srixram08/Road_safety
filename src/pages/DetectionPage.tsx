import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, AlertOctagon, RefreshCw, ShieldCheck, Wifi, WifiOff, X } from 'lucide-react';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { ESP32_HARDWARE_GUIDE, ESP32_INTEGRATION_CONTRACT } from '../lib/engines.ts';
import { COIMBATORE_CORRIDORS } from '../lib/seedData.ts';
import type { SensorTelemetry } from '../types/ecosystem.ts';
import { DataSourceTag, formatTimeShort } from '../components/StatusText.tsx';

interface PendingAlert {
  deviceId: string;
  eventType: string;
  locationName: string;
  corridor: string;
  lat: number;
  lng: number;
  peakG: number;
  peakGyroDps: number;
  filteredMagnitudeG: number;
  speedKmh: number;
  anomalyScore: number;
  reason: string;
  secondsLeft: number;
}

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #E5E7EB',
  borderRadius: 6,
  fontSize: 12,
  color: '#17191D',
  boxShadow: '0 4px 12px rgba(23, 25, 29, 0.08)',
};

export function DetectionPage() {
  const {
    snapshot,
    telemetryByDevice,
    offlineQueue,
    mqttStatus,
    sendTelemetry,
    sendDeviceHeartbeat,
    calibrateDevice,
    createIncident,
    syncOfflineQueue,
    clearDeliveredQueue,
    updateSettings,
    setSelectedIncidentId,
  } = useEcosystem();
  const navigate = useNavigate();

  const [mode, setMode] = useState<'Simulation' | 'Hardware'>('Simulation');
  const [deviceId, setDeviceId] = useState(snapshot.devices[0]?.id || 'ESP32-CB-01');
  const [corridorIdx, setCorridorIdx] = useState(0);
  const [vehicleCount, setVehicleCount] = useState(2);
  const [witnessNote, setWitnessNote] = useState('');
  const [localSamples, setLocalSamples] = useState<SensorTelemetry[]>([]);
  const [pendingAlert, setPendingAlert] = useState<PendingAlert | null>(null);
  const [lastEvalMsg, setLastEvalMsg] = useState('Edge filter active — awaiting telemetry sample.');
  const [lastAck, setLastAck] = useState<{ kind: 'telemetry' | 'heartbeat'; ackId?: string; duplicateDropped?: boolean } | null>(null);
  const [heartbeatBusy, setHeartbeatBusy] = useState(false);

  const selectedDevice = snapshot.devices.find((d) => d.id === deviceId) ?? snapshot.devices[0];
  const corridor = COIMBATORE_CORRIDORS[corridorIdx] ?? COIMBATORE_CORRIDORS[0];
  const samples = (telemetryByDevice[deviceId] ?? localSamples).slice(-18);

  useEffect(() => {
    if (!pendingAlert) return;
    if (pendingAlert.secondsLeft <= 0) {
      void createIncident({
        title: `Possible ${pendingAlert.eventType.toLowerCase()} (countdown expired)`,
        locationName: pendingAlert.locationName,
        corridor: pendingAlert.corridor,
        lat: pendingAlert.lat,
        lng: pendingAlert.lng,
        source: mode === 'Hardware' ? 'ESP32 Hardware' : 'ESP32 Simulation',
        deviceId: pendingAlert.deviceId,
        vehicleCount,
        witnessNote: witnessNote || 'Countdown expired with no occupant cancellation — requires operator verification.',
        verifiedByOperator: false,
        sensorEvidence: {
          peakG: pendingAlert.peakG,
          peakGyroDps: pendingAlert.peakGyroDps,
          filteredMagnitudeG: pendingAlert.filteredMagnitudeG,
          speedKmh: pendingAlert.speedKmh,
          anomalyScore: pendingAlert.anomalyScore,
          eventType: pendingAlert.eventType,
        },
      }).then((inc) => {
        if (inc) {
          setSelectedIncidentId(inc.id);
          navigate('/incidents');
        }
      });
      setPendingAlert(null);
      return;
    }

    const timer = setTimeout(() => {
      setPendingAlert((prev) => (prev ? { ...prev, secondsLeft: prev.secondsLeft - 1 } : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [createIncident, mode, navigate, pendingAlert, setSelectedIncidentId, vehicleCount, witnessNote]);

  const fireReading = async (
    preset: 'nominal' | 'brake' | 'frontal' | 'side' | 'rollover' | 'sos',
  ) => {
    const vectors = {
      nominal: { accelX: 0.18, accelY: -0.09, accelZ: 1.02, gyroX: 2.1, gyroY: 1.8, gyroZ: 4.5, speedKmh: 48 },
      brake: { accelX: -2.6, accelY: 0.3, accelZ: 1.12, gyroX: 12, gyroY: 24, gyroZ: 15, speedKmh: 54 },
      frontal: { accelX: -7.2, accelY: 1.4, accelZ: 1.35, gyroX: 92, gyroY: 148, gyroZ: 64, speedKmh: 68 },
      side: { accelX: -1.8, accelY: 6.1, accelZ: 1.28, gyroX: 132, gyroY: 65, gyroZ: 112, speedKmh: 52 },
      rollover: { accelX: -3.2, accelY: 4.8, accelZ: -0.6, gyroX: 215, gyroY: 162, gyroZ: 128, speedKmh: 72 },
      sos: { accelX: 0.05, accelY: 0.04, accelZ: 1.0, gyroX: 0.5, gyroY: 0.5, gyroZ: 0.2, speedKmh: 0, manualSos: true },
    }[preset];

    const res = await sendTelemetry({
      deviceId,
      lat: corridor.lat,
      lng: corridor.lng,
      ...vectors,
    });

    if (res) {
      setLocalSamples((prev) => [...prev, res.telemetry].slice(-18));
      setLastEvalMsg(res.reason);
      setLastAck({ kind: 'telemetry', ackId: res.ackId, duplicateDropped: res.duplicateDropped });

      if (res.triggerCandidate) {
        setPendingAlert({
          deviceId,
          eventType: res.telemetry.eventType,
          locationName: corridor.name,
          corridor: corridor.corridor,
          lat: corridor.lat,
          lng: corridor.lng,
          peakG: res.telemetry.peakG,
          peakGyroDps: res.telemetry.peakGyroDps,
          filteredMagnitudeG: res.telemetry.filteredMagnitudeG,
          speedKmh: res.telemetry.speedKmh,
          anomalyScore: res.telemetry.anomalyScore,
          reason: res.reason,
          secondsLeft: snapshot.settings.verificationCountdownSec,
        });
      }
    }
  };

  const triggerHeartbeat = async () => {
    setHeartbeatBusy(true);
    try {
      const ack = await sendDeviceHeartbeat(deviceId, {
        batteryPct: 86,
        gsmSignalPct: 74,
        gpsFix: true,
      });
      if (ack) {
        setLastAck({ kind: 'heartbeat', ackId: ack.ackId, duplicateDropped: false });
        setLastEvalMsg(`Device heartbeat recorded for ${deviceId} (${ack.status}).`);
      }
    } finally {
      setHeartbeatBusy(false);
    }
  };

  const confirmEmergencyNow = async () => {
    if (!pendingAlert) return;
    const alert = pendingAlert;
    setPendingAlert(null);
    const inc = await createIncident({
      title:
        alert.eventType === 'Manual SOS'
          ? `Manual SOS — ${alert.locationName}`
          : `${alert.eventType} confirmed`,
      locationName: alert.locationName,
      corridor: alert.corridor,
      lat: alert.lat,
      lng: alert.lng,
      source: alert.eventType === 'Manual SOS' ? 'Manual SOS' : mode === 'Hardware' ? 'ESP32 Hardware' : 'ESP32 Simulation',
      deviceId: alert.deviceId,
      vehicleCount,
      witnessNote: witnessNote || alert.reason,
      verifiedByOperator: true,
      sensorEvidence: {
        peakG: alert.peakG,
        peakGyroDps: alert.peakGyroDps,
        filteredMagnitudeG: alert.filteredMagnitudeG,
        speedKmh: alert.speedKmh,
        anomalyScore: alert.anomalyScore,
        eventType: alert.eventType,
      },
    });
    if (inc) {
      setSelectedIncidentId(inc.id);
      navigate('/incidents');
    }
  };

  return (
    <div className="space-y-6">
      {/* Mode & connectivity controls */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="inline-flex items-center gap-1 p-1 bg-white border border-[#E5E7EB] rounded-md shadow-xs">
          {(['Simulation', 'Hardware'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer ${
                mode === m ? 'bg-[#17191D] text-white' : 'text-[#4B5563] hover:text-[#17191D]'
              }`}
            >
              {m} Mode
            </button>
          ))}
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={() => void updateSettings({ connectivityOnline: !snapshot.settings.connectivityOnline })}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border cursor-pointer transition-colors ${
              snapshot.settings.connectivityOnline
                ? 'border-[#20A36B]/50 text-[#187A50] bg-[#F0F9F4]'
                : 'border-[#F0A52B]/60 text-[#9A5B00] bg-[#FFF8EB]'
            }`}
          >
            {snapshot.settings.connectivityOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
            {snapshot.settings.connectivityOnline ? 'Network: Online (Simulate Outage)' : 'Network: Offline (Reconnect)'}
          </button>
          <button
            onClick={() => void fireReading('sos')}
            className="px-3.5 py-1.5 text-xs font-bold bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md cursor-pointer"
          >
            Trigger Manual SOS
          </button>
        </div>
      </div>

      {/* Verification countdown panel */}
      {pendingAlert && (
        <div className="bg-[#FEF2F2] border border-[#E52B32]/50 rounded-lg p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-[#E52B32] text-sm font-bold">
                <AlertOctagon className="w-4 h-4" />
                Possible {pendingAlert.eventType} detected · Verification countdown active
              </div>
              <p className="text-xs text-[#17191D]">{pendingAlert.reason}</p>
              <p className="text-xs text-[#4B5563]">
                Location: <span className="font-semibold text-[#17191D]">{pendingAlert.locationName}</span> · Peak{' '}
                <span className="font-mono font-semibold text-[#E52B32] tabular-nums">{pendingAlert.peakG}g</span> · Gyro{' '}
                <span className="font-mono font-semibold text-[#B86E00] tabular-nums">{pendingAlert.peakGyroDps}°/s</span> · Anomaly{' '}
                <span className="font-mono font-semibold text-[#1B6EC2] tabular-nums">{pendingAlert.anomalyScore}</span>
              </p>
            </div>
            <div className="text-right">
              <div className="text-[11px] font-medium text-[#4B5563]">Escalate to review in</div>
              <div className="font-mono text-3xl font-bold text-[#E52B32] tabular-nums">
                {String(pendingAlert.secondsLeft).padStart(2, '0')}s
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={() => void confirmEmergencyNow()}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold bg-[#E52B32] hover:bg-[#D02229] text-white rounded-md cursor-pointer"
            >
              <ShieldCheck className="w-4 h-4" /> Confirm Emergency Now
            </button>
            <button
              onClick={() => {
                setPendingAlert(null);
                setLastEvalMsg('Candidate cancelled by occupant as false alarm.');
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded-md cursor-pointer"
            >
              <X className="w-4 h-4" /> Cancel False Alarm
            </button>
            <span className="text-[11px] text-[#4B5563]">
              Unverified events escalate to Pending Verification, never auto-confirmed without review.
            </span>
          </div>
        </div>
      )}

      {/* Telemetry & Trigger Grid */}
      <div className="grid lg:grid-cols-12 gap-5">
        <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-[#17191D]">
                {mode === 'Simulation' ? 'ESP32 + MPU6050 simulator' : 'Hardware telemetry endpoint'}
              </h2>
              <DataSourceTag
                label={
                  mode === 'Simulation'
                    ? 'SIMULATED'
                    : mqttStatus.connected
                      ? 'LIVE'
                      : mqttStatus.configured
                        ? 'OFFLINE'
                        : 'UNAVAILABLE'
                }
              />
            </div>
            <p className="text-xs text-[#4B5563]">{lastEvalMsg}</p>
            {lastAck?.ackId && (
              <p className="font-mono text-[11px] text-[#1B6EC2] tabular-nums">
                Last {lastAck.kind} ack: {lastAck.ackId}
                {lastAck.duplicateDropped ? ' · duplicate dropped' : ''}
              </p>
            )}
          </div>

          {mode === 'Hardware' ? (
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-md bg-[#F9FAFB] border border-[#E5E7EB] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[#4B5563] font-medium">MQTT Broker Status</span>
                  <span className="flex items-center gap-2">
                    <DataSourceTag
                      label={mqttStatus.connected ? 'LIVE' : mqttStatus.configured ? 'OFFLINE' : 'UNAVAILABLE'}
                    />
                    <span className={mqttStatus.connected ? 'text-[#187A50] font-semibold' : 'text-[#B86E00] font-semibold'}>
                      {mqttStatus.connected ? 'Connected' : mqttStatus.configured ? 'Disconnected' : 'Not Configured'}
                    </span>
                  </span>
                </div>
                <div className="font-mono text-[11px] text-[#17191D] truncate">{mqttStatus.brokerLabel}</div>
                <div className="text-[11px] text-[#6B7280]">
                  Received: <span className="font-mono tabular-nums font-semibold text-[#17191D]">{mqttStatus.messagesReceived}</span> · Duplicates dropped:{' '}
                  <span className="font-mono tabular-nums font-semibold text-[#17191D]">{mqttStatus.duplicatesDropped}</span>
                </div>
              </div>

              {selectedDevice && (
                <div className="p-3 rounded-md bg-[#F9FAFB] border border-[#E5E7EB] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[#17191D]">
                      {selectedDevice.id} health ·{' '}
                      <span className={selectedDevice.status === 'Offline' ? 'text-[#E52B32]' : 'text-[#187A50]'}>
                        {selectedDevice.status}
                      </span>
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() =>
                          void calibrateDevice(selectedDevice.id, {
                            accelOffsetX: 0.04,
                            accelOffsetY: -0.02,
                            accelOffsetZ: 0.01,
                            gyroOffsetX: 0.6,
                            gyroOffsetY: -0.4,
                            gyroOffsetZ: 0.2,
                          })
                        }
                        className="px-2 py-1 text-[11px] font-semibold bg-white border border-[#D1D5DB] hover:border-[#17191D] text-[#17191D] rounded cursor-pointer"
                      >
                        Calibrate IMU
                      </button>
                      <button
                        disabled={heartbeatBusy}
                        onClick={() => void triggerHeartbeat()}
                        className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-semibold bg-white border border-[#D1D5DB] hover:border-[#17191D] text-[#17191D] rounded cursor-pointer disabled:opacity-50"
                      >
                        <Activity className="w-3 h-3" /> {heartbeatBusy ? 'Sending...' : 'Send Heartbeat'}
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                    <div>
                      <div className="text-[#6B7280]">Battery</div>
                      <div className="font-mono font-semibold text-[#17191D] tabular-nums">
                        {selectedDevice.batteryPct !== null ? `${selectedDevice.batteryPct}%` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7280]">GSM Signal</div>
                      <div className="font-mono font-semibold text-[#17191D] tabular-nums">
                        {selectedDevice.gsmSignalPct !== undefined && selectedDevice.gsmSignalPct !== null ? `${selectedDevice.gsmSignalPct}%` : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7280]">GPS Fix</div>
                      <div className="font-semibold text-[#17191D]">
                        {selectedDevice.gpsFix === undefined || selectedDevice.gpsFix === null ? '—' : selectedDevice.gpsFix ? 'Locked' : 'No Fix'}
                      </div>
                    </div>
                    <div>
                      <div className="text-[#6B7280]">Heartbeats</div>
                      <div className="font-mono font-semibold text-[#17191D] tabular-nums">
                        {selectedDevice.heartbeatCount ?? 0}
                      </div>
                    </div>
                  </div>
                  {selectedDevice.calibration && (
                    <div className="text-[10px] font-mono text-[#187A50]">
                      Calibrated @ {formatTimeShort(selectedDevice.calibration.calibratedAt)} (Ax {selectedDevice.calibration.accelOffsetX}, Ay {selectedDevice.calibration.accelOffsetY}, Gz {selectedDevice.calibration.gyroOffsetZ})
                    </div>
                  )}
                </div>
              )}

              <div className="p-3 rounded-md bg-[#17191D] font-mono text-[11px] text-[#F4F5F7] overflow-x-auto whitespace-pre">
                {`POST ${ESP32_INTEGRATION_CONTRACT.httpsEndpoints.telemetry.path}\nPOST ${ESP32_INTEGRATION_CONTRACT.httpsEndpoints.heartbeat.path}\nTopics:\n  ${ESP32_INTEGRATION_CONTRACT.mqttTopics.telemetry}\n  ${ESP32_INTEGRATION_CONTRACT.mqttTopics.events}\n  ${ESP32_INTEGRATION_CONTRACT.mqttTopics.status}`}
              </div>
              <p className="text-[#4B5563] leading-relaxed">
                HTTPS ingestion accepts a verified Firebase token or configured <span className="font-mono text-[#17191D]">x-device-key</span>. MQTT stays accurately labeled unavailable unless <span className="font-mono text-[#17191D]">MQTT_BROKER_URL</span> connects live.
              </p>
            </div>
          ) : (
            <div className="space-y-3.5 text-xs">
              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Source device</span>
                <select
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded-md text-[#17191D] focus:outline-none focus:border-[#238BFF]"
                >
                  {snapshot.devices.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.id} · {d.vehicleLabel}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Simulated GPS corridor</span>
                <select
                  value={corridorIdx}
                  onChange={(e) => setCorridorIdx(Number(e.target.value))}
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded-md text-[#17191D] focus:outline-none focus:border-[#238BFF]"
                >
                  {COIMBATORE_CORRIDORS.map((c, i) => (
                    <option key={c.name} value={i}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1">
                  <span className="text-[#4B5563] font-medium">Vehicles reported</span>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={vehicleCount}
                    onChange={(e) => setVehicleCount(Math.max(1, Number(e.target.value)))}
                    className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded-md font-mono text-[#17191D]"
                  />
                </label>
                <div className="space-y-1">
                  <span className="text-[#4B5563] font-medium">Active thresholds</span>
                  <div className="h-9 px-2.5 flex items-center bg-[#F4F5F7] border border-[#E5E7EB] rounded-md font-mono font-semibold text-[#17191D] tabular-nums">
                    {snapshot.settings.impactThresholdG}g · {snapshot.settings.gyroThresholdDps}°/s
                  </div>
                </div>
              </div>

              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Optional witness / context note</span>
                <input
                  type="text"
                  value={witnessNote}
                  onChange={(e) => setWitnessNote(e.target.value)}
                  placeholder="e.g., Rear-end impact near merge lane"
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded-md text-[#17191D] placeholder:text-[#6B7280] focus:outline-none focus:border-[#238BFF]"
                />
              </label>

              <div className="pt-1 grid grid-cols-2 gap-2">
                <button
                  onClick={() => void fireReading('nominal')}
                  className="px-3 py-2 rounded-md bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] font-semibold cursor-pointer"
                >
                  Normal Reading
                </button>
                <button
                  onClick={() => void fireReading('brake')}
                  className="px-3 py-2 rounded-md bg-[#FFF8EB] border border-[#F0A52B]/60 text-[#9A5B00] hover:bg-[#FEEBC8] font-semibold cursor-pointer"
                >
                  Hard Brake (Filter Test)
                </button>
                <button
                  onClick={() => void fireReading('side')}
                  className="px-3 py-2 rounded-md bg-[#F0A52B] hover:bg-[#D9911E] text-[#17191D] font-bold cursor-pointer"
                >
                  Simulate Side Impact
                </button>
                <button
                  onClick={() => void fireReading('frontal')}
                  className="px-3 py-2 rounded-md bg-[#E52B32] hover:bg-[#D02229] text-white font-bold cursor-pointer"
                >
                  Simulate Frontal Crash
                </button>
                <button
                  onClick={() => void fireReading('rollover')}
                  className="col-span-2 px-3 py-2 rounded-md bg-[#FEF2F2] border border-[#E52B32]/50 text-[#E52B32] hover:bg-[#FEE2E2] font-bold cursor-pointer"
                >
                  Simulate Rollover / High Angular Velocity
                </button>
                <button
                  disabled={heartbeatBusy}
                  onClick={() => void triggerHeartbeat()}
                  className="col-span-2 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-[#F4F5F7] border border-[#D1D5DB] text-[#17191D] hover:bg-[#E5E7EB]/70 font-semibold cursor-pointer disabled:opacity-50"
                >
                  <Activity className="w-3.5 h-3.5 text-[#1B6EC2]" />
                  {heartbeatBusy ? 'Sending Heartbeat...' : 'Send Device Heartbeat (Ack Check)'}
                </button>
              </div>
            </div>
          )}
        </section>

        {/* Live Sensor Waveform */}
        <section className="lg:col-span-7 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#17191D]">Edge AI filtered sensor waveform</h2>
              <p className="text-xs text-[#6B7280]">
                Filtered acceleration magnitude (g) &amp; resultant angular velocity (°/s)
              </p>
            </div>
            <span className="font-mono text-xs font-semibold text-[#1B6EC2] tabular-nums">{samples.length} samples</span>
          </div>

          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={samples.map((s, i) => ({ idx: i + 1, g: s.filteredMagnitudeG, gyro: Number((s.peakGyroDps / 35).toFixed(2)) }))}>
                <CartesianGrid stroke="#E5E7EB" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="idx" stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#6B7280" fontSize={11} tickLine={false} axisLine={false} width={28} />
                <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                <Line type="monotone" dataKey="g" stroke="#E52B32" strokeWidth={2.25} dot={false} name="Filtered G-force" />
                <Line type="monotone" dataKey="gyro" stroke="#238BFF" strokeWidth={2.25} dot={false} name="Scaled Gyro (°/s ÷ 35)" />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>
      </div>

      {/* ESP32 Integration Contract Panel (Hardware Mode) */}
      {mode === 'Hardware' && (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm font-bold text-[#17191D]">
                  ESP32 Hardware Integration Contract (v{ESP32_INTEGRATION_CONTRACT.protocolVersion})
                </h2>
                <DataSourceTag label="LIVE" />
              </div>
              <p className="text-xs text-[#6B7280] mt-0.5">
                Supported hardware: {ESP32_INTEGRATION_CONTRACT.hardwareSupported.join(' · ')}
              </p>
            </div>
            <span className="font-mono text-[11px] text-[#4B5563]">GET /api/sensors/contract</span>
          </div>

          <div className="grid md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="font-semibold text-[#17191D]">HTTPS Endpoints &amp; Authentication</div>
              <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-md bg-[#F9FAFB]">
                {Object.entries(ESP32_INTEGRATION_CONTRACT.httpsEndpoints).map(([name, ep]) => (
                  <div key={name} className="px-3 py-2 space-y-0.5">
                    <div className="font-mono font-semibold text-[#17191D]">
                      <span className="text-[#1B6EC2]">{ep.method}</span> {ep.path}
                    </div>
                    <div className="text-[11px] text-[#6B7280]">Auth: {ep.auth}</div>
                  </div>
                ))}
              </div>
              <div className="p-3 rounded-md bg-[#F9FAFB] border border-[#E5E7EB] space-y-1 text-[11px] text-[#4B5563]">
                <div><span className="font-semibold text-[#17191D]">Timestamps:</span> {ESP32_INTEGRATION_CONTRACT.timestampFormat}</div>
                <div><span className="font-semibold text-[#17191D]">Deduplication:</span> {ESP32_INTEGRATION_CONTRACT.deduplication}</div>
              </div>
              <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-md bg-[#F9FAFB]">
                {Object.entries(ESP32_INTEGRATION_CONTRACT.errorCodes).map(([code, msg]) => (
                  <div key={code} className="px-3 py-1.5 flex items-center gap-3 text-[11px]">
                    <span className="font-mono font-bold text-[#E52B32] tabular-nums">{code}</span>
                    <span className="text-[#4B5563]">{msg}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <div className="font-semibold text-[#17191D]">Sample Telemetry Payload (JSON)</div>
              <pre className="p-3 rounded-md bg-[#17191D] font-mono text-[11px] text-[#F4F5F7] overflow-x-auto max-h-52">
                {JSON.stringify(ESP32_INTEGRATION_CONTRACT.sampleTelemetryPayload, null, 2)}
              </pre>
              <div className="font-semibold text-[#17191D] pt-1">Sample Server Acknowledgment</div>
              <pre className="p-3 rounded-md bg-[#17191D] font-mono text-[11px] text-[#A7F3D0] overflow-x-auto">
                {JSON.stringify(ESP32_INTEGRATION_CONTRACT.sampleAckResponse, null, 2)}
              </pre>
            </div>
          </div>

          {/* Complete Wiring & Firmware Guide */}
          <div className="pt-4 border-t border-[#E5E7EB] space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold text-[#17191D]">
                Hardware Wiring &amp; Firmware Guide (v{ESP32_HARDWARE_GUIDE.version})
              </h3>
              <span className="font-mono text-[11px] text-[#6B7280]">GET /api/sensors/hardware-guide</span>
            </div>
            <div className="overflow-x-auto border border-[#E5E7EB] rounded-md">
              <table className="w-full text-[11px]">
                <thead>
                  <tr className="bg-[#F9FAFB] border-b border-[#E5E7EB] text-left text-[#6B7280]">
                    <th className="px-3 py-2 font-semibold">Module</th>
                    <th className="px-3 py-2 font-semibold">Bus</th>
                    <th className="px-3 py-2 font-semibold">Pin Wiring</th>
                    <th className="px-3 py-2 font-semibold">Notes</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {ESP32_HARDWARE_GUIDE.wiring.map((w) => (
                    <tr key={w.module}>
                      <td className="px-3 py-2 font-semibold text-[#17191D] whitespace-nowrap">{w.module}</td>
                      <td className="px-3 py-2 font-mono text-[#1B6EC2] whitespace-nowrap">{w.bus}</td>
                      <td className="px-3 py-2 font-mono text-[#17191D]">{w.pins}</td>
                      <td className="px-3 py-2 text-[#4B5563]">{w.notes}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="grid md:grid-cols-2 gap-3 text-[11px]">
              <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB] space-y-1">
                <div className="font-semibold text-[#17191D]">Calibration Steps</div>
                <ol className="list-decimal list-inside space-y-0.5 text-[#4B5563]">
                  {ESP32_HARDWARE_GUIDE.calibrationSteps.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </div>
              <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB] space-y-1 text-[#4B5563]">
                <div className="font-semibold text-[#17191D]">Offline Buffer &amp; Watchdog Policy</div>
                <div>{ESP32_HARDWARE_GUIDE.firmwareConfig.OFFLINE_QUEUE_STORAGE}</div>
                <div className="font-mono text-[10px] text-[#17191D] pt-1">
                  Heartbeat: {ESP32_HARDWARE_GUIDE.firmwareConfig.HEARTBEAT_INTERVAL_SEC}s · Disconnect timeout: {ESP32_HARDWARE_GUIDE.firmwareConfig.DISCONNECT_TIMEOUT_SEC}s
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Offline Event Queue & Delivery History */}
      <section className="bg-white border border-[#E5E7EB] rounded-lg overflow-hidden shadow-xs">
        <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3 bg-[#F9FAFB]">
          <div>
            <h2 className="text-sm font-bold text-[#17191D]">Offline event queue &amp; delivery history</h2>
            <p className="text-xs text-[#6B7280]">
              Lifecycle: Detected → Pending Verification → Confirmed → Transmitted → Delivered
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => clearDeliveredQueue()}
              className="px-3 py-1.5 text-xs font-medium text-[#4B5563] hover:text-[#17191D] bg-white border border-[#D1D5DB] rounded-md cursor-pointer"
            >
              Clear delivered
            </button>
            <button
              onClick={() => void syncOfflineQueue()}
              disabled={!snapshot.settings.connectivityOnline}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#238BFF] hover:bg-[#1B6EC2] disabled:opacity-40 text-white rounded-md cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Retry Sync ({offlineQueue.filter((q) => q.stage !== 'Delivered').length})
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] text-left">
                <th className="px-5 py-2.5 font-semibold">Queue ID</th>
                <th className="px-4 py-2.5 font-semibold">Device</th>
                <th className="px-4 py-2.5 font-semibold">Event</th>
                <th className="px-4 py-2.5 font-semibold">Location</th>
                <th className="px-4 py-2.5 font-semibold text-right">Impact</th>
                <th className="px-4 py-2.5 font-semibold">Stage</th>
                <th className="px-5 py-2.5 font-semibold text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {offlineQueue.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-5 py-6 text-center text-[#6B7280]">
                    No buffered offline events. Toggle &ldquo;Network: Offline&rdquo; above and confirm an emergency to test local queue recovery.
                  </td>
                </tr>
              ) : (
                offlineQueue.map((q) => (
                  <tr key={q.id} className="hover:bg-[#F9FAFB]">
                    <td className="px-5 py-2.5 font-mono font-semibold text-[#17191D] tabular-nums">{q.id}</td>
                    <td className="px-4 py-2.5 font-mono text-[#4B5563]">{q.deviceId}</td>
                    <td className="px-4 py-2.5 text-[#17191D] font-medium">{q.eventType}</td>
                    <td className="px-4 py-2.5 text-[#4B5563]">{q.locationName}</td>
                    <td className="px-4 py-2.5 text-right font-mono font-semibold text-[#B86E00] tabular-nums">{q.peakG}g</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`font-semibold ${
                          q.stage === 'Delivered'
                            ? 'text-[#187A50]'
                            : q.stage === 'Failed'
                              ? 'text-[#E52B32]'
                              : q.stage === 'Transmitted'
                                ? 'text-[#1B6EC2]'
                                : 'text-[#B86E00]'
                        }`}
                      >
                        {q.stage}
                      </span>
                      {q.retryCount > 0 && (
                        <span className="ml-1.5 font-mono text-[10px] text-[#6B7280]">r{q.retryCount}</span>
                      )}
                      {q.lastError && (
                        <div className="text-[10px] text-[#E52B32] mt-0.5">{q.lastError}</div>
                      )}
                    </td>
                    <td className="px-5 py-2.5 text-right font-mono text-[#6B7280] tabular-nums">
                      {formatTimeShort(q.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
