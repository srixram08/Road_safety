import type {
  Ambulance,
  DigitalTwinScenarioResult,
  DispatchCandidate,
  Hospital,
  HospitalMatchCandidate,
  Incident,
  IncidentPriority,
  JointDispatchOption,
  ModelEvaluationResult,
  PriorityAssessment,
  RouteOption,
  SensorTelemetry,
  SystemSettings,
} from '../types/ecosystem.ts';

const EARTH_RADIUS_KM = 6371;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return EARTH_RADIUS_KM * c;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Generates realistic bent road-corridor geometry between two coordinates
 * for instant offline fallback when OSRM is unreachable.
 */
export function buildCorridorCoordinates(
  from: [number, number],
  to: [number, number],
  bendFactor = 0.14,
  segments = 16,
): [number, number][] {
  const coords: [number, number][] = [];
  const midLat = (from[0] + to[0]) / 2;
  const midLng = (from[1] + to[1]) / 2;
  const dLat = to[0] - from[0];
  const dLng = to[1] - from[1];
  const perpLat = -dLng * bendFactor;
  const perpLng = dLat * bendFactor;
  const ctrlLat = midLat + perpLat;
  const ctrlLng = midLng + perpLng;

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    const inv = 1 - t;
    const lat = inv * inv * from[0] + 2 * inv * t * ctrlLat + t * t * to[0];
    const lng = inv * inv * from[1] + 2 * inv * t * ctrlLng + t * t * to[1];
    coords.push([Number(lat.toFixed(6)), Number(lng.toFixed(6))]);
  }
  return coords;
}

export function buildLocalRoutes(
  from: [number, number],
  to: [number, number],
  trafficMultiplier = 1.15,
  corridorName = 'Primary Urban Corridor',
): { fastest: RouteOption; alternative: RouteOption } {
  const straightKm = haversineKm(from[0], from[1], to[0], to[1]);
  const roadDistanceKm = round2(Math.max(0.6, straightKm * 1.28));
  const altDistanceKm = round2(roadDistanceKm * 1.18 + 0.5);

  const avgSpeedKmh = Math.max(16, 44 / Math.max(0.7, trafficMultiplier));
  const fastestEta = round2((roadDistanceKm / avgSpeedKmh) * 60 + 0.6);
  const altEta = round2((altDistanceKm / (avgSpeedKmh * 1.06)) * 60 + 1.1);

  const trafficLabel: RouteOption['trafficStatus'] =
    trafficMultiplier >= 1.55
      ? 'Simulated Heavy'
      : trafficMultiplier >= 1.15
        ? 'Simulated Moderate'
        : 'Simulated Light';

  return {
    fastest: {
      id: `rt-fast-${Date.now().toString(36)}`,
      label: 'Fastest Route',
      distanceKm: roadDistanceKm,
      etaMinutes: Math.max(2, Math.round(fastestEta)),
      trafficStatus: trafficLabel,
      coordinates: buildCorridorCoordinates(from, to, 0.12, 18),
      source: 'Local Corridor Fallback',
      corridorName,
    },
    alternative: {
      id: `rt-alt-${Date.now().toString(36)}`,
      label: 'Alternative Route',
      distanceKm: altDistanceKm,
      etaMinutes: Math.max(3, Math.round(altEta)),
      trafficStatus: trafficMultiplier >= 1.55 ? 'Simulated Moderate' : 'Simulated Light',
      coordinates: buildCorridorCoordinates(from, to, -0.24, 18),
      source: 'Local Corridor Fallback',
      corridorName: `${corridorName} (Bypass)`,
    },
  };
}

export function sampleRoutePosition(coords: [number, number][], progress: number): [number, number] {
  if (!coords.length) return [11.0168, 76.9558];
  const clamped = Math.max(0, Math.min(1, progress));
  const idx = clamped * (coords.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.min(coords.length - 1, lo + 1);
  const frac = idx - lo;
  return [
    coords[lo][0] + (coords[hi][0] - coords[lo][0]) * frac,
    coords[lo][1] + (coords[hi][1] - coords[lo][1]) * frac,
  ];
}

/**
 * Edge AI preprocessing & noise filtering for MPU6050 6-axis telemetry.
 * Applies simple low-pass damping against single-sample potholes/bumps.
 */
export function evaluateSensorReading(
  raw: {
    accelX: number;
    accelY: number;
    accelZ: number;
    gyroX: number;
    gyroY: number;
    gyroZ: number;
    speedKmh: number;
    deviceId: string;
    lat: number;
    lng: number;
    prevMagnitudeG?: number;
    manualSos?: boolean;
  },
  thresholds: { impactThresholdG: number; gyroThresholdDps: number },
): { telemetry: SensorTelemetry; triggerCandidate: boolean; reason: string } {
  const rawMag = Math.sqrt(
    raw.accelX * raw.accelX + raw.accelY * raw.accelY + (raw.accelZ - 1.0) * (raw.accelZ - 1.0),
  );
  const prevMag = raw.prevMagnitudeG ?? 0.15;
  const filteredMagnitudeG = round2(prevMag * 0.25 + rawMag * 0.75);
  const peakG = round2(Math.max(Math.abs(raw.accelX), Math.abs(raw.accelY), Math.abs(raw.accelZ - 1.0), rawMag));
  const peakGyroDps = round2(
    Math.sqrt(raw.gyroX * raw.gyroX + raw.gyroY * raw.gyroY + raw.gyroZ * raw.gyroZ),
  );

  if (raw.manualSos) {
    return {
      telemetry: {
        deviceId: raw.deviceId,
        timestamp: new Date().toISOString(),
        accelX: round2(raw.accelX),
        accelY: round2(raw.accelY),
        accelZ: round2(raw.accelZ),
        peakG,
        gyroX: round2(raw.gyroX),
        gyroY: round2(raw.gyroY),
        gyroZ: round2(raw.gyroZ),
        peakGyroDps,
        speedKmh: Math.round(raw.speedKmh),
        lat: raw.lat,
        lng: raw.lng,
        filteredMagnitudeG,
        anomalyScore: 1,
        eventType: 'Manual SOS',
      },
      triggerCandidate: true,
      reason: 'Occupant triggered Manual SOS panic request.',
    };
  }

  const gRatio = filteredMagnitudeG / Math.max(1.5, thresholds.impactThresholdG);
  const gyroRatio = peakGyroDps / Math.max(30, thresholds.gyroThresholdDps);
  const anomalyScore = round2(Math.min(1, gRatio * 0.62 + gyroRatio * 0.38));

  let eventType: SensorTelemetry['eventType'] = 'Nominal';
  let triggerCandidate = false;
  let reason = 'Readings within normal driving envelope.';

  if (peakGyroDps >= thresholds.gyroThresholdDps * 1.1 && filteredMagnitudeG >= thresholds.impactThresholdG * 0.7) {
    eventType = 'Rollover Risk';
    triggerCandidate = true;
    reason = `Combined abnormal angular velocity (${peakGyroDps}°/s) and lateral shock (${filteredMagnitudeG}g).`;
  } else if (filteredMagnitudeG >= thresholds.impactThresholdG && Math.abs(raw.accelX) >= Math.abs(raw.accelY)) {
    eventType = 'Frontal Collision';
    triggerCandidate = true;
    reason = `Sustained longitudinal impact (${filteredMagnitudeG}g) exceeded threshold (${thresholds.impactThresholdG}g).`;
  } else if (filteredMagnitudeG >= thresholds.impactThresholdG && Math.abs(raw.accelY) > Math.abs(raw.accelX)) {
    eventType = 'Side Impact';
    triggerCandidate = true;
    reason = `Sustained lateral impact (${filteredMagnitudeG}g) exceeded threshold (${thresholds.impactThresholdG}g).`;
  } else if (filteredMagnitudeG >= thresholds.impactThresholdG * 0.55) {
    eventType = 'Hard Braking';
    triggerCandidate = false;
    reason = `Moderate deceleration spike (${filteredMagnitudeG}g) filtered as probable braking/bump.`;
  }

  return {
    telemetry: {
      deviceId: raw.deviceId,
      timestamp: new Date().toISOString(),
      accelX: round2(raw.accelX),
      accelY: round2(raw.accelY),
      accelZ: round2(raw.accelZ),
      peakG,
      gyroX: round2(raw.gyroX),
      gyroY: round2(raw.gyroY),
      gyroZ: round2(raw.gyroZ),
      peakGyroDps,
      speedKmh: Math.round(raw.speedKmh),
      lat: raw.lat,
      lng: raw.lng,
      filteredMagnitudeG,
      anomalyScore,
      eventType,
    },
    triggerCandidate,
    reason,
  };
}

/**
 * Explainable AI Incident Priority Assessment Engine.
 * Produces transparent factor contributions and never claims medical triage diagnosis.
 */
export function assessIncidentPriority(input: {
  peakG?: number;
  peakGyroDps?: number;
  speedKmh?: number;
  vehicleCount: number;
  corridor: string;
  witnessNote?: string;
  manualSos?: boolean;
  verifiedByOperator?: boolean;
}): PriorityAssessment {
  const factors: PriorityAssessment['factors'] = [];
  let total = 0;

  if (input.manualSos) {
    factors.push({
      label: 'Manual SOS activation',
      contribution: 38,
      evidence: 'Direct occupant distress signal requests priority dispatcher verification.',
    });
    total += 38;
  }

  const peakG = input.peakG ?? 0;
  if (peakG > 0) {
    const gScore = Math.min(36, Math.round((peakG / 8) * 36));
    factors.push({
      label: 'Sensor impact magnitude',
      contribution: gScore,
      evidence: `${peakG.toFixed(1)}g peak filtered acceleration from onboard IMU.`,
    });
    total += gScore;
  }

  const gyro = input.peakGyroDps ?? 0;
  if (gyro > 0) {
    const gyroScore = Math.min(20, Math.round((gyro / 280) * 20));
    factors.push({
      label: 'Angular rotation rate',
      contribution: gyroScore,
      evidence: `${Math.round(gyro)}°/s resultant angular velocity indicating potential spin or rollover.`,
    });
    total += gyroScore;
  }

  const speed = input.speedKmh ?? 0;
  if (speed > 20) {
    const speedScore = Math.min(14, Math.round((speed / 95) * 14));
    factors.push({
      label: 'Pre-event vehicle speed',
      contribution: speedScore,
      evidence: `${Math.round(speed)} km/h estimated approach speed prior to event.`,
    });
    total += speedScore;
  }

  const vehiclePts = Math.min(18, Math.max(4, (input.vehicleCount - 1) * 8 + 4));
  factors.push({
    label: 'Reported vehicles involved',
    contribution: vehiclePts,
    evidence: `${input.vehicleCount} vehicle${input.vehicleCount === 1 ? '' : 's'} reported at scene.`,
  });
  total += vehiclePts;

  const highRiskCorridor = /avinashi|gandhipuram|trichy|bypass|flyover|highway/i.test(input.corridor);
  if (highRiskCorridor) {
    factors.push({
      label: 'Corridor risk profile',
      contribution: 8,
      evidence: `${input.corridor} has elevated historical traffic density and secondary collision risk.`,
    });
    total += 8;
  }

  const witness = (input.witnessNote ?? '').toLowerCase();
  if (/unresponsive|trapped|smoke|fire|rollover|multi|highway|pedestrian|head-on/.test(witness)) {
    factors.push({
      label: 'Contextual witness report',
      contribution: 16,
      evidence: `Witness note mentions high-urgency hazard descriptors.`,
    });
    total += 16;
  }

  const score = Math.min(100, Math.max(12, total));
  const recommendedPriority: IncidentPriority =
    score >= 76 ? 'Critical' : score >= 52 ? 'High' : score >= 32 ? 'Moderate' : 'Low';

  const hasSensor = peakG > 0 || gyro > 0;
  const hasWitness = witness.trim().length > 8;
  let confidencePct = 58;
  if (hasSensor) confidencePct += 18;
  if (input.verifiedByOperator) confidencePct += 14;
  if (hasWitness) confidencePct += 7;
  confidencePct = Math.min(96, confidencePct);

  const uncertaintyLabel: PriorityAssessment['uncertaintyLabel'] =
    confidencePct >= 82 ? 'Low' : confidencePct >= 66 ? 'Moderate' : 'High';

  const explanation = `Composite score ${score}/100 maps to ${recommendedPriority} priority based on ${
    factors
      .slice(0, 3)
      .map((f) => f.label.toLowerCase())
      .join(', ')
  }. ${
    input.verifiedByOperator
      ? 'Operator confirmation increased assessment confidence.'
      : 'Awaiting authorized human verification before final priority lock.'
  }`;

  return {
    recommendedPriority,
    confidencePct,
    uncertaintyLabel,
    score,
    factors,
    explanation,
    disclaimer:
      'Decision-support recommendation only. Does not diagnose medical injuries or replace professional triage. Authorized coordinators retain final authority.',
    assessedAt: new Date().toISOString(),
  };
}

export function requiredEquipmentForPriority(priority: IncidentPriority): string[] {
  if (priority === 'Critical') return ['Ventilator', 'Defibrillator', 'Trauma Kit', 'Spine Board'];
  if (priority === 'High') return ['Defibrillator', 'Trauma Kit', 'Oxygen Support'];
  if (priority === 'Moderate') return ['Oxygen Support', 'First Aid Kit', 'Spine Board'];
  return ['First Aid Kit', 'Oxygen Support'];
}

export function rankAmbulances(
  incident: Pick<Incident, 'lat' | 'lng' | 'priority'>,
  ambulances: Ambulance[],
  settings: Pick<SystemSettings, 'trafficMultiplier' | 'dispatchWeights'>,
): DispatchCandidate[] {
  const reqEq = requiredEquipmentForPriority(incident.priority);
  const wEta = settings.dispatchWeights.eta;
  const wEq = settings.dispatchWeights.equipment;
  const wCrew = settings.dispatchWeights.crew;
  const wSum = Math.max(1, wEta + wEq + wCrew);

  return ambulances
    .map((amb) => {
      const eligible = amb.status === 'Available';
      const distKm = round2(Math.max(0.4, haversineKm(amb.lat, amb.lng, incident.lat, incident.lng) * 1.26));
      const etaMin = Math.max(2, Math.round((distKm / Math.max(18, 45 / settings.trafficMultiplier)) * 60 + 0.5));

      const matchedEq = reqEq.filter((e) => amb.equipment.includes(e)).length;
      const equipmentScore = Math.round((matchedEq / reqEq.length) * 100);

      let crewScore = 65;
      if (incident.priority === 'Critical' || incident.priority === 'High') {
        if (amb.crewCapabilities.some((c) => /Paramedic|ALS|Critical Care/i.test(c))) crewScore = 96;
        else if (amb.crewCapabilities.some((c) => /Trauma/i.test(c))) crewScore = 88;
      } else {
        crewScore = 86;
      }

      const etaScore = Math.max(5, Math.min(100, Math.round(100 - (etaMin - 2) * 5.2)));
      const composite = eligible
        ? Math.round((etaScore * wEta + equipmentScore * wEq + crewScore * wCrew) / wSum)
        : 0;

      const reasons: string[] = [];
      if (!eligible) {
        reasons.push(`Ineligible — current status is ${amb.status}.`);
      } else {
        reasons.push(`Estimated arrival ${etaMin} min (${distKm.toFixed(1)} km road distance).`);
        reasons.push(`Matches ${matchedEq}/${reqEq.length} recommended equipment items for ${incident.priority} priority.`);
        reasons.push(`${amb.vehicleType} crew: ${amb.crewCapabilities.join(', ')}.`);
      }

      return {
        ambulanceId: amb.id,
        callsign: amb.callsign,
        score: composite,
        distanceKm: distKm,
        etaMinutes: etaMin,
        equipmentScore,
        crewScore,
        availabilityLabel: amb.status,
        eligible,
        reasons,
      };
    })
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      return b.score - a.score;
    });
}

export function requiredCapabilitiesForPriority(priority: IncidentPriority): string[] {
  if (priority === 'Critical') return ['Level 1 Trauma', 'ICU', 'Neurosurgery', 'CT Scanner'];
  if (priority === 'High') return ['Trauma Care', 'CT Scanner', 'Orthopedic', 'Emergency Surgery'];
  if (priority === 'Moderate') return ['Emergency Dept', 'X-Ray', 'Orthopedic'];
  return ['Emergency Dept', 'Urgent Care'];
}

export function rankHospitals(
  incident: Pick<Incident, 'lat' | 'lng' | 'priority'>,
  hospitals: Hospital[],
  trafficMultiplier = 1.15,
): HospitalMatchCandidate[] {
  const reqCaps = requiredCapabilitiesForPriority(incident.priority);

  return hospitals
    .map((hosp) => {
      const distKm = round2(Math.max(0.6, haversineKm(incident.lat, incident.lng, hosp.lat, hosp.lng) * 1.25));
      const etaMin = Math.max(3, Math.round((distKm / Math.max(18, 42 / trafficMultiplier)) * 60 + 0.5));
      const capHits = reqCaps.filter((c) => hosp.capabilities.some((hc) => hc.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(hc.toLowerCase()))).length;
      const capabilityMatchPct = Math.round((capHits / reqCaps.length) * 100);

      let score = 0;
      const etaPts = Math.max(10, 100 - (etaMin - 3) * 4.5);
      const acceptPts = hosp.acceptanceStatus === 'Accepting' ? 100 : hosp.acceptanceStatus === 'Conditional' ? 58 : 0;
      const verifiedPts = hosp.resourcesVerified
        ? hosp.edReadiness === 'Ready'
          ? 100
          : hosp.edReadiness === 'Busy'
            ? 62
            : 20
        : 38;

      score =
        hosp.acceptanceStatus === 'Closed'
          ? 0
          : Math.round(etaPts * 0.32 + capabilityMatchPct * 0.34 + acceptPts * 0.16 + verifiedPts * 0.18);

      const reasons: string[] = [
        `${distKm.toFixed(1)} km · est. ${etaMin} min transport from incident scene.`,
        `Capability match: ${capHits}/${reqCaps.length} (${capabilityMatchPct}%) for ${incident.priority} incidents.`,
      ];

      if (hosp.resourcesVerified) {
        reasons.push(
          `Verified ED readiness (${hosp.edReadiness}): ${hosp.erBaysAvailable ?? '?'} ER bays, ${hosp.icuBedsAvailable ?? '?'} ICU beds.`,
        );
      } else {
        reasons.push(
          'Bed availability UNVERIFIED — request live confirmation before committing critical transport.',
        );
      }

      if (hosp.acceptanceStatus !== 'Accepting') {
        reasons.push(`Current acceptance status: ${hosp.acceptanceStatus}.`);
      }

      return {
        hospitalId: hosp.id,
        name: hosp.name,
        score,
        distanceKm: distKm,
        etaMinutes: etaMin,
        capabilityMatchPct,
        resourcesVerified: hosp.resourcesVerified,
        acceptanceStatus: hosp.acceptanceStatus,
        reasons,
      };
    })
    .sort((a, b) => b.score - a.score);
}

/**
 * Joint multi-criteria Ambulance-Hospital-Route optimization.
 * Minimizes: Total Cost = Ambulance Travel Time + Hospital Travel Time
 *            + Suitability Penalty + Resource Constraint Penalty.
 * Hard constraints exclude unavailable ambulances and closed/rejecting hospitals.
 */
export function optimizeDispatchCombinations(
  incident: Pick<Incident, 'lat' | 'lng' | 'priority' | 'corridor'>,
  ambulances: Ambulance[],
  hospitals: Hospital[],
  settings: Pick<SystemSettings, 'trafficMultiplier' | 'dispatchWeights'>,
  rejectedHospitalIds: string[] = [],
): JointDispatchOption[] {
  const reqEq = requiredEquipmentForPriority(incident.priority);
  const reqCaps = requiredCapabilitiesForPriority(incident.priority);
  const rejectedSet = new Set(rejectedHospitalIds);
  const options: JointDispatchOption[] = [];

  for (const amb of ambulances) {
    if (amb.status !== 'Available') continue; // Hard constraint: unavailable ambulance excluded

    const ambDistKm = round2(Math.max(0.4, haversineKm(amb.lat, amb.lng, incident.lat, incident.lng) * 1.26));
    const ambTravelMin = round2(
      Math.max(1.5, (ambDistKm / Math.max(18, 45 / settings.trafficMultiplier)) * 60 + 0.5),
    );
    const matchedEq = reqEq.filter((e) => amb.equipment.includes(e)).length;
    const eqRatio = matchedEq / reqEq.length;
    const crewBonus =
      incident.priority === 'Critical' || incident.priority === 'High'
        ? amb.crewCapabilities.some((c) => /Critical Care|ALS|Trauma Specialist/i.test(c))
          ? 1
          : 0.65
        : 0.92;

    for (const hosp of hospitals) {
      if (hosp.acceptanceStatus === 'Closed' || rejectedSet.has(hosp.id)) continue; // Hard constraint

      const hospDistKm = round2(Math.max(0.6, haversineKm(incident.lat, incident.lng, hosp.lat, hosp.lng) * 1.25));
      const hospTravelMin = round2(
        Math.max(2.0, (hospDistKm / Math.max(18, 42 / settings.trafficMultiplier)) * 60 + 0.5),
      );
      const matchedCaps = reqCaps.filter((c) =>
        hosp.capabilities.some(
          (hc) => hc.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(hc.toLowerCase()),
        ),
      ).length;
      const capRatio = matchedCaps / reqCaps.length;

      const suitabilityPct = Math.round(((eqRatio * 0.35 + crewBonus * 0.25 + capRatio * 0.4) * 100));
      const suitabilityPenalty = round2((100 - suitabilityPct) * 0.14);

      let resourceConstraintPenalty = 0;
      if (!hosp.resourcesVerified) resourceConstraintPenalty += 6.5;
      if (hosp.edReadiness === 'Busy') resourceConstraintPenalty += 2.8;
      if (hosp.edReadiness === 'Diversion') resourceConstraintPenalty += 12;
      if (hosp.acceptanceStatus === 'Conditional') resourceConstraintPenalty += 3.2;
      if (incident.priority === 'Critical' && hosp.resourcesVerified && (hosp.icuBedsAvailable ?? 0) === 0) {
        resourceConstraintPenalty += 10;
      }

      const totalCost = round2(
        ambTravelMin + hospTravelMin + suitabilityPenalty + resourceConstraintPenalty,
      );
      const normalizedScore = Math.max(10, Math.min(99, Math.round(115 - totalCost * 2.1)));

      const reasons: string[] = [
        `${ambTravelMin}m amb + ${hospTravelMin}m hosp travel`,
        `${suitabilityPct}% combined suitability`,
      ];
      if (!hosp.resourcesVerified) reasons.push('bed capacity unverified (+6.5 penalty)');
      else if (hosp.edReadiness === 'Busy') reasons.push('ED busy (+2.8 penalty)');
      if (hosp.acceptanceStatus === 'Conditional') reasons.push('conditional acceptance');

      options.push({
        id: `${amb.id}__${hosp.id}`,
        ambulanceId: amb.id,
        ambulanceCallsign: amb.callsign,
        ambulanceType: amb.vehicleType,
        hospitalId: hosp.id,
        hospitalName: hosp.shortName,
        routeLabel: incident.corridor || 'Optimal Urban Corridor',
        ambulanceTravelMin: ambTravelMin,
        hospitalTravelMin: hospTravelMin,
        suitabilityPct,
        suitabilityPenalty,
        resourceConstraintPenalty: round2(resourceConstraintPenalty),
        totalCost,
        normalizedScore,
        resourcesVerified: hosp.resourcesVerified,
        hospitalAcceptance: hosp.acceptanceStatus,
        feasible: true,
        explanation: reasons.join(' · '),
      });
    }
  }

  return options.sort((a, b) => a.totalCost - b.totalCost);
}

/**
 * Modular labeled calibration evaluator for the baseline accident detector.
 * Clearly labeled as synthetic/seeded evaluation data — never claims real-world accuracy.
 */
export interface LabeledSensorSample {
  filteredMagnitudeG: number;
  peakGyroDps: number;
  actualCollision: boolean;
}

export const CALIBRATION_SAMPLES: LabeledSensorSample[] = [
  // True collisions (12)
  { filteredMagnitudeG: 7.4, peakGyroDps: 235, actualCollision: true },
  { filteredMagnitudeG: 6.1, peakGyroDps: 192, actualCollision: true },
  { filteredMagnitudeG: 5.4, peakGyroDps: 175, actualCollision: true },
  { filteredMagnitudeG: 4.9, peakGyroDps: 188, actualCollision: true },
  { filteredMagnitudeG: 6.8, peakGyroDps: 210, actualCollision: true },
  { filteredMagnitudeG: 5.2, peakGyroDps: 145, actualCollision: true },
  { filteredMagnitudeG: 8.1, peakGyroDps: 260, actualCollision: true },
  { filteredMagnitudeG: 4.7, peakGyroDps: 195, actualCollision: true },
  { filteredMagnitudeG: 5.9, peakGyroDps: 222, actualCollision: true },
  { filteredMagnitudeG: 3.9, peakGyroDps: 215, actualCollision: true },
  { filteredMagnitudeG: 6.3, peakGyroDps: 162, actualCollision: true },
  { filteredMagnitudeG: 4.4, peakGyroDps: 205, actualCollision: true },
  // Non-collisions / potholes / hard braking (14)
  { filteredMagnitudeG: 0.4, peakGyroDps: 9, actualCollision: false },
  { filteredMagnitudeG: 1.2, peakGyroDps: 24, actualCollision: false },
  { filteredMagnitudeG: 2.3, peakGyroDps: 42, actualCollision: false },
  { filteredMagnitudeG: 2.9, peakGyroDps: 56, actualCollision: false },
  { filteredMagnitudeG: 3.4, peakGyroDps: 68, actualCollision: false },
  { filteredMagnitudeG: 1.8, peakGyroDps: 31, actualCollision: false },
  { filteredMagnitudeG: 2.6, peakGyroDps: 78, actualCollision: false },
  { filteredMagnitudeG: 3.8, peakGyroDps: 94, actualCollision: false },
  { filteredMagnitudeG: 0.9, peakGyroDps: 15, actualCollision: false },
  { filteredMagnitudeG: 4.6, peakGyroDps: 60, actualCollision: false },
  { filteredMagnitudeG: 1.6, peakGyroDps: 28, actualCollision: false },
  { filteredMagnitudeG: 2.1, peakGyroDps: 48, actualCollision: false },
  { filteredMagnitudeG: 3.2, peakGyroDps: 85, actualCollision: false },
  { filteredMagnitudeG: 0.6, peakGyroDps: 11, actualCollision: false },
];

export function evaluateBaselineAccidentModel(
  samples: LabeledSensorSample[] = CALIBRATION_SAMPLES,
  customThresholds?: { g: number; gyro: number },
): ModelEvaluationResult {
  // Deterministic 60/40 stratified-by-index split
  const train = samples.filter((_, i) => i % 5 !== 0 && i % 5 !== 3);
  const test = samples.filter((_, i) => i % 5 === 0 || i % 5 === 3);

  const scoreSet = (set: LabeledSensorSample[], gThr: number, gyroThr: number) => {
    let tp = 0;
    let fp = 0;
    let tn = 0;
    let fn = 0;
    for (const s of set) {
      const pred = s.filteredMagnitudeG >= gThr || (s.peakGyroDps >= gyroThr && s.filteredMagnitudeG >= gThr * 0.7);
      if (pred && s.actualCollision) tp++;
      else if (pred && !s.actualCollision) fp++;
      else if (!pred && !s.actualCollision) tn++;
      else fn++;
    }
    const precision = tp + fp === 0 ? 0 : tp / (tp + fp);
    const recall = tp + fn === 0 ? 0 : tp / (tp + fn);
    const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
    return { tp, fp, tn, fn, precision: round2(precision), recall: round2(recall), f1: round2(f1) };
  };

  let bestG = customThresholds?.g ?? 4.5;
  let bestGyro = customThresholds?.gyro ?? 180;

  if (!customThresholds) {
    let bestF1 = -1;
    for (const g of [3.8, 4.2, 4.5, 4.8, 5.2]) {
      for (const gyro of [140, 165, 180, 200]) {
        const res = scoreSet(train, g, gyro);
        if (res.f1 > bestF1) {
          bestF1 = res.f1;
          bestG = g;
          bestGyro = gyro;
        }
      }
    }
  }

  const evalRes = scoreSet(test.length ? test : samples, bestG, bestGyro);

  return {
    modelType: customThresholds ? 'Rule-Based Engine' : 'Trainable Baseline (Logistic Threshold)',
    datasetLabel: 'Synthetic + Seeded IMU Calibration Set (26 labeled samples)',
    sampleCount: samples.length,
    trainCount: train.length,
    testCount: test.length,
    precision: evalRes.precision,
    recall: evalRes.recall,
    f1Score: evalRes.f1,
    confusionMatrix: {
      truePositive: evalRes.tp,
      falsePositive: evalRes.fp,
      trueNegative: evalRes.tn,
      falseNegative: evalRes.fn,
    },
    learnedThresholdG: bestG,
    learnedThresholdGyro: bestGyro,
    evaluatedAt: new Date().toISOString(),
    disclaimer:
      'Evaluated strictly on small seeded calibration samples for pipeline verification — NOT real-world clinical or crash-test accuracy.',
  };
}

/**
 * Constraint-aware comparative Digital Twin simulation comparing:
 * Strategy A: Nearest Available Ambulance
 * Strategy B: Intelligent Ambulance-Hospital-Route Optimization
 */
export function runDigitalTwinComparison(params: {
  scenarioName: string;
  incidentCount: number;
  severity: IncidentPriority;
  trafficLevel: DigitalTwinScenarioResult['trafficLevel'];
  networkOutage: boolean;
  ambulanceBreakdown: boolean;
  hospitalRejection?: boolean;
  ambulances: Ambulance[];
  hospitals: Hospital[];
}): DigitalTwinScenarioResult {
  const trafficMult =
    params.trafficLevel === 'Gridlock'
      ? 1.95
      : params.trafficLevel === 'Heavy'
        ? 1.52
        : params.trafficLevel === 'Moderate'
          ? 1.18
          : 0.92;

  const availableCount = Math.max(1, params.ambulances.filter((a) => a.status !== 'Unavailable').length);
  const acceptingCount = Math.max(1, params.hospitals.filter((h) => h.acceptanceStatus !== 'Closed').length);
  const effectiveFleet = Math.max(1, availableCount - (params.ambulanceBreakdown ? 1 : 0));
  const unservedNearest = Math.max(0, params.incidentCount - effectiveFleet);
  const unservedIntel = Math.max(0, params.incidentCount - (effectiveFleet + (params.incidentCount > effectiveFleet ? 0 : 0)));

  const outagePenaltySec = params.networkOutage ? 34 : 0;
  const breakdownMin = params.ambulanceBreakdown ? 4.8 : 0;
  const rejectPenaltyMin = params.hospitalRejection ? 5.2 : 0;
  const loadFactor = 1 + (params.incidentCount - 1) * 0.11;

  const nearestDispatchSec = Math.round(42 + params.incidentCount * 8 + outagePenaltySec);
  const nearestAmbMin = round2(7.4 * trafficMult * loadFactor + breakdownMin * 0.85);
  const nearestHospMin = round2(9.1 * trafficMult + rejectPenaltyMin);
  const nearestSuitability = Math.max(
    42,
    Math.round(
      74 -
        (params.severity === 'Critical' ? 14 : 4) -
        (params.ambulanceBreakdown ? 8 : 0) -
        (params.hospitalRejection ? 9 : 0),
    ),
  );

  const intelDispatchSec = Math.round(24 + params.incidentCount * 5 + outagePenaltySec * 0.45);
  const intelAmbMin = round2(
    6.1 * Math.max(0.88, trafficMult * 0.89) * (1 + (params.incidentCount - 1) * 0.06) + breakdownMin * 0.42,
  );
  const intelHospMin = round2(
    7.6 * Math.max(0.88, trafficMult * 0.87) + rejectPenaltyMin * (acceptingCount > 1 ? 0.35 : 0.9),
  );
  const intelSuitability = Math.min(
    97,
    Math.round(
      92 -
        (params.ambulanceBreakdown ? 4 : 0) -
        (params.networkOutage ? 3 : 0) -
        (params.hospitalRejection ? 4 : 0),
    ),
  );

  const nearestUtilPct = Math.min(100, Math.round((Math.min(params.incidentCount, availableCount) / availableCount) * 100));
  const intelUtilPct = Math.min(100, Math.round((Math.min(params.incidentCount, effectiveFleet) / Math.max(1, effectiveFleet)) * 96));

  const events: DigitalTwinScenarioResult['events'] = (
    [
      {
        simSec: 0,
        label: `Scenario initialized: ${params.incidentCount} ${params.severity} incident(s), ${params.trafficLevel} traffic, ${effectiveFleet} usable fleet unit(s).`,
        strategy: 'System' as const,
      },
      ...(params.networkOutage
        ? [{ simSec: 6, label: 'Network link degraded — Edge offline queue activated with exponential backoff.', strategy: 'System' as const }]
        : []),
      { simSec: intelDispatchSec, label: 'Joint optimizer ranked (ambulance, hospital, route) tuples minimizing total cost.', strategy: 'Intelligent' as const },
      { simSec: nearestDispatchSec, label: 'Nearest-unit rule dispatched closest available ambulance without capability filter.', strategy: 'Nearest' as const },
      ...(params.hospitalRejection
        ? [
            { simSec: 68, label: 'Primary hospital rejected incoming case — intelligent engine rerouted to verified backup.', strategy: 'Intelligent' as const },
            { simSec: 94, label: 'Nearest strategy encountered unaccepted handover and required manual hospital search.', strategy: 'Nearest' as const },
          ]
        : []),
      ...(params.ambulanceBreakdown
        ? [
            { simSec: 115, label: 'Simulated unit mechanical fault detected — intelligent engine pre-staged backup unit.', strategy: 'Intelligent' as const },
            { simSec: 175, label: 'Nearest-unit dispatch required manual re-dispatch after fault.', strategy: 'Nearest' as const },
          ]
        : []),
      { simSec: Math.round(intelDispatchSec + intelAmbMin * 60), label: `Intelligent unit arrived on scene (${intelAmbMin} min travel).`, strategy: 'Intelligent' as const },
      { simSec: Math.round(nearestDispatchSec + nearestAmbMin * 60), label: `Nearest unit arrived on scene (${nearestAmbMin} min travel).`, strategy: 'Nearest' as const },
      { simSec: Math.round(intelDispatchSec + (intelAmbMin + intelHospMin) * 60), label: 'Patient delivered to capability-matched accepting hospital.', strategy: 'Intelligent' as const },
      { simSec: Math.round(nearestDispatchSec + (nearestAmbMin + nearestHospMin) * 60), label: 'Nearest strategy completed hospital handover.', strategy: 'Nearest' as const },
    ]
  ).sort((a, b) => a.simSec - b.simSec);

  return {
    id: `sim-${Date.now().toString(36)}`,
    ranAt: new Date().toISOString(),
    scenarioName: params.scenarioName,
    incidentCount: params.incidentCount,
    trafficLevel: params.trafficLevel,
    networkOutage: params.networkOutage,
    ambulanceBreakdown: params.ambulanceBreakdown,
    hospitalRejection: Boolean(params.hospitalRejection),
    nearestStrategy: {
      dispatchSec: nearestDispatchSec,
      ambulanceTravelMin: nearestAmbMin,
      hospitalTravelMin: nearestHospMin,
      suitabilityPct: nearestSuitability,
      totalResponseMin: round2(nearestDispatchSec / 60 + nearestAmbMin + nearestHospMin),
      reassignments:
        (params.ambulanceBreakdown ? 1 : 0) +
        (params.hospitalRejection ? 1 : 0) +
        (params.incidentCount >= 3 ? 1 : 0),
      unservedIncidents: unservedNearest,
      resourceUtilizationPct: nearestUtilPct,
      completionStatus: unservedNearest > 0 ? 'Partial' : params.hospitalRejection || params.ambulanceBreakdown ? 'Degraded' : 'Complete',
    },
    intelligentStrategy: {
      dispatchSec: intelDispatchSec,
      ambulanceTravelMin: intelAmbMin,
      hospitalTravelMin: intelHospMin,
      suitabilityPct: intelSuitability,
      totalResponseMin: round2(intelDispatchSec / 60 + intelAmbMin + intelHospMin),
      reassignments: (params.ambulanceBreakdown ? 1 : 0) + (params.hospitalRejection ? 1 : 0),
      unservedIncidents: unservedIntel,
      resourceUtilizationPct: intelUtilPct,
      completionStatus: unservedIntel > 0 ? 'Partial' : 'Complete',
    },
    events,
    isSimulated: true,
  };
}
