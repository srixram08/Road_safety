export type UserRole =
  | 'Super Administrator'
  | 'Emergency Coordinator'
  | 'Ambulance Operator'
  | 'Hospital Administrator'
  | 'First Responder'
  | 'Vehicle User';

export type IncidentPriority = 'Critical' | 'High' | 'Moderate' | 'Low';

export type IncidentStatus =
  | 'Detected'
  | 'Pending Verification'
  | 'Confirmed'
  | 'Dispatched'
  | 'En Route'
  | 'At Incident'
  | 'Transporting Patient'
  | 'At Hospital'
  | 'Resolved'
  | 'False Alarm';

export type VerificationStatus = 'Unverified' | 'Pending' | 'Verified' | 'Cancelled';

export type EventDeliveryStage =
  | 'Detected'
  | 'Pending Verification'
  | 'Confirmed'
  | 'Pending Transmission'
  | 'Transmitted'
  | 'Delivered'
  | 'Failed';

export type AmbulanceStatus =
  | 'Available'
  | 'Dispatched'
  | 'En Route'
  | 'At Incident'
  | 'Transporting Patient'
  | 'At Hospital'
  | 'Unavailable';

export type HospitalAcceptanceStatus =
  | 'Pending'
  | 'Accepted'
  | 'Rejected'
  | 'Update Requested';

export interface AppUser {
  uid: string;
  displayName: string;
  email: string;
  role: UserRole;
  department: string;
  isDemo: boolean;
  authMode: 'firebase' | 'demo';
  assignedUnitId?: string;
}

export interface SensorTelemetry {
  deviceId: string;
  timestamp: string;
  accelX: number; // g
  accelY: number; // g
  accelZ: number; // g
  peakG: number;
  gyroX: number; // deg/s
  gyroY: number; // deg/s
  gyroZ: number; // deg/s
  peakGyroDps: number;
  speedKmh: number;
  lat: number;
  lng: number;
  filteredMagnitudeG: number;
  anomalyScore: number; // 0-1
  eventType: 'Nominal' | 'Hard Braking' | 'Side Impact' | 'Frontal Collision' | 'Rollover Risk' | 'Manual SOS';
}

export interface SensorDevice {
  id: string;
  vehicleLabel: string;
  plateNumber: string;
  mode: 'Simulation' | 'Hardware';
  status: 'Online' | 'Offline' | 'Alert';
  firmwareVersion: string;
  impactThresholdG: number;
  gyroThresholdDps: number;
  lastSeenAt: string;
  lat: number;
  lng: number;
  batteryPct: number;
  ownerId: string;
}

export interface PriorityAssessment {
  recommendedPriority: IncidentPriority;
  confidencePct: number;
  uncertaintyLabel: 'Low' | 'Moderate' | 'High';
  score: number; // 0-100 composite risk index
  factors: {
    label: string;
    contribution: number;
    evidence: string;
  }[];
  explanation: string;
  disclaimer: string;
  assessedAt: string;
  overriddenBy?: string;
}

export interface RouteOption {
  id: string;
  label: 'Fastest Route' | 'Alternative Route';
  distanceKm: number;
  etaMinutes: number;
  trafficStatus: 'Simulated Light' | 'Simulated Moderate' | 'Simulated Heavy' | 'OSRM Live Geometry';
  coordinates: [number, number][]; // [lat, lng]
  source: 'OSRM' | 'Local Corridor Fallback';
  corridorName: string;
}

export interface Ambulance {
  id: string;
  callsign: string;
  vehicleType: 'ALS Intensive Care' | 'BLS Standard' | 'Trauma Rapid Unit';
  status: AmbulanceStatus;
  lat: number;
  lng: number;
  equipment: string[];
  crewCapabilities: string[];
  crewLead: string;
  baseStation: string;
  currentIncidentId?: string;
  destinationHospitalId?: string;
  activeRoute?: [number, number][];
  routeProgress?: number; // 0-1
  speedKmh: number;
  lastUpdatedAt: string;
  isSimulated: boolean;
}

export interface DispatchCandidate {
  ambulanceId: string;
  callsign: string;
  score: number;
  distanceKm: number;
  etaMinutes: number;
  equipmentScore: number;
  crewScore: number;
  availabilityLabel: string;
  eligible: boolean;
  reasons: string[];
}

export interface Hospital {
  id: string;
  name: string;
  shortName: string;
  lat: number;
  lng: number;
  address: string;
  contactPhone: string;
  edReadiness: 'Ready' | 'Busy' | 'Diversion';
  capabilities: string[];
  icuBedsAvailable: number | null; // null when unverified
  erBaysAvailable: number | null; // null when unverified
  resourcesVerified: boolean;
  lastVerifiedAt: string;
  acceptanceStatus: 'Accepting' | 'Conditional' | 'Closed';
  isDemoRecord: boolean;
}

export interface HospitalMatchCandidate {
  hospitalId: string;
  name: string;
  score: number;
  distanceKm: number;
  etaMinutes: number;
  capabilityMatchPct: number;
  resourcesVerified: boolean;
  acceptanceStatus: 'Accepting' | 'Conditional' | 'Closed';
  reasons: string[];
}

export interface HospitalResponseRecord {
  incidentId: string;
  hospitalId: string;
  status: HospitalAcceptanceStatus;
  note: string;
  respondedAt: string;
  respondedBy: string;
}

export interface IncidentTimelineEntry {
  id: string;
  timestamp: string;
  actor: string;
  stage: string;
  detail: string;
}

export interface Incident {
  id: string;
  title: string;
  locationName: string;
  corridor: string;
  lat: number;
  lng: number;
  detectedAt: string;
  updatedAt: string;
  priority: IncidentPriority;
  status: IncidentStatus;
  verificationStatus: VerificationStatus;
  deliveryStage: EventDeliveryStage;
  source: 'ESP32 Simulation' | 'ESP32 Hardware' | 'Manual SOS' | 'Operator Entry';
  deviceId?: string;
  isSimulated: boolean;
  ownerId: string;
  vehicleCount: number;
  witnessNote: string;
  sensorEvidence?: {
    peakG: number;
    peakGyroDps: number;
    filteredMagnitudeG: number;
    speedKmh: number;
    anomalyScore: number;
    eventType: string;
  };
  assessment: PriorityAssessment;
  assignedAmbulanceId?: string;
  assignedHospitalId?: string;
  hospitalResponse?: HospitalResponseRecord;
  activeRoute?: RouteOption;
  altRoute?: RouteOption;
  hospitalRoute?: RouteOption;
  timeline: IncidentTimelineEntry[];
  notes: string;
}

export interface FirstResponder {
  id: string;
  name: string;
  qualification: string;
  certifications: string[];
  lat: number;
  lng: number;
  area: string;
  available: boolean;
  responseStatus: 'Standby' | 'Notified' | 'Accepted' | 'Declined' | 'On Scene';
  assignedIncidentId?: string;
  completedAssists: number;
  isSimulated: boolean;
}

export interface HazardZone {
  id: string;
  incidentId: string;
  locationName: string;
  lat: number;
  lng: number;
  radiusMeters: number;
  severity: IncidentPriority;
  active: boolean;
  ledMessage: string;
  nearbyVehiclesCount: number;
  createdAt: string;
  isSimulated: boolean;
}

export interface OfflineQueueEvent {
  id: string;
  createdAt: string;
  deviceId: string;
  eventType: string;
  locationName: string;
  lat: number;
  lng: number;
  peakG: number;
  peakGyroDps: number;
  stage: EventDeliveryStage;
  retryCount: number;
  lastAttemptAt?: string;
  nextRetryAt?: string;
  lastError?: string;
  acknowledgedAt?: string;
  payloadSummary: string;
}

export interface JointDispatchOption {
  id: string;
  ambulanceId: string;
  ambulanceCallsign: string;
  ambulanceType: string;
  hospitalId: string;
  hospitalName: string;
  routeLabel: string;
  ambulanceTravelMin: number;
  hospitalTravelMin: number;
  suitabilityPct: number;
  suitabilityPenalty: number;
  resourceConstraintPenalty: number;
  totalCost: number; // Lower is better
  normalizedScore: number; // 0-100 higher is better
  resourcesVerified: boolean;
  hospitalAcceptance: 'Accepting' | 'Conditional' | 'Closed';
  feasible: boolean;
  explanation: string;
}

export interface ModelEvaluationResult {
  modelType: 'Rule-Based Engine' | 'Trainable Baseline (Logistic Threshold)';
  datasetLabel: string;
  sampleCount: number;
  trainCount: number;
  testCount: number;
  precision: number;
  recall: number;
  f1Score: number;
  confusionMatrix: {
    truePositive: number;
    falsePositive: number;
    trueNegative: number;
    falseNegative: number;
  };
  learnedThresholdG: number;
  learnedThresholdGyro: number;
  evaluatedAt: string;
  disclaimer: string;
}

export interface MqttStatus {
  configured: boolean;
  connected: boolean;
  brokerLabel: string;
  subscribedTopics: string[];
  lastMessageAt: string | null;
  messagesReceived: number;
  duplicatesDropped: number;
  error: string | null;
}

export interface ServerUserRoleRecord {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  updatedAt: string;
  updatedBy: string;
}

export interface RoadRiskHotspot {
  id: string;
  corridorName: string;
  area: string;
  lat: number;
  lng: number;
  riskScore: number; // 0-100
  historicalCount: number;
  simulatedCount: number;
  avgResponseMin: number;
  primaryFactors: string[];
  peakWindow: string;
  dataSource: 'Historical + Simulated Blend';
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorName: string;
  actorRole: UserRole;
  actorId: string;
  action: string;
  targetId: string;
  summary: string;
}

export interface NotificationItem {
  id: string;
  timestamp: string;
  severity: 'critical' | 'warning' | 'info' | 'success';
  title: string;
  message: string;
  incidentId?: string;
  read: boolean;
}

export interface SystemSettings {
  verificationCountdownSec: number;
  impactThresholdG: number;
  gyroThresholdDps: number;
  osrmEnabled: boolean;
  trafficMultiplier: number; // 0.8 - 2.2
  connectivityOnline: boolean;
  dispatchWeights: {
    eta: number;
    equipment: number;
    crew: number;
  };
  mqttBrokerLabel: string;
}

export interface DigitalTwinScenarioResult {
  id: string;
  ranAt: string;
  scenarioName: string;
  incidentCount: number;
  trafficLevel: 'Light' | 'Moderate' | 'Heavy' | 'Gridlock';
  networkOutage: boolean;
  ambulanceBreakdown: boolean;
  hospitalRejection?: boolean;
  nearestStrategy: {
    dispatchSec: number;
    ambulanceTravelMin: number;
    hospitalTravelMin: number;
    suitabilityPct: number;
    totalResponseMin: number;
    reassignments: number;
    unservedIncidents?: number;
    resourceUtilizationPct?: number;
    completionStatus?: 'Complete' | 'Degraded' | 'Partial';
  };
  intelligentStrategy: {
    dispatchSec: number;
    ambulanceTravelMin: number;
    hospitalTravelMin: number;
    suitabilityPct: number;
    totalResponseMin: number;
    reassignments: number;
    unservedIncidents?: number;
    resourceUtilizationPct?: number;
    completionStatus?: 'Complete' | 'Degraded' | 'Partial';
  };
  events: {
    simSec: number;
    label: string;
    strategy: 'Nearest' | 'Intelligent' | 'System';
  }[];
  isSimulated: true;
}

export interface EcosystemSnapshot {
  incidents: Incident[];
  ambulances: Ambulance[];
  hospitals: Hospital[];
  devices: SensorDevice[];
  responders: FirstResponder[];
  hazards: HazardZone[];
  hotspots: RoadRiskHotspot[];
  auditLogs: AuditLogEntry[];
  notifications: NotificationItem[];
  settings: SystemSettings;
  lastServerSyncAt: string;
}
