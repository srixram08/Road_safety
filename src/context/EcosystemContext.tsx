import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  ADMIN_EMAIL,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  testFirestoreConnection,
} from '../lib/firebase.ts';
import {
  assessIncidentPriority,
  computeHazardAwareLocalRoutes,
  evaluateSensorReading,
  optimizeDispatchCombinations,
  rankHospitals,
  runDigitalTwinComparison,
} from '../lib/engines.ts';
import { createSeedSnapshot } from '../lib/seedData.ts';
import type {
  Ambulance,
  AmbulanceStatus,
  AppUser,
  AuditLogEntry,
  DeviceCalibration,
  DigitalTwinScenarioResult,
  EcosystemSnapshot,
  FirstResponder,
  HazardZone,
  Hospital,
  HospitalAcceptanceStatus,
  HospitalMatchCandidate,
  Incident,
  IncidentPriority,
  IncidentStatus,
  MqttStatus,
  NotificationItem,
  OfflineQueueEvent,
  RoadClosure,
  RouteOption,
  SensorDevice,
  SensorTelemetry,
  ServerUserRoleRecord,
  SystemSettings,
  UserRole,
} from '../types/ecosystem.ts';

const OFFLINE_QUEUE_KEY = 'rrx_offline_event_queue_v2';
const DEMO_USER_KEY = 'rrx_demo_user_v1';

export const DEMO_ACCOUNTS: AppUser[] = [
  {
    uid: 'demo-admin',
    displayName: 'Ananya Sundaram (Demo)',
    email: 'admin.demo@rapidresqx.local',
    role: 'Super Administrator',
    department: 'Local Sandbox Operations',
    isDemo: true,
    authMode: 'demo',
  },
  {
    uid: 'demo-coordinator',
    displayName: 'Vikram Menon (Demo)',
    email: 'dispatch.demo@rapidresqx.local',
    role: 'Emergency Coordinator',
    department: 'Local Sandbox Command Desk',
    isDemo: true,
    authMode: 'demo',
  },
  {
    uid: 'demo-ambulance',
    displayName: 'S. Karthikeyan (Demo)',
    email: 'als01.demo@rapidresqx.local',
    role: 'Ambulance Operator',
    department: 'RRX-ALS-01 Mobile Unit',
    isDemo: true,
    authMode: 'demo',
    assignedUnitId: 'amb-101',
  },
  {
    uid: 'demo-hospital',
    displayName: 'Dr. Kavitha Rao (Demo)',
    email: 'er.demo@rapidresqx.local',
    role: 'Hospital Administrator',
    department: 'PSG Emergency (Demo)',
    isDemo: true,
    authMode: 'demo',
    assignedUnitId: 'hosp-psg',
  },
  {
    uid: 'demo-responder',
    displayName: 'Arjun Subramanian (Demo)',
    email: 'cfr01.demo@rapidresqx.local',
    role: 'First Responder',
    department: 'Peelamedu Volunteer Grid',
    isDemo: true,
    authMode: 'demo',
    assignedUnitId: 'resp-01',
  },
  {
    uid: 'demo-vehicle',
    displayName: 'Rohan Iyer (Demo)',
    email: 'driver.demo@rapidresqx.local',
    role: 'Vehicle User',
    department: 'ESP32-CB-01 Owner',
    isDemo: true,
    authMode: 'demo',
    assignedUnitId: 'ESP32-CB-01',
  },
];

interface EcosystemContextValue {
  user: AppUser | null;
  authReady: boolean;
  loginWithGoogle: () => Promise<void>;
  loginDemoRole: (role: UserRole) => void;
  logout: () => Promise<void>;
  switchDemoRole: (role: UserRole) => void;

  snapshot: EcosystemSnapshot;
  simulationResults: DigitalTwinScenarioResult[];
  telemetryByDevice: Record<string, SensorTelemetry[]>;
  mqttStatus: MqttStatus;
  serverUsers: ServerUserRoleRecord[];
  wsStatus: 'connected' | 'reconnecting' | 'offline' | 'sandbox';
  loading: boolean;
  toast: { id: string; text: string; tone: 'info' | 'success' | 'warning' | 'critical' } | null;
  clearToast: () => void;
  showToast: (text: string, tone?: 'info' | 'success' | 'warning' | 'critical') => void;

  offlineQueue: OfflineQueueEvent[];
  enqueueOfflineEvent: (event: Omit<OfflineQueueEvent, 'id' | 'createdAt' | 'retryCount' | 'stage'>) => void;
  syncOfflineQueue: () => Promise<number>;
  clearDeliveredQueue: () => void;

  refreshState: () => Promise<void>;
  refreshMqttStatus: () => Promise<void>;
  refreshServerUsers: () => Promise<void>;
  updateServerUserRole: (uid: string, role: UserRole) => Promise<void>;
  createIncident: (payload: Record<string, unknown>) => Promise<Incident | null>;
  verifyIncident: (incidentId: string, action: 'confirm' | 'cancel', priority?: IncidentPriority) => Promise<void>;
  updateIncidentStatus: (
    incidentId: string,
    status: IncidentStatus,
    note?: string,
    priority?: IncidentPriority,
    priorityReason?: string,
  ) => Promise<void>;
  sendTelemetry: (payload: Record<string, unknown>) => Promise<{ triggerCandidate: boolean; reason: string; telemetry: SensorTelemetry; ackId?: string; duplicateDropped?: boolean } | null>;
  sendDeviceHeartbeat: (deviceId: string, payload?: { batteryPct?: number; gsmSignalPct?: number; gpsFix?: boolean }) => Promise<{ ok: boolean; ackId: string; status: string } | null>;
  calibrateDevice: (deviceId: string, offsets: Partial<DeviceCalibration>) => Promise<boolean>;
  reportAmbulanceBreakdown: (incidentId: string, reason?: string) => Promise<boolean>;
  acceptDispatch: (incidentId: string) => Promise<boolean>;
  registerDevice: (payload: Record<string, unknown>) => Promise<void>;
  updateAmbulanceStatus: (ambulanceId: string, status: AmbulanceStatus) => Promise<void>;
  confirmDispatch: (incidentId: string, ambulanceId: string, hospitalId: string, isOverride?: boolean) => Promise<boolean>;
  submitHospitalResponse: (hospitalId: string, incidentId: string, status: HospitalAcceptanceStatus, note: string) => Promise<HospitalMatchCandidate[]>;
  notifyHospitalArrival: (hospitalId: string, incidentId: string, etaMinutes?: number) => Promise<void>;
  updateHospitalResources: (hospitalId: string, payload: Record<string, unknown>) => Promise<void>;
  registerResponder: (payload: Record<string, unknown>) => Promise<void>;
  toggleResponderAvailability: (responderId: string, available: boolean) => Promise<void>;
  respondAsFirstResponder: (responderId: string, status: FirstResponder['responseStatus'], incidentId?: string) => Promise<void>;
  broadcastHazard: (incidentId: string, radiusMeters: number, ledMessage: string) => Promise<void>;
  addRoadClosure: (payload: { label: string; lat: number; lng: number; radiusMeters?: number; reason?: string }) => Promise<void>;
  removeRoadClosure: (closureId: string) => Promise<void>;
  selectIncidentRoute: (incidentId: string, route: RouteOption, leg: 'scene' | 'hospital') => Promise<void>;
  retryNotifications: () => Promise<void>;
  runSimulation: (payload: Record<string, unknown>) => Promise<DigitalTwinScenarioResult | null>;
  updateSettings: (partial: Partial<SystemSettings>) => Promise<void>;
  markAllNotificationsRead: () => void;
  resetDemoData: () => Promise<void>;
  optimizeRoute: (
    from: [number, number],
    to: [number, number],
    corridorName: string,
    avoidHazards?: boolean,
  ) => Promise<{ fastest: RouteOption; alternative: RouteOption; alternatives?: RouteOption[]; trafficProvider?: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE' }>;
  selectedIncidentId: string | null;
  setSelectedIncidentId: (id: string | null) => void;
}

const DEFAULT_MQTT_STATUS: MqttStatus = {
  configured: false,
  connected: false,
  brokerLabel: 'Not configured (set MQTT_BROKER_URL)',
  subscribedTopics: [
    'rapidresqx/devices/+/telemetry',
    'rapidresqx/devices/+/events',
    'rapidresqx/devices/+/status',
  ],
  lastMessageAt: null,
  messagesReceived: 0,
  duplicatesDropped: 0,
  error: null,
};

const EcosystemContext = createContext<EcosystemContextValue | null>(null);

function loadQueue(): OfflineQueueEvent[] {
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as OfflineQueueEvent[]) : [];
  } catch {
    return [];
  }
}

function loadDemoUser(): AppUser | null {
  try {
    const raw = localStorage.getItem(DEMO_USER_KEY);
    return raw ? (JSON.parse(raw) as AppUser) : null;
  } catch {
    return null;
  }
}

export function EcosystemProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AppUser | null>(loadDemoUser);
  const [authReady, setAuthReady] = useState(false);
  const [snapshot, setSnapshot] = useState<EcosystemSnapshot>(createSeedSnapshot);
  const [simulationResults, setSimulationResults] = useState<DigitalTwinScenarioResult[]>([]);
  const [telemetryByDevice, setTelemetryByDevice] = useState<Record<string, SensorTelemetry[]>>({});
  const [mqttStatus, setMqttStatus] = useState<MqttStatus>(DEFAULT_MQTT_STATUS);
  const [serverUsers, setServerUsers] = useState<ServerUserRoleRecord[]>([]);
  const [wsStatus, setWsStatus] = useState<'connected' | 'reconnecting' | 'offline' | 'sandbox'>('sandbox');
  const [loading, setLoading] = useState(true);
  const [offlineQueue, setOfflineQueue] = useState<OfflineQueueEvent[]>(loadQueue);
  const [selectedIncidentId, setSelectedIncidentId] = useState<string | null>(null);
  const [toast, setToast] = useState<EcosystemContextValue['toast']>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const isAuthenticatedServer = Boolean(auth.currentUser && user?.authMode === 'firebase');

  const showToast = useCallback(
    (text: string, tone: 'info' | 'success' | 'warning' | 'critical' = 'info') => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      setToast({ id: Date.now().toString(36), text, tone });
      toastTimerRef.current = setTimeout(() => setToast(null), 4200);
    },
    [],
  );

  const clearToast = useCallback(() => setToast(null), []);

  const authFetch = useCallback(async (url: string, init: RequestInit = {}) => {
    const fbUser = auth.currentUser;
    if (!fbUser) {
      throw new Error('Not authenticated with Firebase.');
    }
    const token = await fbUser.getIdToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    if (init.body && !headers.has('Content-Type')) {
      headers.set('Content-Type', 'application/json');
    }
    return fetch(url, { ...init, headers });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(offlineQueue));
    } catch {
      // ignore storage quota errors
    }
  }, [offlineQueue]);

  useEffect(() => {
    void testFirestoreConnection();
  }, []);

  const refreshMqttStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/mqtt/status');
      if (res.ok) setMqttStatus((await res.json()) as MqttStatus);
    } catch {
      // keep previous status
    }
  }, []);

  useEffect(() => {
    void refreshMqttStatus();
  }, [refreshMqttStatus]);

  // Firebase Auth listener — verifies role from server /api/auth/me (never trusts client claims!)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser) {
        const isAdmin = (fbUser.email || '').toLowerCase() === ADMIN_EMAIL.toLowerCase();
        let role: UserRole = isAdmin ? 'Super Administrator' : 'Vehicle User';
        let department = isAdmin ? 'Ecosystem Operations' : 'Vehicle Telemetry Owner';

        try {
          const token = await fbUser.getIdToken();
          const meRes = await fetch('/api/auth/me', {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (meRes.ok) {
            const me = (await meRes.json()) as { role?: UserRole };
            if (me.role) role = me.role;
          }
        } catch {
          // keep least-privilege default
        }

        try {
          const snap = await getDoc(doc(db, 'users', fbUser.uid));
          if (snap.exists()) {
            const data = snap.data() as { department?: string };
            if (data.department) department = data.department;
          } else {
            await setDoc(doc(db, 'users', fbUser.uid), {
              uid: fbUser.uid,
              displayName: (fbUser.displayName || fbUser.email || 'Operator').slice(0, 120),
              email: fbUser.email || '',
              role,
              department,
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // non-fatal
        }

        setUser({
          uid: fbUser.uid,
          displayName: fbUser.displayName || fbUser.email || 'Operator',
          email: fbUser.email || '',
          role,
          department,
          isDemo: false,
          authMode: 'firebase',
        });
        localStorage.removeItem(DEMO_USER_KEY);
      } else {
        setUser((prev) => (prev?.authMode === 'demo' ? prev : loadDemoUser()));
      }
      setAuthReady(true);
      setLoading(false);
    });
    return unsub;
  }, []);

  const refreshState = useCallback(async () => {
    if (!auth.currentUser || user?.authMode !== 'firebase') {
      setLoading(false);
      return;
    }
    try {
      const res = await authFetch('/api/state');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as EcosystemSnapshot & {
        simulationResults?: DigitalTwinScenarioResult[];
        mqttStatus?: MqttStatus;
      };
      setSnapshot(data);
      if (Array.isArray(data.simulationResults)) setSimulationResults(data.simulationResults);
      if (data.mqttStatus) setMqttStatus(data.mqttStatus);
    } catch {
      // keep current state when offline
    } finally {
      setLoading(false);
    }
  }, [authFetch, user?.authMode]);

  useEffect(() => {
    if (isAuthenticatedServer) {
      void refreshState();
    }
  }, [isAuthenticatedServer, refreshState]);

  // Keep sandbox officer dashboards updated with live, PII-redacted Citizen SOS reports & steps.
  useEffect(() => {
    if (!user?.isDemo || user.role === 'Vehicle User' || !snapshot.settings.connectivityOnline) return;
    let cancelled = false;
    const syncLiveCitizenSos = async () => {
      try {
        const res = await fetch('/api/citizen/sos-feed');
        if (!res.ok) return;
        const data = (await res.json()) as { incidents?: Incident[] };
        if (cancelled || !Array.isArray(data.incidents) || data.incidents.length === 0) return;
        const liveItems = data.incidents;
        setSnapshot((prev) => {
          const byId = new Map(prev.incidents.map((i) => [i.id, i]));
          let changed = false;
          for (const liveInc of liveItems) {
            const existing = byId.get(liveInc.id);
            if (!existing) {
              byId.set(liveInc.id, liveInc);
              changed = true;
            } else if (!existing.isSimulated && new Date(liveInc.updatedAt).getTime() > new Date(existing.updatedAt).getTime()) {
              byId.set(liveInc.id, liveInc);
              changed = true;
            }
          }
          if (!changed) return prev;
          const merged = Array.from(byId.values()).sort(
            (a, b) => new Date(b.detectedAt).getTime() - new Date(a.detectedAt).getTime(),
          );
          return { ...prev, incidents: merged };
        });
      } catch {
        // ignore offline/unavailable backend while staying in local sandbox
      }
    };
    void syncLiveCitizenSos();
    const timer = setInterval(() => void syncLiveCitizenSos(), 8000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [snapshot.settings.connectivityOnline, user?.isDemo, user?.role]);

  const refreshServerUsers = useCallback(async () => {
    if (!isAuthenticatedServer || user?.role !== 'Super Administrator') return;
    try {
      const res = await authFetch('/api/admin/users');
      if (res.ok) setServerUsers((await res.json()) as ServerUserRoleRecord[]);
    } catch {
      // ignore
    }
  }, [authFetch, isAuthenticatedServer, user?.role]);

  useEffect(() => {
    if (isAuthenticatedServer && user?.role === 'Super Administrator') {
      void refreshServerUsers();
    }
  }, [isAuthenticatedServer, refreshServerUsers, user?.role]);

  // Authenticated WebSocket live delta sync (Demo Mode stays strictly sandboxed)
  useEffect(() => {
    if (!isAuthenticatedServer) {
      setWsStatus(snapshot.settings.connectivityOnline ? 'sandbox' : 'offline');
      wsRef.current?.close();
      return;
    }
    if (!snapshot.settings.connectivityOnline) {
      setWsStatus('offline');
      wsRef.current?.close();
      return;
    }

    let cancelled = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = async () => {
      if (cancelled || !auth.currentUser) return;
      let token = '';
      try {
        token = await auth.currentUser.getIdToken();
      } catch {
        setWsStatus('offline');
        return;
      }

      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const socket = new WebSocket(`${protocol}://${window.location.host}/ws?token=${encodeURIComponent(token)}`);
      wsRef.current = socket;

      socket.onopen = () => {
        if (!cancelled) setWsStatus('connected');
      };

      socket.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as { type: string; payload: any };
          if (msg.type === 'state:init') {
            setSnapshot(msg.payload as EcosystemSnapshot);
          } else if (msg.type === 'incident:upsert') {
            const inc = msg.payload as Incident;
            setSnapshot((prev) => ({
              ...prev,
              incidents: prev.incidents.some((i) => i.id === inc.id)
                ? prev.incidents.map((i) => (i.id === inc.id ? inc : i))
                : [inc, ...prev.incidents],
            }));
          } else if (msg.type === 'ambulance:update') {
            const amb = msg.payload as Ambulance;
            setSnapshot((prev) => ({
              ...prev,
              ambulances: prev.ambulances.some((a) => a.id === amb.id)
                ? prev.ambulances.map((a) => (a.id === amb.id ? amb : a))
                : [...prev.ambulances, amb],
            }));
          } else if (msg.type === 'hospital:update') {
            const hosp = msg.payload as Hospital;
            setSnapshot((prev) => ({
              ...prev,
              hospitals: prev.hospitals.map((h) => (h.id === hosp.id ? hosp : h)),
            }));
          } else if (msg.type === 'device:update') {
            const dev = msg.payload as SensorDevice;
            setSnapshot((prev) => ({
              ...prev,
              devices: prev.devices.some((d) => d.id === dev.id)
                ? prev.devices.map((d) => (d.id === dev.id ? dev : d))
                : [dev, ...prev.devices],
            }));
          } else if (msg.type === 'device:telemetry') {
            const tel = msg.payload as SensorTelemetry;
            setTelemetryByDevice((prev) => ({
              ...prev,
              [tel.deviceId]: [...(prev[tel.deviceId] ?? []), tel].slice(-30),
            }));
          } else if (msg.type === 'responder:update') {
            const resp = msg.payload as FirstResponder;
            setSnapshot((prev) => ({
              ...prev,
              responders: prev.responders.some((r) => r.id === resp.id)
                ? prev.responders.map((r) => (r.id === resp.id ? resp : r))
                : [resp, ...prev.responders],
            }));
          } else if (msg.type === 'hazard:upsert') {
            const haz = msg.payload as HazardZone;
            setSnapshot((prev) => ({
              ...prev,
              hazards: [haz, ...prev.hazards.filter((h) => h.incidentId !== haz.incidentId)],
            }));
          } else if (msg.type === 'closure:upsert') {
            const cls = msg.payload as RoadClosure;
            setSnapshot((prev) => ({
              ...prev,
              roadClosures: [cls, ...(prev.roadClosures ?? []).filter((c) => c.id !== cls.id)],
            }));
          } else if (msg.type === 'closure:delete') {
            const id = (msg.payload as { id: string }).id;
            setSnapshot((prev) => ({
              ...prev,
              roadClosures: (prev.roadClosures ?? []).filter((c) => c.id !== id),
            }));
          } else if (msg.type === 'notifications:read-all') {
            setSnapshot((prev) => ({
              ...prev,
              notifications: prev.notifications.map((n) => ({ ...n, read: true })),
            }));
          } else if (msg.type === 'notification:push') {
            const n = msg.payload as NotificationItem;
            setSnapshot((prev) => ({
              ...prev,
              notifications: prev.notifications.some((x) => x.id === n.id)
                ? prev.notifications
                : [n, ...prev.notifications].slice(0, 80),
            }));
          } else if (msg.type === 'audit:append') {
            const aud = msg.payload as AuditLogEntry;
            setSnapshot((prev) => ({
              ...prev,
              auditLogs: prev.auditLogs.some((x) => x.id === aud.id)
                ? prev.auditLogs
                : [aud, ...prev.auditLogs].slice(0, 150),
            }));
          } else if (msg.type === 'settings:update') {
            setSnapshot((prev) => ({ ...prev, settings: msg.payload as SystemSettings }));
          } else if (msg.type === 'simulation:result') {
            const res = msg.payload as DigitalTwinScenarioResult;
            setSimulationResults((prev) => (prev.some((x) => x.id === res.id) ? prev : [res, ...prev].slice(0, 20)));
          }
        } catch {
          // ignore malformed frame
        }
      };

      socket.onclose = () => {
        if (!cancelled) {
          setWsStatus('reconnecting');
          reconnectTimer = setTimeout(() => void connect(), 2500);
        }
      };
    };

    void connect();
    return () => {
      cancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [isAuthenticatedServer, snapshot.settings.connectivityOnline]);

  const mirrorIncidentToFirestore = useCallback(
    async (inc: Incident) => {
      if (!auth.currentUser || user?.authMode !== 'firebase') return;
      try {
        await setDoc(
          doc(db, 'incidents', inc.id),
          {
            id: inc.id,
            title: inc.title.slice(0, 160),
            locationName: inc.locationName.slice(0, 180),
            lat: inc.lat,
            lng: inc.lng,
            priority: inc.priority,
            status: inc.status,
            verificationStatus: inc.verificationStatus,
            ownerId: auth.currentUser.uid,
            assignedAmbulanceId: inc.assignedAmbulanceId || '',
            assignedHospitalId: inc.assignedHospitalId || '',
            source: inc.source.slice(0, 64),
            isSimulated: inc.isSimulated,
            notes: inc.notes.slice(0, 1000),
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        );
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, `incidents/${inc.id}`);
        } catch {
          // keep command center operational
        }
      }
    },
    [user],
  );

  const appendLocalAudit = useCallback(
    (action: string, targetId: string, summary: string) => {
      const entry: AuditLogEntry = {
        id: `aud-${Date.now().toString(36)}`,
        timestamp: new Date().toISOString(),
        actorName: user?.displayName || 'Sandbox Operator',
        actorRole: user?.role || 'Emergency Coordinator',
        actorId: user?.uid || 'demo',
        action,
        targetId,
        summary,
      };
      setSnapshot((prev) => ({ ...prev, auditLogs: [entry, ...prev.auditLogs].slice(0, 150) }));
    },
    [user],
  );

  const loginWithGoogle = useCallback(async () => {
    try {
      await signInWithPopup(auth, googleProvider);
      showToast('Signed in with Google — live verified API & Firestore enabled.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google sign-in was cancelled.', 'warning');
    }
  }, [showToast]);

  const loginDemoRole = useCallback(
    (role: UserRole) => {
      const account = DEMO_ACCOUNTS.find((a) => a.role === role) ?? DEMO_ACCOUNTS[1];
      setUser(account);
      localStorage.setItem(DEMO_USER_KEY, JSON.stringify(account));
      showToast(`Entered Local Sandbox as ${account.role} (cannot bypass server auth).`, 'info');
    },
    [showToast],
  );

  const switchDemoRole = useCallback(
    (role: UserRole) => {
      if (user?.authMode === 'firebase') {
        showToast('Server-verified role is locked to your account. Use Admin User Management to change roles.', 'warning');
        return;
      }
      const account = DEMO_ACCOUNTS.find((a) => a.role === role) ?? DEMO_ACCOUNTS[1];
      setUser(account);
      localStorage.setItem(DEMO_USER_KEY, JSON.stringify(account));
      showToast(`Sandbox role switched to ${role}.`, 'info');
    },
    [showToast, user],
  );

  const logout = useCallback(async () => {
    localStorage.removeItem(DEMO_USER_KEY);
    if (auth.currentUser) await signOut(auth);
    setUser(null);
  }, []);

  const updateServerUserRole = useCallback(
    async (uid: string, role: UserRole) => {
      if (!isAuthenticatedServer) {
        showToast('Sign in as Super Administrator to change server-side roles.', 'warning');
        return;
      }
      const res = await authFetch(`/api/admin/users/${uid}/role`, {
        method: 'PATCH',
        body: JSON.stringify({ role }),
      });
      if (!res.ok) {
        const d = await res.json().catch(() => ({ error: 'Forbidden' }));
        showToast(d.error || 'Role update denied.', 'critical');
        return;
      }
      const updated = (await res.json()) as ServerUserRoleRecord;
      setServerUsers((prev) => prev.map((u) => (u.uid === updated.uid ? updated : u)));
      showToast(`Updated ${updated.email} to ${updated.role}.`, 'success');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const enqueueOfflineEvent = useCallback(
    (event: Omit<OfflineQueueEvent, 'id' | 'createdAt' | 'retryCount' | 'stage'>) => {
      const item: OfflineQueueEvent = {
        ...event,
        id: `OFF-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 5).toUpperCase()}`,
        createdAt: new Date().toISOString(),
        stage: 'Pending Transmission',
        retryCount: 0,
        nextRetryAt: new Date(Date.now() + 2000).toISOString(),
      };
      setOfflineQueue((prev) => [item, ...prev]);
      showToast('Connectivity offline — event persisted locally in Pending Transmission queue.', 'warning');
    },
    [showToast],
  );

  const createIncident = useCallback(
    async (payload: Record<string, unknown>): Promise<Incident | null> => {
      if (!snapshot.settings.connectivityOnline) {
        enqueueOfflineEvent({
          deviceId: String(payload.deviceId || 'ESP32-CB-01'),
          eventType: String((payload.sensorEvidence as any)?.eventType || payload.source || 'Manual SOS'),
          locationName: String(payload.locationName || 'Coimbatore Corridor'),
          lat: Number(payload.lat || 11.0168),
          lng: Number(payload.lng || 76.9685),
          peakG: Number((payload.sensorEvidence as any)?.peakG || 0),
          peakGyroDps: Number((payload.sensorEvidence as any)?.peakGyroDps || 0),
          payloadSummary: String(payload.title || 'Buffered offline collision alert'),
        });
        return null;
      }

      if (isAuthenticatedServer) {
        const res = await authFetch('/api/incidents', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: 'Request failed' }));
          showToast(err.error || 'Failed to create incident.', 'critical');
          return null;
        }
        const inc = (await res.json()) as Incident;
        setSnapshot((prev) => ({
          ...prev,
          incidents: prev.incidents.some((i) => i.id === inc.id)
            ? prev.incidents.map((i) => (i.id === inc.id ? inc : i))
            : [inc, ...prev.incidents],
        }));
        void mirrorIncidentToFirestore(inc);
        showToast(`${inc.id} saved (${inc.status}).`, 'success');
        return inc;
      }

      // Local Sandbox Mode fallback
      const nowIso = new Date().toISOString();
      const id = `INC-${2410 + snapshot.incidents.length}`;
      const verified = Boolean(payload.verifiedByOperator);
      const citizenReport = payload.citizenReport as Incident['citizenReport'] | undefined;
      const assessment = assessIncidentPriority({
        peakG: (payload.sensorEvidence as any)?.peakG,
        peakGyroDps: (payload.sensorEvidence as any)?.peakGyroDps,
        speedKmh: (payload.sensorEvidence as any)?.speedKmh,
        vehicleCount: Number(payload.vehicleCount ?? 1),
        corridor: String(payload.corridor || 'Avinashi Road'),
        witnessNote: String(payload.witnessNote || ''),
        incidentType: citizenReport?.accidentType,
        hasPhoto: Boolean(citizenReport?.photoDataUrl),
        manualSos: payload.source === 'Manual SOS' || payload.source === 'Citizen SOS',
        verifiedByOperator: verified,
      });
      const inc: Incident = {
        id,
        title: String(payload.title || 'Simulated collision'),
        locationName: String(payload.locationName || 'Coimbatore Corridor'),
        corridor: String(payload.corridor || 'Avinashi Road'),
        lat: Number(payload.lat || 11.0168),
        lng: Number(payload.lng || 76.9685),
        detectedAt: nowIso,
        updatedAt: nowIso,
        priority: assessment.recommendedPriority,
        status: verified ? 'Confirmed' : 'Pending Verification',
        verificationStatus: verified ? 'Verified' : 'Pending',
        deliveryStage: 'Delivered',
        source: (payload.source as Incident['source']) || 'ESP32 Simulation',
        deviceId: payload.deviceId as string | undefined,
        isSimulated: true,
        ownerId: user?.uid || 'demo',
        vehicleCount: Number(payload.vehicleCount ?? 1),
        witnessNote: String(payload.witnessNote || ''),
        sensorEvidence: payload.sensorEvidence as Incident['sensorEvidence'],
        citizenReport,
        assessment,
        timeline: [{ id: `tl-${Date.now()}`, timestamp: nowIso, actor: user?.displayName || 'Sandbox', stage: verified ? 'Confirmed' : 'Pending Verification', detail: 'Created in local sandbox mode.' }],
        notes: '',
      };
      setSnapshot((prev) => ({ ...prev, incidents: [inc, ...prev.incidents] }));
      appendLocalAudit('SANDBOX_INCIDENT_CREATED', id, `${inc.title} (${inc.priority})`);
      showToast(`${id} created in local sandbox.`, 'success');
      return inc;
    },
    [appendLocalAudit, authFetch, enqueueOfflineEvent, isAuthenticatedServer, mirrorIncidentToFirestore, showToast, snapshot.incidents.length, snapshot.settings.connectivityOnline, user],
  );

  const syncOfflineQueue = useCallback(async (): Promise<number> => {
    const pending = offlineQueue.filter((q) => q.stage !== 'Delivered');
    if (!pending.length) {
      showToast('Offline queue is already synchronized.', 'info');
      return 0;
    }
    let synced = 0;
    for (const item of pending) {
      const nextRetry = item.retryCount + 1;
      const backoffMs = Math.min(60_000, 1500 * Math.pow(2, nextRetry));
      setOfflineQueue((prev) =>
        prev.map((q) =>
          q.id === item.id
            ? { ...q, stage: 'Transmitted', retryCount: nextRetry, lastAttemptAt: new Date().toISOString() }
            : q,
        ),
      );
      try {
        if (isAuthenticatedServer) {
          const res = await authFetch('/api/incidents', {
            method: 'POST',
            body: JSON.stringify({
              id: `INC-${item.id.replace('OFF-', '')}`,
              clientEventId: item.id,
              title: item.payloadSummary,
              locationName: item.locationName,
              corridor: item.locationName,
              lat: item.lat,
              lng: item.lng,
              source: 'ESP32 Simulation',
              deviceId: item.deviceId,
              verifiedByOperator: true,
              sensorEvidence: {
                peakG: item.peakG,
                peakGyroDps: item.peakGyroDps,
                filteredMagnitudeG: Number((item.peakG * 0.9).toFixed(2)),
                speedKmh: 52,
                anomalyScore: 0.88,
                eventType: item.eventType,
              },
            }),
          });
          if (!res.ok) throw new Error(`Server returned HTTP ${res.status}`);
          const inc = (await res.json()) as Incident;
          void mirrorIncidentToFirestore(inc);
        }
        setOfflineQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? { ...q, stage: 'Delivered', acknowledgedAt: new Date().toISOString(), lastError: undefined }
              : q,
          ),
        );
        synced += 1;
      } catch (err) {
        setOfflineQueue((prev) =>
          prev.map((q) =>
            q.id === item.id
              ? {
                  ...q,
                  stage: 'Failed',
                  lastError: err instanceof Error ? err.message : 'Sync failed',
                  nextRetryAt: new Date(Date.now() + backoffMs).toISOString(),
                }
              : q,
          ),
        );
      }
    }
    showToast(`Synchronized ${synced}/${pending.length} buffered event(s).`, synced === pending.length ? 'success' : 'warning');
    return synced;
  }, [authFetch, isAuthenticatedServer, mirrorIncidentToFirestore, offlineQueue, showToast]);

  const clearDeliveredQueue = useCallback(() => {
    setOfflineQueue((prev) => prev.filter((q) => q.stage !== 'Delivered'));
  }, []);

  const verifyIncident = useCallback(
    async (incidentId: string, action: 'confirm' | 'cancel', priority?: IncidentPriority) => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/incidents/${incidentId}/verify`, {
          method: 'POST',
          body: JSON.stringify({ action, priority }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Verification denied.', 'critical');
          return;
        }
        const inc = (await res.json()) as Incident;
        void mirrorIncidentToFirestore(inc);
        showToast(action === 'confirm' ? `${inc.id} confirmed.` : `${inc.id} marked false alarm.`, 'success');
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        incidents: prev.incidents.map((i) =>
          i.id === incidentId
            ? {
                ...i,
                verificationStatus: action === 'confirm' ? 'Verified' : 'Cancelled',
                status: action === 'confirm' ? 'Confirmed' : 'False Alarm',
                priority: priority ?? i.priority,
                updatedAt: new Date().toISOString(),
              }
            : i,
        ),
      }));
      showToast(`${incidentId} ${action === 'confirm' ? 'confirmed' : 'cancelled'} (sandbox).`, 'info');
    },
    [authFetch, isAuthenticatedServer, mirrorIncidentToFirestore, showToast],
  );

  const updateIncidentStatus = useCallback(
    async (
      incidentId: string,
      status: IncidentStatus,
      note?: string,
      priority?: IncidentPriority,
      priorityReason?: string,
    ) => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/incidents/${incidentId}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status, note, priority, priorityReason }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Status update denied.', 'critical');
          return;
        }
        const inc = (await res.json()) as Incident;
        void mirrorIncidentToFirestore(inc);
        showToast(
          priority ? `${inc.id} priority updated to ${priority}.` : `${inc.id} updated to ${status}.`,
          'success',
        );
        return;
      }
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => ({
        ...prev,
        incidents: prev.incidents.map((i) => {
          if (i.id !== incidentId) return i;
          const nextTimeline = [...i.timeline];
          if (priority && priority !== i.priority) {
            nextTimeline.push({
              id: `tl-${Date.now().toString(36)}-pov`,
              timestamp: nowIso,
              actor: user?.displayName || 'Coordinator (Demo)',
              stage: 'Priority Override',
              detail: `Priority changed ${i.priority} → ${priority}. Reason: ${priorityReason || note || 'Manual override'}`,
            });
          }
          return {
            ...i,
            status,
            priority: priority ?? i.priority,
            updatedAt: nowIso,
            assessment: priority
              ? {
                  ...i.assessment,
                  overriddenBy: user?.displayName || 'Coordinator (Demo)',
                  overrideReason: priorityReason || note || 'Manual override',
                }
              : i.assessment,
            timeline: nextTimeline,
          };
        }),
      }));
      showToast(
        priority ? `${incidentId} priority set to ${priority} (sandbox).` : `${incidentId} set to ${status} (sandbox).`,
        'info',
      );
    },
    [authFetch, isAuthenticatedServer, mirrorIncidentToFirestore, showToast, user?.displayName],
  );

  const sendTelemetry = useCallback(
    async (payload: Record<string, unknown>) => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/sensors/telemetry', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (!res.ok) return null;
        return (await res.json()) as { triggerCandidate: boolean; reason: string; telemetry: SensorTelemetry };
      }
      return evaluateSensorReading(
        {
          deviceId: String(payload.deviceId || 'ESP32-CB-01'),
          accelX: Number(payload.accelX || 0),
          accelY: Number(payload.accelY || 0),
          accelZ: Number(payload.accelZ ?? 1.0),
          gyroX: Number(payload.gyroX || 0),
          gyroY: Number(payload.gyroY || 0),
          gyroZ: Number(payload.gyroZ || 0),
          speedKmh: Number(payload.speedKmh || 0),
          lat: Number(payload.lat || 11.0168),
          lng: Number(payload.lng || 76.9685),
          manualSos: Boolean(payload.manualSos),
        },
        { impactThresholdG: snapshot.settings.impactThresholdG, gyroThresholdDps: snapshot.settings.gyroThresholdDps },
      );
    },
    [authFetch, isAuthenticatedServer, snapshot.settings.gyroThresholdDps, snapshot.settings.impactThresholdG],
  );

  const registerDevice = useCallback(
    async (payload: Record<string, unknown>) => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/sensors/devices', { method: 'POST', body: JSON.stringify(payload) });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Device registration failed' }));
          showToast(d.error || 'Denied.', 'critical');
          return;
        }
        showToast('Device registered on server.', 'success');
        return;
      }
      const dev: SensorDevice = {
        id: `ESP32-CB-${String(snapshot.devices.length + 1).padStart(2, '0')}`,
        vehicleLabel: String(payload.vehicleLabel || 'Vehicle Node'),
        plateNumber: String(payload.plateNumber || 'TN 37 XX 0000'),
        mode: payload.mode === 'Hardware' ? 'Hardware' : 'Simulation',
        status: payload.mode === 'Hardware' ? 'Offline' : 'Online',
        firmwareVersion: 'rrx-edge-1.4',
        impactThresholdG: snapshot.settings.impactThresholdG,
        gyroThresholdDps: snapshot.settings.gyroThresholdDps,
        lastSeenAt: new Date().toISOString(),
        lat: 11.0168,
        lng: 76.9685,
        batteryPct: 100,
        ownerId: user?.uid || 'demo',
      };
      setSnapshot((prev) => ({ ...prev, devices: [dev, ...prev.devices] }));
      showToast('Device added (sandbox).', 'success');
    },
    [authFetch, isAuthenticatedServer, showToast, snapshot.devices.length, snapshot.settings.gyroThresholdDps, snapshot.settings.impactThresholdG, user?.uid],
  );

  const updateAmbulanceStatus = useCallback(
    async (ambulanceId: string, status: AmbulanceStatus) => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/ambulances/${ambulanceId}/status`, { method: 'PATCH', body: JSON.stringify({ status }) });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Status update denied.', 'critical');
          return;
        }
        showToast(`Ambulance status updated to ${status}.`, 'info');
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        ambulances: prev.ambulances.map((a) => (a.id === ambulanceId ? { ...a, status } : a)),
      }));
      showToast(`Ambulance set to ${status} (sandbox).`, 'info');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const confirmDispatch = useCallback(
    async (incidentId: string, ambulanceId: string, hospitalId: string, isOverride = false) => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/dispatch/confirm', {
          method: 'POST',
          body: JSON.stringify({ incidentId, ambulanceId, hospitalId, isOverride }),
        });
        if (!res.ok) {
          const err = await res.json().catch(() => ({ error: 'Dispatch denied' }));
          showToast(err.error || 'Dispatch denied.', 'critical');
          return false;
        }
        const data = (await res.json()) as { incident: Incident; ambulance: Ambulance };
        void mirrorIncidentToFirestore(data.incident);
        showToast(`Dispatched ${data.ambulance.callsign} to ${incidentId}.`, 'success');
        return true;
      }
      const inc = snapshot.incidents.find((i) => i.id === incidentId);
      const amb = snapshot.ambulances.find((a) => a.id === ambulanceId);
      const hosp = snapshot.hospitals.find((h) => h.id === hospitalId);
      if (!inc || !amb || !hosp || amb.status !== 'Available') return false;
      const r1 = computeHazardAwareLocalRoutes([amb.lat, amb.lng], [inc.lat, inc.lng], snapshot.settings.trafficMultiplier, inc.corridor, snapshot.hazards, snapshot.roadClosures ?? []);
      const r2 = computeHazardAwareLocalRoutes([inc.lat, inc.lng], [hosp.lat, hosp.lng], snapshot.settings.trafficMultiplier, inc.corridor, snapshot.hazards, snapshot.roadClosures ?? []);
      setSnapshot((prev) => ({
        ...prev,
        ambulances: prev.ambulances.map((a) => (a.id === amb.id ? { ...a, status: 'En Route', currentIncidentId: inc.id, destinationHospitalId: hosp.id, activeRoute: r1.fastest.coordinates, routeProgress: 0.1 } : a)),
        incidents: prev.incidents.map((i) => (i.id === inc.id ? { ...i, status: 'En Route', assignedAmbulanceId: amb.id, assignedHospitalId: hosp.id, activeRoute: r1.fastest, altRoute: r1.alternative, hospitalRoute: r2.fastest, hospitalResponse: { incidentId: inc.id, hospitalId: hosp.id, status: 'Pending', note: 'Advance alert sent (sandbox).', respondedAt: new Date().toISOString(), respondedBy: 'Sandbox' } } : i)),
      }));
      showToast(`Dispatched ${amb.callsign} → ${hosp.shortName} (sandbox).`, 'success');
      return true;
    },
    [authFetch, isAuthenticatedServer, mirrorIncidentToFirestore, showToast, snapshot.ambulances, snapshot.hazards, snapshot.hospitals, snapshot.incidents, snapshot.roadClosures, snapshot.settings.trafficMultiplier],
  );

  const submitHospitalResponse = useCallback(
    async (hospitalId: string, incidentId: string, status: HospitalAcceptanceStatus, note: string): Promise<HospitalMatchCandidate[]> => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/hospitals/${hospitalId}/response`, {
          method: 'POST',
          body: JSON.stringify({ incidentId, status, note }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Hospital response denied.', 'critical');
          return [];
        }
        const data = (await res.json()) as { recommendedAlternatives?: HospitalMatchCandidate[] };
        showToast(
          status === 'Rejected' && data.recommendedAlternatives?.length
            ? `Hospital rejected — ${data.recommendedAlternatives.length} alternate hospitals ranked.`
            : `Hospital response saved: ${status}.`,
          status === 'Accepted' ? 'success' : status === 'Rejected' ? 'critical' : 'warning',
        );
        return data.recommendedAlternatives ?? [];
      }

      let alts: HospitalMatchCandidate[] = [];
      setSnapshot((prev) => {
        const incidents = prev.incidents.map((i) => {
          if (i.id !== incidentId) return i;
          const rejectedHospitalIds =
            status === 'Rejected'
              ? Array.from(new Set([...(i.rejectedHospitalIds ?? []), hospitalId]))
              : i.rejectedHospitalIds;
          if (status === 'Rejected') {
            alts = rankHospitals(i, prev.hospitals, prev.settings.trafficMultiplier, rejectedHospitalIds).filter(
              (h) => h.eligible !== false,
            );
          }
          return {
            ...i,
            rejectedHospitalIds,
            hospitalResponse: {
              incidentId,
              hospitalId,
              status,
              note,
              respondedAt: new Date().toISOString(),
              respondedBy: 'Sandbox',
            },
          };
        });
        return { ...prev, incidents };
      });
      showToast(
        status === 'Rejected' ? `Rejected — ${alts.length} alternatives computed (sandbox).` : `Hospital response: ${status} (sandbox).`,
        status === 'Rejected' ? 'warning' : 'info',
      );
      return alts;
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const notifyHospitalArrival = useCallback(
    async (hospitalId: string, incidentId: string, etaMinutes?: number) => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/hospitals/${hospitalId}/notify-arrival`, {
          method: 'POST',
          body: JSON.stringify({ incidentId, etaMinutes }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Could not send arrival notification.', 'critical');
          return;
        }
        showToast('Hospital arrival alert dispatched.', 'warning');
        return;
      }
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => ({
        ...prev,
        incidents: prev.incidents.map((i) =>
          i.id === incidentId
            ? {
                ...i,
                hospitalArrivalNotifiedAt: nowIso,
                timeline: [
                  ...i.timeline,
                  {
                    id: `tl-${Date.now().toString(36)}-han`,
                    timestamp: nowIso,
                    actor: user?.displayName || 'Sandbox Operator',
                    stage: 'Hospital Arrival Alert',
                    detail: `Arrival notification sent (${etaMinutes ? `ETA ${etaMinutes}m` : 'imminent'}).`,
                  },
                ],
              }
            : i,
        ),
      }));
      showToast('Hospital arrival alert logged (sandbox).', 'warning');
    },
    [authFetch, isAuthenticatedServer, showToast, user?.displayName],
  );

  const updateHospitalResources = useCallback(
    async (hospitalId: string, payload: Record<string, unknown>) => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/hospitals/${hospitalId}/resources`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Denied.', 'critical');
          return;
        }
        showToast('Hospital resources verified on server.', 'success');
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        hospitals: prev.hospitals.map((h) =>
          h.id === hospitalId
            ? {
                ...h,
                ...payload,
                resourcesVerified: true,
                dataOrigin: 'VERIFIED_STAFF',
                lastVerifiedAt: new Date().toISOString(),
              }
            : h,
        ),
      }));
      showToast('Hospital capacity updated (sandbox).', 'success');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const registerResponder = useCallback(
    async (payload: Record<string, unknown>) => {
      if (isAuthenticatedServer) {
        await authFetch('/api/responders', { method: 'POST', body: JSON.stringify(payload) });
        showToast('Responder added to server.', 'success');
        return;
      }
      const r: FirstResponder = {
        id: `resp-${Date.now().toString(36)}`,
        name: String(payload.name || 'Volunteer'),
        qualification: String(payload.qualification || 'First Aid'),
        certifications: ['First Aid', 'CPR/AED'],
        lat: Number(payload.lat || 11.0168),
        lng: Number(payload.lng || 76.9685),
        area: String(payload.area || 'Central'),
        available: true,
        responseStatus: 'Standby',
        completedAssists: 0,
        isSimulated: true,
      };
      setSnapshot((prev) => ({ ...prev, responders: [r, ...prev.responders] }));
      showToast('Responder added (sandbox).', 'success');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const toggleResponderAvailability = useCallback(
    async (responderId: string, available: boolean) => {
      if (isAuthenticatedServer) {
        await authFetch(`/api/responders/${responderId}/availability`, { method: 'POST', body: JSON.stringify({ available }) });
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        responders: prev.responders.map((r) => (r.id === responderId ? { ...r, available } : r)),
      }));
    },
    [authFetch, isAuthenticatedServer],
  );

  const respondAsFirstResponder = useCallback(
    async (responderId: string, status: FirstResponder['responseStatus'], incidentId?: string) => {
      if (isAuthenticatedServer) {
        await authFetch(`/api/responders/${responderId}/respond`, { method: 'POST', body: JSON.stringify({ status, incidentId }) });
        showToast(`Responder updated: ${status}.`, 'info');
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        responders: prev.responders.map((r) => (r.id === responderId ? { ...r, responseStatus: status, assignedIncidentId: incidentId } : r)),
      }));
      showToast(`Responder: ${status} (sandbox).`, 'info');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const broadcastHazard = useCallback(
    async (incidentId: string, radiusMeters: number, ledMessage: string) => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/hazards/broadcast', {
          method: 'POST',
          body: JSON.stringify({ incidentId, radiusMeters, ledMessage }),
        });
        if (!res.ok) {
          showToast('Not authorized to broadcast hazard warnings.', 'critical');
          return;
        }
        showToast('Simulated warning board updated on server.', 'warning');
        return;
      }
      const inc = snapshot.incidents.find((i) => i.id === incidentId);
      if (!inc) return;
      const haz: HazardZone = {
        id: `haz-${inc.id}`,
        incidentId: inc.id,
        locationName: inc.locationName,
        lat: inc.lat,
        lng: inc.lng,
        radiusMeters,
        severity: inc.priority,
        active: true,
        ledMessage,
        nearbyVehiclesCount: 24,
        createdAt: new Date().toISOString(),
        isSimulated: true,
      };
      setSnapshot((prev) => ({ ...prev, hazards: [haz, ...prev.hazards.filter((h) => h.incidentId !== inc.id)] }));
      showToast('Warning board updated (sandbox).', 'warning');
    },
    [authFetch, isAuthenticatedServer, showToast, snapshot.incidents],
  );

  const runSimulation = useCallback(
    async (payload: Record<string, unknown>): Promise<DigitalTwinScenarioResult | null> => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/simulation/start', { method: 'POST', body: JSON.stringify(payload) });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Simulation denied.', 'critical');
          return null;
        }
        const result = (await res.json()) as DigitalTwinScenarioResult;
        setSimulationResults((prev) => (prev.some((x) => x.id === result.id) ? prev : [result, ...prev].slice(0, 20)));
        showToast(`Simulation "${result.scenarioName}" saved.`, 'success');
        return result;
      }
      const result = runDigitalTwinComparison({
        scenarioName: String(payload.scenarioName || 'Corridor Test'),
        incidentCount: Number(payload.incidentCount || 2),
        severity: (payload.severity as IncidentPriority) || 'Critical',
        trafficLevel: (payload.trafficLevel as DigitalTwinScenarioResult['trafficLevel']) || 'Heavy',
        networkOutage: Boolean(payload.networkOutage),
        ambulanceBreakdown: Boolean(payload.ambulanceBreakdown),
        hospitalRejection: Boolean(payload.hospitalRejection),
        ambulances: snapshot.ambulances,
        hospitals: snapshot.hospitals,
      });
      setSimulationResults((prev) => [result, ...prev].slice(0, 20));
      showToast(`Simulation completed (sandbox).`, 'success');
      return result;
    },
    [authFetch, isAuthenticatedServer, showToast, snapshot.ambulances, snapshot.hospitals],
  );

  const updateSettings = useCallback(
    async (partial: Partial<SystemSettings>) => {
      setSnapshot((prev) => ({ ...prev, settings: { ...prev.settings, ...partial } }));
      if (isAuthenticatedServer) {
        await authFetch('/api/settings', { method: 'PATCH', body: JSON.stringify(partial) }).catch(() => {});
      }
      showToast('Settings updated.', 'info');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const markAllNotificationsRead = useCallback(() => {
    setSnapshot((prev) => ({
      ...prev,
      notifications: prev.notifications.map((n) => ({ ...n, read: true })),
    }));
  }, []);

  const resetDemoData = useCallback(async () => {
    if (isAuthenticatedServer) {
      const res = await authFetch('/api/reset-demo', { method: 'POST' });
      if (!res.ok) {
        showToast('Only Super Administrators can reset the server store.', 'critical');
        return;
      }
    } else {
      setSnapshot(createSeedSnapshot());
    }
    setOfflineQueue([]);
    setSimulationResults([]);
    showToast('Workspace reset to baseline seed state.', 'info');
  }, [authFetch, isAuthenticatedServer, showToast]);

  const optimizeRoute = useCallback(
    async (
      from: [number, number],
      to: [number, number],
      corridorName: string,
      avoidHazards = true,
    ): Promise<{ fastest: RouteOption; alternative: RouteOption; alternatives?: RouteOption[]; trafficProvider?: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE' }> => {
      if (isAuthenticatedServer && snapshot.settings.connectivityOnline) {
        try {
          const res = await authFetch('/api/routes/optimize', {
            method: 'POST',
            body: JSON.stringify({ from, to, corridorName, avoidHazards }),
          });
          if (res.ok) {
            const data = (await res.json()) as Partial<{
              fastest: RouteOption;
              alternative: RouteOption;
              alternatives: RouteOption[];
              trafficProvider: 'SIMULATED' | 'LIVE_PROVIDER' | 'UNAVAILABLE';
            }>;
            if (
              data?.fastest &&
              typeof data.fastest.distanceKm === 'number' &&
              data?.alternative &&
              typeof data.alternative.distanceKm === 'number'
            ) {
              return {
                fastest: data.fastest,
                alternative: data.alternative,
                alternatives: data.alternatives ?? [data.fastest, data.alternative],
                trafficProvider: data.trafficProvider ?? 'SIMULATED',
              };
            }
          }
        } catch {
          // Fall back gracefully to local corridor geometry when unreachable
        }
      }
      const local = computeHazardAwareLocalRoutes(
        from,
        to,
        snapshot.settings.trafficMultiplier,
        corridorName,
        avoidHazards ? snapshot.hazards : [],
        avoidHazards ? (snapshot.roadClosures ?? []) : [],
      );
      return { ...local, trafficProvider: 'SIMULATED' };
    },
    [authFetch, isAuthenticatedServer, snapshot.hazards, snapshot.roadClosures, snapshot.settings.connectivityOnline, snapshot.settings.trafficMultiplier],
  );

  const calibrateDevice = useCallback(
    async (deviceId: string, offsets: Partial<DeviceCalibration>): Promise<boolean> => {
      if (isAuthenticatedServer) {
        const res = await authFetch(`/api/sensors/devices/${deviceId}/calibrate`, {
          method: 'POST',
          body: JSON.stringify(offsets),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Calibration denied.', 'critical');
          return false;
        }
        showToast(`IMU calibration offsets saved for ${deviceId}.`, 'success');
        return true;
      }
      const calibration: DeviceCalibration = {
        accelOffsetX: offsets.accelOffsetX ?? 0,
        accelOffsetY: offsets.accelOffsetY ?? 0,
        accelOffsetZ: offsets.accelOffsetZ ?? 0,
        gyroOffsetX: offsets.gyroOffsetX ?? 0,
        gyroOffsetY: offsets.gyroOffsetY ?? 0,
        gyroOffsetZ: offsets.gyroOffsetZ ?? 0,
        calibratedAt: new Date().toISOString(),
        calibratedBy: user?.displayName || 'Sandbox Operator',
      };
      setSnapshot((prev) => ({
        ...prev,
        devices: prev.devices.map((d) => (d.id === deviceId ? { ...d, calibration } : d)),
      }));
      showToast(`IMU calibration saved for ${deviceId} (sandbox).`, 'success');
      return true;
    },
    [authFetch, isAuthenticatedServer, showToast, user?.displayName],
  );

  const acceptDispatch = useCallback(
    async (incidentId: string): Promise<boolean> => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/dispatch/accept', {
          method: 'POST',
          body: JSON.stringify({ incidentId }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Cannot accept assignment.', 'critical');
          return false;
        }
        showToast(`Mission assignment accepted for ${incidentId}.`, 'success');
        return true;
      }
      const nowIso = new Date().toISOString();
      setSnapshot((prev) => ({
        ...prev,
        incidents: prev.incidents.map((i) =>
          i.id === incidentId
            ? {
                ...i,
                missionAcceptedAt: nowIso,
                missionAcceptedBy: user?.displayName || 'Sandbox Crew',
                timeline: [
                  ...i.timeline,
                  {
                    id: `tl-${Date.now().toString(36)}-acc`,
                    timestamp: nowIso,
                    actor: user?.displayName || 'Sandbox Crew',
                    stage: 'Ambulance Accepted',
                    detail: 'Crew confirmed mission acceptance.',
                  },
                ],
              }
            : i,
        ),
      }));
      showToast(`Mission accepted for ${incidentId} (sandbox).`, 'success');
      return true;
    },
    [authFetch, isAuthenticatedServer, showToast, user?.displayName],
  );

  const addRoadClosure = useCallback(
    async (payload: { label: string; lat: number; lng: number; radiusMeters?: number; reason?: string }) => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/routes/closures', { method: 'POST', body: JSON.stringify(payload) });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Could not add road closure.', 'critical');
          return;
        }
        showToast(`Road closure added: ${payload.label}.`, 'warning');
        return;
      }
      const cls: RoadClosure = {
        id: `cls-${Date.now().toString(36)}`,
        label: payload.label,
        lat: payload.lat,
        lng: payload.lng,
        radiusMeters: payload.radiusMeters ?? 350,
        reason: payload.reason ?? 'Temporary obstruction',
        active: true,
        createdAt: new Date().toISOString(),
        createdBy: user?.displayName || 'Sandbox Operator',
      };
      setSnapshot((prev) => ({ ...prev, roadClosures: [cls, ...(prev.roadClosures ?? [])] }));
      showToast(`Road closure added: ${cls.label} (sandbox).`, 'warning');
    },
    [authFetch, isAuthenticatedServer, showToast, user?.displayName],
  );

  const removeRoadClosure = useCallback(
    async (closureId: string) => {
      if (isAuthenticatedServer) {
        await authFetch(`/api/routes/closures/${closureId}`, { method: 'DELETE' });
        showToast('Road closure cleared.', 'info');
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        roadClosures: (prev.roadClosures ?? []).filter((c) => c.id !== closureId),
      }));
      showToast('Road closure cleared (sandbox).', 'info');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const selectIncidentRoute = useCallback(
    async (incidentId: string, route: RouteOption, leg: 'scene' | 'hospital') => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/routes/select', {
          method: 'POST',
          body: JSON.stringify({ incidentId, route, leg }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Forbidden' }));
          showToast(d.error || 'Route selection denied.', 'critical');
          return;
        }
        showToast(`Applied ${route.label} to ${incidentId}.`, 'success');
        return;
      }
      setSnapshot((prev) => ({
        ...prev,
        incidents: prev.incidents.map((i) =>
          i.id === incidentId
            ? leg === 'hospital'
              ? { ...i, hospitalRoute: route }
              : { ...i, activeRoute: route, selectedRouteId: route.id }
            : i,
        ),
      }));
      showToast(`Applied ${route.label} to ${incidentId} (sandbox).`, 'success');
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const retryNotifications = useCallback(async () => {
    if (isAuthenticatedServer) {
      const res = await authFetch('/api/notifications/retry', { method: 'POST' });
      if (res.ok) {
        const d = (await res.json()) as { retried: number; delivered: number; unavailable: number };
        showToast(`Retried ${d.retried}: ${d.delivered} delivered, ${d.unavailable} provider unavailable.`, 'info');
      }
      return;
    }
    showToast('Notification retry requires live backend providers.', 'info');
  }, [authFetch, isAuthenticatedServer, showToast]);

  const sendDeviceHeartbeat = useCallback(
    async (
      deviceId: string,
      payload: { batteryPct?: number; gsmSignalPct?: number; gpsFix?: boolean } = {},
    ) => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/sensors/heartbeat', {
          method: 'POST',
          body: JSON.stringify({ deviceId, ...payload }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as { ok: boolean; ackId: string; status: string };
        showToast(`Heartbeat acknowledged (${data.ackId}) for ${deviceId}.`, 'success');
        return data;
      }
      const nowIso = new Date().toISOString();
      const ackId = `hb-sbx-${Date.now().toString(36)}`;
      setSnapshot((prev) => ({
        ...prev,
        devices: prev.devices.map((d) =>
          d.id === deviceId
            ? {
                ...d,
                lastSeenAt: nowIso,
                status: d.status === 'Offline' ? 'Online' : d.status,
                batteryPct: payload.batteryPct ?? d.batteryPct,
                gsmSignalPct: payload.gsmSignalPct ?? d.gsmSignalPct,
                gpsFix: payload.gpsFix ?? d.gpsFix,
                heartbeatCount: (d.heartbeatCount ?? 0) + 1,
              }
            : d,
        ),
      }));
      showToast(`Simulated heartbeat recorded (${ackId}) for ${deviceId}.`, 'info');
      return { ok: true, ackId, status: 'Online' };
    },
    [authFetch, isAuthenticatedServer, showToast],
  );

  const reportAmbulanceBreakdown = useCallback(
    async (incidentId: string, reason = 'Mechanical failure reported en route.'): Promise<boolean> => {
      if (isAuthenticatedServer) {
        const res = await authFetch('/api/dispatch/breakdown', {
          method: 'POST',
          body: JSON.stringify({ incidentId, reason }),
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({ error: 'Breakdown action denied' }));
          showToast(d.error || 'Breakdown action denied.', 'critical');
          return false;
        }
        const data = (await res.json()) as { failedAmbulance: Ambulance; recommendedAlternatives: { ambulanceCallsign: string }[] };
        const alt = data.recommendedAlternatives?.[0]?.ambulanceCallsign;
        showToast(
          `${data.failedAmbulance.callsign} marked Unavailable.${alt ? ` Best alternate: ${alt}.` : ''}`,
          'warning',
        );
        return true;
      }
      const inc = snapshot.incidents.find((i) => i.id === incidentId);
      const failedAmb = snapshot.ambulances.find((a) => a.id === inc?.assignedAmbulanceId);
      if (!inc || !failedAmb) return false;
      const nowIso = new Date().toISOString();
      const updatedAmbulances = snapshot.ambulances.map((a) =>
        a.id === failedAmb.id
          ? { ...a, status: 'Unavailable' as const, currentIncidentId: undefined, activeRoute: undefined, speedKmh: 0, lastUpdatedAt: nowIso }
          : a,
      );
      const bestAlt = optimizeDispatchCombinations(inc, updatedAmbulances, snapshot.hospitals, snapshot.settings)[0];
      setSnapshot((prev) => ({
        ...prev,
        ambulances: updatedAmbulances,
        incidents: prev.incidents.map((i) =>
          i.id === incidentId
            ? {
                ...i,
                assignedAmbulanceId: undefined,
                status: 'Confirmed',
                updatedAt: nowIso,
                timeline: [
                  ...i.timeline,
                  {
                    id: `tl-${Date.now().toString(36)}-brk`,
                    timestamp: nowIso,
                    actor: user?.displayName || 'Coordinator (Demo)',
                    stage: 'Ambulance Breakdown',
                    detail: `${failedAmb.callsign} unavailable (${reason}). Re-queued for alternate dispatch.`,
                  },
                ],
              }
            : i,
        ),
      }));
      showToast(
        `${failedAmb.callsign} marked Unavailable (sandbox).${bestAlt ? ` Recommended: ${bestAlt.ambulanceCallsign}.` : ''}`,
        'warning',
      );
      return true;
    },
    [authFetch, isAuthenticatedServer, showToast, snapshot.ambulances, snapshot.hospitals, snapshot.incidents, snapshot.settings, user?.displayName],
  );

  return (
    <EcosystemContext.Provider
      value={{
        user,
        authReady,
        loginWithGoogle,
        loginDemoRole,
        logout,
        switchDemoRole,
        snapshot,
        simulationResults,
        telemetryByDevice,
        mqttStatus,
        serverUsers,
        wsStatus,
        loading,
        toast,
        clearToast,
        showToast,
        offlineQueue,
        enqueueOfflineEvent,
        syncOfflineQueue,
        clearDeliveredQueue,
        refreshState,
        refreshMqttStatus,
        refreshServerUsers,
        updateServerUserRole,
        createIncident,
        verifyIncident,
        updateIncidentStatus,
        sendTelemetry,
        sendDeviceHeartbeat,
        calibrateDevice,
        reportAmbulanceBreakdown,
        acceptDispatch,
        registerDevice,
        updateAmbulanceStatus,
        confirmDispatch,
        submitHospitalResponse,
        notifyHospitalArrival,
        updateHospitalResources,
        registerResponder,
        toggleResponderAvailability,
        respondAsFirstResponder,
        broadcastHazard,
        addRoadClosure,
        removeRoadClosure,
        selectIncidentRoute,
        retryNotifications,
        runSimulation,
        updateSettings,
        markAllNotificationsRead,
        resetDemoData,
        optimizeRoute,
        selectedIncidentId,
        setSelectedIncidentId,
      }}
    >
      {children}
    </EcosystemContext.Provider>
  );
}

export function useEcosystem(): EcosystemContextValue {
  const ctx = useContext(EcosystemContext);
  if (!ctx) throw new Error('useEcosystem must be used inside EcosystemProvider');
  return ctx;
}
