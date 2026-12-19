import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertOctagon,
  ArrowLeft,
  CheckCircle2,
  LocateFixed,
  Search,
  Upload,
  X,
} from 'lucide-react';
import { useEcosystem } from '../context/EcosystemContext.tsx';
import { COIMBATORE_CORRIDORS } from '../lib/seedData.ts';
import type { CitizenReportDetails } from '../types/ecosystem.ts';
import {
  DataSourceTag,
  formatTimeShort,
  incidentStatusColorClass,
  priorityColorClass,
} from '../components/StatusText.tsx';

const ACCIDENT_TYPES: CitizenReportDetails['accidentType'][] = [
  'Vehicle Collision',
  'Two-Wheeler / Pedestrian',
  'Rollover',
  'Multi-Vehicle Pileup',
  'Fire / Smoke',
  'Medical Distress / SOS',
];

interface SubmissionReceipt {
  id: string;
  trackingCode: string;
  status: string;
  recommendedPriority: string;
  duplicateDetected: boolean;
  duplicateOfIncidentId: string | null;
  locationName: string;
  detectedAt: string;
  mode: 'LIVE' | 'SIMULATED';
}

interface TrackedIncident {
  id: string;
  trackingCode: string;
  status: string;
  priority: string;
  source: string;
  accidentType: string;
  locationName: string;
  detectedAt: string;
  updatedAt: string;
  ambulanceCallsign: string | null;
  ambulanceEtaMin: number | null;
  hospitalShortName: string | null;
  hospitalResponseStatus: string | null;
  cancellationRequested: boolean;
  cancellationReason: string | null;
  timeline: { timestamp: string; stage: string; detail: string }[];
}

async function readApiJson<T extends { error?: string }>(
  res: Response,
): Promise<{ ok: true; data: T } | { ok: false; message: string }> {
  const text = await res.text();
  if (!text) {
    return {
      ok: false,
      message: `SOS server returned an empty response (HTTP ${res.status}).`,
    };
  }
  try {
    return { ok: true, data: JSON.parse(text) as T };
  } catch {
    const snippet = text.trimStart().toLowerCase();
    const looksHtml = snippet.startsWith('<!doctype') || snippet.startsWith('<html');
    if (looksHtml) {
      return {
        ok: false,
        message: `SOS backend API is unreachable (HTTP ${res.status} returned HTML instead of JSON). Verify the Express server is running and handling /api routes.`,
      };
    }
    return {
      ok: false,
      message: `Unexpected non-JSON response from SOS server (HTTP ${res.status}).`,
    };
  }
}

function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      reject(new Error('Only JPEG, PNG, or WebP images are supported.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read selected image.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 960;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas unavailable for image compression.'));
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        if (dataUrl.length > 470_000) {
          reject(new Error('Compressed image is still too large (limit 350 KB).'));
          return;
        }
        resolve(dataUrl);
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export function CitizenSosPage({ embedded = false }: { embedded?: boolean }) {
  const { user, snapshot, createIncident } = useEcosystem();
  const [tab, setTab] = useState<'report' | 'track'>('report');

  // Form state
  const [accidentType, setAccidentType] = useState<CitizenReportDetails['accidentType']>('Vehicle Collision');
  const [corridorIdx, setCorridorIdx] = useState(0);
  const [manualCoords, setManualCoords] = useState(false);
  const [lat, setLat] = useState(COIMBATORE_CORRIDORS[0].lat);
  const [lng, setLng] = useState(COIMBATORE_CORRIDORS[0].lng);
  const [locationName, setLocationName] = useState(COIMBATORE_CORRIDORS[0].name);
  const [locationSource, setLocationSource] = useState<'GPS' | 'Manual'>('Manual');
  const [gpsStatus, setGpsStatus] = useState<string | null>(null);
  const [vehicleCountInput, setVehicleCountInput] = useState('1');
  const [description, setDescription] = useState('');
  const [reporterName, setReporterName] = useState('');
  const [reporterPhone, setReporterPhone] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SubmissionReceipt | null>(null);

  // Tracking state
  const [trackCode, setTrackCode] = useState('');
  const [trackLoading, setTrackLoading] = useState(false);
  const [trackError, setTrackError] = useState<string | null>(null);
  const [tracked, setTracked] = useState<TrackedIncident | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelMsg, setCancelMsg] = useState<string | null>(null);

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      setGpsStatus('Browser GPS unavailable — please choose a corridor or enter coordinates manually.');
      return;
    }
    setGpsStatus('Requesting GPS fix...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const nextLat = Number(pos.coords.latitude.toFixed(5));
        const nextLng = Number(pos.coords.longitude.toFixed(5));
        setLat(nextLat);
        setLng(nextLng);
        setLocationName(`GPS Location (${nextLat.toFixed(4)}, ${nextLng.toFixed(4)})`);
        setLocationSource('GPS');
        setManualCoords(true);
        setGpsStatus(`GPS acquired (±${Math.round(pos.coords.accuracy)} m).`);
      },
      () => {
        setGpsStatus('Location permission denied — use manual corridor selection below.');
      },
      { enableHighAccuracy: true, timeout: 8000 },
    );
  };

  const handleCorridorChange = (idx: number) => {
    setCorridorIdx(idx);
    const c = COIMBATORE_CORRIDORS[idx];
    if (c) {
      setLat(c.lat);
      setLng(c.lng);
      setLocationName(c.name);
      setLocationSource('Manual');
    }
  };

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setPhotoError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      setPhotoDataUrl(compressed);
    } catch (err) {
      setPhotoError(err instanceof Error ? err.message : 'Unable to attach image.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    setSubmitting(true);
    const parsedVehicleCount =
      vehicleCountInput.trim() === ''
        ? 1
        : Math.max(0, Math.floor(Number(vehicleCountInput) || 0));

    try {
      if (user?.isDemo) {
        const created = await createIncident({
          title: `Citizen SOS — ${accidentType}`,
          locationName,
          corridor: COIMBATORE_CORRIDORS[corridorIdx]?.corridor || locationName,
          lat,
          lng,
          source: 'Citizen SOS',
          vehicleCount: parsedVehicleCount,
          witnessNote: description || `${accidentType} reported via Citizen SOS.`,
          verifiedByOperator: false,
          citizenReport: {
            accidentType,
            reporterName: reporterName || undefined,
            reporterPhone: reporterPhone || undefined,
            description: description || `${accidentType} reported via Citizen SOS.`,
            photoDataUrl: photoDataUrl || undefined,
            trackingCode: `RRX-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
            locationSource,
          },
        });
        if (created) {
          setReceipt({
            id: created.id,
            trackingCode: created.citizenReport?.trackingCode || created.id,
            status: created.status,
            recommendedPriority: created.priority,
            duplicateDetected: false,
            duplicateOfIncidentId: null,
            locationName: created.locationName,
            detectedAt: created.detectedAt,
            mode: 'SIMULATED',
          });
          setTrackCode(created.id);
        }
        return;
      }

      const res = await fetch('/api/citizen/sos', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accidentType,
          lat,
          lng,
          locationName,
          corridor: COIMBATORE_CORRIDORS[corridorIdx]?.corridor || locationName,
          locationSource,
          vehicleCount: parsedVehicleCount,
          description,
          reporterName,
          reporterPhone,
          photoDataUrl: photoDataUrl || undefined,
        }),
      });
      const parsed = await readApiJson<SubmissionReceipt & { error?: string }>(res);
      if (!parsed.ok) {
        setSubmitError(`${parsed.message} If in danger, call local emergency services directly.`);
        return;
      }
      const data = parsed.data;
      if (!res.ok) {
        setSubmitError(data.error || `Could not submit SOS request (HTTP ${res.status}).`);
        return;
      }
      setReceipt({ ...data, mode: 'LIVE' });
      setTrackCode(data.trackingCode || data.id);
    } catch {
      setSubmitError('Network error while submitting SOS. Check your connection and confirm the backend server is reachable. If in danger, call local emergency services directly.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackLookup = async (codeOverride?: string) => {
    const code = (codeOverride ?? trackCode).trim().toUpperCase();
    if (!code) return;
    setTrackLoading(true);
    setTrackError(null);
    setCancelMsg(null);
    try {
      if (user?.isDemo) {
        const inc = snapshot.incidents.find(
          (i) => i.id.toUpperCase() === code || i.citizenReport?.trackingCode?.toUpperCase() === code,
        );
        if (!inc) {
          setTracked(null);
          setTrackError('No sandbox incident matched that ID or tracking code.');
          return;
        }
        const amb = snapshot.ambulances.find((a) => a.id === inc.assignedAmbulanceId);
        const hosp = snapshot.hospitals.find((h) => h.id === inc.assignedHospitalId);
        setTracked({
          id: inc.id,
          trackingCode: inc.citizenReport?.trackingCode || inc.id,
          status: inc.status,
          priority: inc.priority,
          source: inc.source,
          accidentType: inc.citizenReport?.accidentType || inc.title,
          locationName: inc.locationName,
          detectedAt: inc.detectedAt,
          updatedAt: inc.updatedAt,
          ambulanceCallsign: amb?.callsign ?? null,
          ambulanceEtaMin: inc.activeRoute?.etaMinutes ?? null,
          hospitalShortName: hosp?.shortName ?? null,
          hospitalResponseStatus: inc.hospitalResponse?.status ?? null,
          cancellationRequested: Boolean(inc.citizenReport?.cancellationRequestedAt),
          cancellationReason: inc.citizenReport?.cancellationReason ?? null,
          timeline: inc.timeline.slice(-8).map((t) => ({
            timestamp: t.timestamp,
            stage: t.stage,
            detail: t.detail,
          })),
        });
        return;
      }

      const res = await fetch(`/api/citizen/sos/${encodeURIComponent(code)}`);
      const parsed = await readApiJson<TrackedIncident & { error?: string }>(res);
      if (!parsed.ok) {
        setTracked(null);
        setTrackError(parsed.message);
        return;
      }
      const data = parsed.data;
      if (!res.ok) {
        setTracked(null);
        setTrackError(data.error || `Incident not found (HTTP ${res.status}).`);
        return;
      }
      setTracked(data);
    } catch {
      setTrackError('Unable to check status right now.');
    } finally {
      setTrackLoading(false);
    }
  };

  const handleRequestCancel = async () => {
    if (!tracked) return;
    setCancelMsg(null);
    if (user?.isDemo) {
      setTracked({
        ...tracked,
        cancellationRequested: true,
        cancellationReason: cancelReason || 'Reporter requested cancellation.',
      });
      setCancelMsg('Cancellation request recorded in local sandbox.');
      return;
    }
    try {
      const res = await fetch(`/api/citizen/sos/${encodeURIComponent(tracked.trackingCode || tracked.id)}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: cancelReason || 'Reporter requested emergency cancellation.' }),
      });
      const parsed = await readApiJson<{ error?: string }>(res);
      if (!parsed.ok) {
        setCancelMsg(parsed.message);
        return;
      }
      if (!res.ok) {
        setCancelMsg(parsed.data.error || `Could not submit cancellation request (HTTP ${res.status}).`);
        return;
      }
      setCancelMsg('Cancellation request sent to the control room for review.');
      void handleTrackLookup(tracked.trackingCode || tracked.id);
    } catch {
      setCancelMsg('Network error while requesting cancellation. Please retry or contact the control room.');
    }
  };

  const content = (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-xl font-bold text-[#17191D]">Citizen Emergency SOS Portal</h2>
            <DataSourceTag label={user?.isDemo ? 'SIMULATED' : 'LIVE'} />
          </div>
          <p className="text-xs text-[#4B5563] mt-1">
            Submissions enter the same verification, rule-based prioritization, and dispatch pipeline as IoT crash alerts.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 p-1 bg-white border border-[#E5E7EB] rounded-md shadow-xs">
          <button
            onClick={() => setTab('report')}
            className={`px-3 py-1.5 text-xs font-semibold rounded cursor-pointer ${
              tab === 'report' ? 'bg-[#E52B32] text-white' : 'text-[#4B5563] hover:text-[#17191D]'
            }`}
          >
            Report Emergency
          </button>
          <button
            onClick={() => setTab('track')}
            className={`px-3 py-1.5 text-xs font-semibold rounded cursor-pointer ${
              tab === 'track' ? 'bg-[#17191D] text-white' : 'text-[#4B5563] hover:text-[#17191D]'
            }`}
          >
            Track / Cancel Status
          </button>
        </div>
      </div>

      {tab === 'report' && receipt ? (
        <div className="bg-white border border-[#E5E7EB] rounded-lg p-6 space-y-4 shadow-xs max-w-2xl">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-6 h-6 text-[#20A36B] shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="text-base font-bold text-[#17191D]">SOS Submission Received</div>
              <p className="text-xs text-[#4B5563]">
                Keep your tracking code below to follow dispatch progress or submit a cancellation request.
              </p>
            </div>
          </div>

          {receipt.duplicateDetected && receipt.duplicateOfIncidentId && (
            <div className="p-3 rounded-md bg-[#FFF8EB] border border-[#F0A52B]/60 text-xs text-[#9A5B00]">
              <strong>Duplicate alert detected:</strong> Another active incident ({receipt.duplicateOfIncidentId}) was reported within 350m in the last 30 minutes. Your report has been linked for coordinator review.
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
              <div className="text-[#6B7280]">Incident ID</div>
              <div className="font-mono text-base font-bold text-[#17191D] mt-0.5">{receipt.id}</div>
            </div>
            <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
              <div className="text-[#6B7280]">Tracking Code</div>
              <div className="font-mono text-base font-bold text-[#E52B32] mt-0.5">{receipt.trackingCode}</div>
            </div>
            <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
              <div className="text-[#6B7280]">Initial Status</div>
              <div className="font-semibold text-[#B86E00] mt-0.5">{receipt.status}</div>
            </div>
            <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
              <div className="text-[#6B7280]">Estimated Priority <DataSourceTag label="RULE-BASED" /></div>
              <div className="font-bold text-[#17191D] mt-0.5">{receipt.recommendedPriority}</div>
            </div>
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              onClick={() => {
                setTab('track');
                setTrackCode(receipt.trackingCode);
                void handleTrackLookup(receipt.trackingCode);
              }}
              className="px-4 py-2 text-xs font-semibold bg-[#17191D] hover:bg-[#25282D] text-white rounded-md cursor-pointer"
            >
              Track Live Status
            </button>
            <button
              onClick={() => {
                setReceipt(null);
                setDescription('');
                setPhotoDataUrl(null);
              }}
              className="px-4 py-2 text-xs font-semibold bg-white border border-[#D1D5DB] text-[#17191D] hover:bg-[#F4F5F7] rounded-md cursor-pointer"
            >
              Submit Another Report
            </button>
          </div>
        </div>
      ) : tab === 'report' ? (
        <form onSubmit={(e) => void handleSubmit(e)} className="grid lg:grid-cols-12 gap-5 items-start">
          <section className="lg:col-span-7 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs text-xs">
            <h3 className="text-sm font-bold text-[#17191D]">Emergency Details</h3>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Emergency / accident type</span>
                <select
                  value={accidentType}
                  onChange={(e) => setAccidentType(e.target.value as CitizenReportDetails['accidentType'])}
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
                >
                  {ACCIDENT_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Vehicles involved</span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={vehicleCountInput}
                  onChange={(e) => setVehicleCountInput(e.target.value)}
                  placeholder="Enter any count"
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                />
              </label>
            </div>

            <div className="p-3.5 rounded-md bg-[#F9FAFB] border border-[#E5E7EB] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[#17191D]">
                  Location ({locationSource})
                </span>
                <button
                  type="button"
                  onClick={handleCaptureGps}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-[#D1D5DB] hover:border-[#17191D] text-[#17191D] font-semibold rounded cursor-pointer"
                >
                  <LocateFixed className="w-3.5 h-3.5 text-[#238BFF]" />
                  Auto-Capture GPS
                </button>
              </div>
              {gpsStatus && <div className="text-[11px] text-[#1B6EC2]">{gpsStatus}</div>}

              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Corridor / landmark (manual fallback)</span>
                <select
                  value={corridorIdx}
                  onChange={(e) => handleCorridorChange(Number(e.target.value))}
                  className="w-full h-9 px-2.5 bg-white border border-[#D1D5DB] rounded text-[#17191D]"
                >
                  {COIMBATORE_CORRIDORS.map((c, idx) => (
                    <option key={c.name} value={idx}>{c.name}</option>
                  ))}
                </select>
              </label>

              <label className="flex items-center gap-2 text-[#4B5563] cursor-pointer">
                <input
                  type="checkbox"
                  checked={manualCoords}
                  onChange={(e) => setManualCoords(e.target.checked)}
                  className="accent-[#238BFF]"
                />
                Edit exact latitude / longitude coordinates
              </label>

              {manualCoords && (
                <div className="grid grid-cols-2 gap-3">
                  <label className="space-y-1">
                    <span className="text-[#6B7280]">Latitude</span>
                    <input
                      type="number"
                      step="0.0001"
                      value={lat}
                      onChange={(e) => setLat(Number(e.target.value))}
                      className="w-full h-8 px-2 bg-white border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[#6B7280]">Longitude</span>
                    <input
                      type="number"
                      step="0.0001"
                      value={lng}
                      onChange={(e) => setLng(Number(e.target.value))}
                      className="w-full h-8 px-2 bg-white border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                    />
                  </label>
                </div>
              )}
            </div>

            <label className="block space-y-1">
              <span className="text-[#4B5563] font-medium">Description (injuries, trapped occupants, smoke/fire, lane blocked)</span>
              <textarea
                rows={3}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Describe visible hazards so coordinators can prioritize accurately..."
                className="w-full p-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D] placeholder:text-[#6B7280] focus:outline-none focus:border-[#238BFF]"
              />
            </label>

            <div className="grid sm:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Your name (optional)</span>
                <input
                  value={reporterName}
                  onChange={(e) => setReporterName(e.target.value)}
                  placeholder="Optional callback name"
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded text-[#17191D]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[#4B5563] font-medium">Contact phone (optional)</span>
                <input
                  type="tel"
                  value={reporterPhone}
                  onChange={(e) => setReporterPhone(e.target.value)}
                  placeholder="Kept private from public tracking"
                  className="w-full h-9 px-2.5 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
                />
              </label>
            </div>
          </section>

          <section className="lg:col-span-5 bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-4 shadow-xs text-xs">
            <h3 className="text-sm font-bold text-[#17191D]">Supporting Photo &amp; Submit</h3>
            <div className="space-y-2">
              <label className="flex flex-col items-center justify-center gap-2 border border-dashed border-[#D1D5DB] bg-[#F9FAFB] hover:bg-[#F4F5F7] rounded-md p-5 cursor-pointer transition-colors">
                <Upload className="w-5 h-5 text-[#6B7280]" />
                <span className="font-medium text-[#17191D]">Upload scene photo (optional)</span>
                <span className="text-[11px] text-[#6B7280]">JPEG, PNG, or WebP · Compressed under 350 KB</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handlePhotoSelect(e)}
                  className="sr-only"
                />
              </label>
              {photoError && <div className="text-[#E52B32] text-[11px]">{photoError}</div>}
              {photoDataUrl && (
                <div className="relative rounded-md overflow-hidden border border-[#E5E7EB]">
                  <img src={photoDataUrl} alt="Uploaded scene preview" className="w-full h-40 object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotoDataUrl(null)}
                    aria-label="Remove photo"
                    className="absolute top-2 right-2 w-7 h-7 rounded-full bg-[#17191D]/80 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>

            {submitError && (
              <div className="p-3 rounded-md bg-[#FEF2F2] border border-[#E52B32]/40 text-[#E52B32]">
                {submitError}
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full h-11 inline-flex items-center justify-center gap-2 bg-[#E52B32] hover:bg-[#D02229] disabled:opacity-50 text-white text-sm font-bold rounded-md cursor-pointer"
            >
              <AlertOctagon className="w-4 h-4" />
              {submitting ? 'Submitting SOS...' : 'Submit Emergency SOS'}
            </button>

            <p className="text-[11px] text-[#6B7280] leading-relaxed">
              Reporter phone numbers are withheld from public tracking lookups. Duplicate reports within 350m and 30 minutes are automatically linked so coordinators can verify quickly.
            </p>
          </section>
        </form>
      ) : (
        <section className="bg-white border border-[#E5E7EB] rounded-lg p-5 space-y-5 shadow-xs max-w-3xl text-xs">
          <div className="flex flex-wrap gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-[#6B7280] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value)}
                placeholder="Enter tracking code (RRX-...) or Incident ID (INC-...)"
                className="w-full h-9 pl-9 pr-3 bg-[#F4F5F7] border border-[#D1D5DB] rounded font-mono text-[#17191D]"
              />
            </div>
            <button
              onClick={() => void handleTrackLookup()}
              disabled={trackLoading}
              className="h-9 px-4 bg-[#17191D] hover:bg-[#25282D] text-white font-semibold rounded cursor-pointer disabled:opacity-50"
            >
              {trackLoading ? 'Checking...' : 'Check Status'}
            </button>
          </div>

          {trackError && (
            <div className="p-3 rounded bg-[#FEF2F2] border border-[#E52B32]/40 text-[#E52B32]">{trackError}</div>
          )}

          {tracked && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Incident ID</div>
                  <div className="font-mono font-bold text-[#17191D] mt-0.5">{tracked.id}</div>
                </div>
                <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Status</div>
                  <div className={`font-bold mt-0.5 ${incidentStatusColorClass(tracked.status as any)}`}>{tracked.status}</div>
                </div>
                <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Priority</div>
                  <div className={`font-bold mt-0.5 ${priorityColorClass(tracked.priority as any)}`}>{tracked.priority}</div>
                </div>
                <div className="p-3 rounded bg-[#F9FAFB] border border-[#E5E7EB]">
                  <div className="text-[#6B7280]">Assigned Unit</div>
                  <div className="font-mono font-semibold text-[#17191D] mt-0.5">
                    {tracked.ambulanceCallsign ? `${tracked.ambulanceCallsign}${tracked.ambulanceEtaMin ? ` · ${tracked.ambulanceEtaMin}m` : ''}` : 'Awaiting dispatch'}
                  </div>
                </div>
              </div>

              {tracked.hospitalShortName && (
                <div className="text-[#4B5563]">
                  Matched Hospital: <strong className="text-[#17191D]">{tracked.hospitalShortName}</strong> ({tracked.hospitalResponseStatus || 'Pending'})
                </div>
              )}

              {tracked.cancellationRequested ? (
                <div className="p-3 rounded bg-[#FFF8EB] border border-[#F0A52B]/60 text-[#9A5B00]">
                  <strong>Cancellation request pending operator review:</strong> {tracked.cancellationReason}
                </div>
              ) : !['Resolved', 'False Alarm'].includes(tracked.status) && (
                <div className="p-3.5 rounded bg-[#F9FAFB] border border-[#E5E7EB] space-y-2">
                  <div className="font-semibold text-[#17191D]">Request Emergency Cancellation</div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder="Reason (e.g., accidental report, situation resolved safely)"
                      className="flex-1 min-w-[200px] h-8 px-2.5 bg-white border border-[#D1D5DB] rounded text-[#17191D]"
                    />
                    <button
                      onClick={() => void handleRequestCancel()}
                      className="h-8 px-3 bg-white border border-[#E52B32]/50 text-[#E52B32] hover:bg-[#FEF2F2] font-semibold rounded cursor-pointer"
                    >
                      Request Cancel
                    </button>
                  </div>
                  {cancelMsg && <div className="text-[11px] text-[#187A50] font-medium">{cancelMsg}</div>}
                </div>
              )}

              <div className="divide-y divide-[#E5E7EB] border-t border-[#E5E7EB]">
                {tracked.timeline.map((t, i) => (
                  <div key={i} className="py-2 flex items-start justify-between gap-4">
                    <div>
                      <span className="font-semibold text-[#17191D]">{t.stage}</span>
                      <span className="text-[#4B5563]"> — {t.detail}</span>
                    </div>
                    <span className="font-mono text-[11px] text-[#6B7280] tabular-nums shrink-0">
                      {formatTimeShort(t.timestamp)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );

  if (embedded) return content;

  return (
    <div className="min-h-screen bg-[#F4F5F7] text-[#17191D]">
      <header className="h-14 bg-white border-b border-[#E5E7EB] px-5 lg:px-8 flex items-center justify-between">
        <Link to="/landing" className="flex items-center gap-2.5 text-sm font-bold text-[#17191D]">
          <span className="inline-flex w-7 h-7 rounded bg-[#E52B32] text-white items-center justify-center font-mono text-xs font-bold">
            RX
          </span>
          RapidResQ X
        </Link>
        <div className="flex items-center gap-4 text-xs font-medium">
          <Link to="/landing" className="inline-flex items-center gap-1 text-[#4B5563] hover:text-[#17191D]">
            <ArrowLeft className="w-3.5 h-3.5" /> Overview
          </Link>
          <Link to="/login" className="text-[#E52B32] hover:text-[#D02229] font-semibold">
            Login
          </Link>
        </div>
      </header>
      <main className="max-w-[1160px] mx-auto px-5 lg:px-8 py-8">{content}</main>
    </div>
  );
}
