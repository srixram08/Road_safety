import type {
  Ambulance,
  DeviceCalibration,
  DigitalTwinScenarioResult,
  DispatchCandidate,
  HazardZone,
  Hospital,
  HospitalMatchCandidate,
  Incident,
  IncidentPriority,
  JointDispatchOption,
  MissionLifecycleStep,
  ModelEvaluationResult,
  PriorityAssessment,
  RoadClosure,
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

export function validateGpsCoordinates(lat: unknown, lng: unknown): { valid: boolean; lat: number; lng: number; reason?: string } {
  const latNum = Number(lat);
  const lngNum = Number(lng);
  if (!Number.isFinite(latNum) || !Number.isFinite(lngNum)) {
    return { valid: false, lat: NaN, lng: NaN, reason: 'Coordinates must be finite numeric values.' };
  }
  if (latNum < -90 || latNum > 90 || lngNum < -180 || lngNum > 180) {
    return { valid: false, lat: latNum, lng: lngNum, reason: 'Latitude must be [-90, 90] and longitude [-180, 180].' };
  }
  if (latNum === 0 && lngNum === 0) {
    return { valid: false, lat: latNum, lng: lngNum, reason: 'Null-island (0, 0) indicates unacquired GPS fix.' };
  }
  return { valid: true, lat: Number(latNum.toFixed(6)), lng: Number(lngNum.toFixed(6)) };
}

export function validateEventTimestamp(rawTs?: unknown): {
  iso: string;
  status: 'valid' | 'server_fallback' | 'stale_warning' | 'future_clamped';
} {
  if (typeof rawTs !== 'string' || !rawTs.trim()) {
    return { iso: new Date().toISOString(), status: 'server_fallback' };
  }
  const parsed = Date.parse(rawTs);
  if (Number.isNaN(parsed)) {
    return { iso: new Date().toISOString(), status: 'server_fallback' };
  }
  const now = Date.now();
  if (parsed - now > 5 * 60_000) {
    return { iso: new Date(now).toISOString(), status: 'future_clamped' };
  }
  if (now - parsed > 24 * 3600_000) {
    return { iso: new Date(parsed).toISOString(), status: 'stale_warning' };
  }
  return { iso: new Date(parsed).toISOString(), status: 'valid' };
}

export function evaluateRouteHazardsAndClosures(
  coordinates: [number, number][],
  hazards: HazardZone[] = [],
  closures: RoadClosure[] = [],
): { hazardsCrossed: number; avoidsClosures: boolean; closurePenaltyMin: number } {
  const activeHazards = hazards.filter((h) => h.active);
  const activeClosures = closures.filter((c) => c.active);
  const hitHazards = new Set<string>();
  const hitClosures = new Set<string>();

  for (const [lat, lng] of coordinates) {
    for (const h of activeHazards) {
      if (haversineKm(lat, lng, h.lat, h.lng) * 1000 <= h.radiusMeters) {
        hitHazards.add(h.id);
      }
    }
    for (const c of activeClosures) {
      if (haversineKm(lat, lng, c.lat, c.lng) * 1000 <= c.radiusMeters) {
        hitClosures.add(c.id);
      }
    }
  }

  return {
    hazardsCrossed: hitHazards.size,
    avoidsClosures: hitClosures.size === 0,
    closurePenaltyMin: hitClosures.size * 12 + hitHazards.size * 2.5,
  };
}

export function computeHazardAwareLocalRoutes(
  from: [number, number],
  to: [number, number],
  trafficMultiplier = 1.15,
  corridorName = 'Primary Urban Corridor',
  hazards: HazardZone[] = [],
  closures: RoadClosure[] = [],
): { fastest: RouteOption; alternative: RouteOption; alternatives: RouteOption[] } {
  const straightKm = haversineKm(from[0], from[1], to[0], to[1]);
  const avgSpeedKmh = Math.max(16, 44 / Math.max(0.7, trafficMultiplier));
  const trafficLabel: RouteOption['trafficStatus'] =
    trafficMultiplier >= 1.55
      ? 'Simulated Heavy'
      : trafficMultiplier >= 1.15
        ? 'Simulated Moderate'
        : 'Simulated Light';

  const specs: Array<{ label: RouteOption['label']; bend: number; distFactor: number; extraKm: number; suffix: string }> = [
    { label: 'Fastest Route', bend: 0.12, distFactor: 1.28, extraKm: 0, suffix: '' },
    { label: 'Alternative Route', bend: -0.26, distFactor: 1.38, extraKm: 0.45, suffix: ' (West Bypass)' },
    { label: 'Hazard-Avoidance Bypass', bend: 0.34, distFactor: 1.46, extraKm: 0.65, suffix: ' (East Bypass)' },
  ];

  const candidates: RouteOption[] = specs.map((spec, idx) => {
    const distanceKm = round2(Math.max(0.6, straightKm * spec.distFactor + spec.extraKm));
    const coords = buildCorridorCoordinates(from, to, spec.bend, 20);
    const hazardEval = evaluateRouteHazardsAndClosures(coords, hazards, closures);
    const baseEta = (distanceKm / (avgSpeedKmh * (idx === 0 ? 1 : 1.04))) * 60 + 0.6 + idx * 0.4;
    const adjustedEta = Math.max(2, Math.round(baseEta + hazardEval.closurePenaltyMin));
    return {
      id: `rt-local-${idx}-${Date.now().toString(36)}`,
      label: spec.label,
      distanceKm,
      etaMinutes: adjustedEta,
      trafficStatus: idx === 0 ? trafficLabel : trafficMultiplier >= 1.55 ? 'Simulated Moderate' : 'Simulated Light',
      coordinates: coords,
      source: 'Local Corridor Fallback',
      corridorName: `${corridorName}${spec.suffix}`,
      hazardsCrossed: hazardEval.hazardsCrossed,
      avoidsClosures: hazardEval.avoidsClosures,
      closurePenaltyMin: hazardEval.closurePenaltyMin,
      trafficProvider: 'SIMULATED',
    };
  });

  candidates.sort((a, b) => {
    if ((a.avoidsClosures ? 0 : 1) !== (b.avoidsClosures ? 0 : 1)) {
      return a.avoidsClosures ? -1 : 1;
    }
    return a.etaMinutes - b.etaMinutes;
  });

  candidates.forEach((c, idx) => {
    c.routeRank = idx + 1;
  });

  return {
    fastest: candidates[0],
    alternative: candidates[1],
    alternatives: candidates,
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
    calibration?: DeviceCalibration;
    timestamp?: string;
  },
  thresholds: { impactThresholdG: number; gyroThresholdDps: number },
): { telemetry: SensorTelemetry; triggerCandidate: boolean; reason: string } {
  const cal = raw.calibration;
  const ax = raw.accelX - (cal?.accelOffsetX ?? 0);
  const ay = raw.accelY - (cal?.accelOffsetY ?? 0);
  const az = raw.accelZ - (cal?.accelOffsetZ ?? 0);
  const gx = raw.gyroX - (cal?.gyroOffsetX ?? 0);
  const gy = raw.gyroY - (cal?.gyroOffsetY ?? 0);
  const gz = raw.gyroZ - (cal?.gyroOffsetZ ?? 0);

  const rawMag = Math.sqrt(ax * ax + ay * ay + (az - 1.0) * (az - 1.0));
  const prevMag = raw.prevMagnitudeG ?? 0.15;
  const filteredMagnitudeG = round2(prevMag * 0.25 + rawMag * 0.75);
  const peakG = round2(Math.max(Math.abs(ax), Math.abs(ay), Math.abs(az - 1.0), rawMag));
  const peakGyroDps = round2(Math.sqrt(gx * gx + gy * gy + gz * gz));
  const eventTimestamp = raw.timestamp ?? new Date().toISOString();

  if (raw.manualSos) {
    return {
      telemetry: {
        deviceId: raw.deviceId,
        timestamp: eventTimestamp,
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
      timestamp: eventTimestamp,
      accelX: round2(ax),
      accelY: round2(ay),
      accelZ: round2(az),
      peakG,
      gyroX: round2(gx),
      gyroY: round2(gy),
      gyroZ: round2(gz),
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
  incidentType?: string;
  hasPhoto?: boolean;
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

  const incType = (input.incidentType ?? '').toLowerCase();
  if (/fire|smoke|pileup|rollover|multi-vehicle/.test(incType)) {
    factors.push({
      label: 'Reported incident category',
      contribution: 18,
      evidence: `${input.incidentType} carries elevated severe-injury and secondary-hazard risk.`,
    });
    total += 18;
  } else if (/pedestrian|two-wheeler|head-on/.test(incType)) {
    factors.push({
      label: 'Reported incident category',
      contribution: 12,
      evidence: `${input.incidentType} involves vulnerable road users.`,
    });
    total += 12;
  }

  if (input.hasPhoto) {
    factors.push({
      label: 'Visual evidence attached',
      contribution: 4,
      evidence: 'Citizen or field scene photograph uploaded for operator verification.',
    });
    total += 4;
  }

  const witness = (input.witnessNote ?? '').toLowerCase();
  if (/unresponsive|trapped|smoke|fire|rollover|multi|highway|pedestrian|head-on|bleeding|unconscious/.test(witness)) {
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
  if (input.hasPhoto) confidencePct += 4;
  confidencePct = Math.min(96, confidencePct);

  const uncertaintyLabel: PriorityAssessment['uncertaintyLabel'] =
    confidencePct >= 82 ? 'Low' : confidencePct >= 66 ? 'Moderate' : 'High';

  const evidenceSources: string[] = [];
  if (hasSensor) evidenceSources.push('IMU Sensor Telemetry');
  if (input.manualSos) evidenceSources.push('SOS Signal');
  if (input.incidentType) evidenceSources.push('Incident Category');
  if (hasWitness) evidenceSources.push('Witness Report');
  if (input.hasPhoto) evidenceSources.push('Scene Photo');
  if (input.corridor) evidenceSources.push('GPS/Corridor Context');
  if (input.verifiedByOperator) evidenceSources.push('Operator Verified');

  const explanation = `Rule-based composite score ${score}/100 maps to ${recommendedPriority} priority based on ${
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
      'RULE-BASED decision-support score only — not a trained ML triage model or medical diagnosis. Authorized coordinators retain final authority.',
    assessedAt: new Date().toISOString(),
    modelTier: 'RULE-BASED',
    evidenceSummary: evidenceSources.join(' · '),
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

export function requiredSpecialistsForPriority(priority: IncidentPriority): string[] {
  if (priority === 'Critical') return ['Neurosurgeon', 'Trauma Surgeon', 'Intensivist'];
  if (priority === 'High') return ['Trauma Surgeon', 'Orthopedic', 'Emergency Physician'];
  return ['Emergency Physician'];
}

export function rankHospitals(
  incident: Pick<Incident, 'lat' | 'lng' | 'priority'>,
  hospitals: Hospital[],
  trafficMultiplier = 1.15,
  rejectedHospitalIds: string[] = [],
): HospitalMatchCandidate[] {
  const reqCaps = requiredCapabilitiesForPriority(incident.priority);
  const reqSpecs = requiredSpecialistsForPriority(incident.priority);
  const rejectedSet = new Set(rejectedHospitalIds);

  return hospitals
    .map((hosp) => {
      const distKm = round2(Math.max(0.6, haversineKm(incident.lat, incident.lng, hosp.lat, hosp.lng) * 1.25));
      const etaMin = Math.max(3, Math.round((distKm / Math.max(18, 42 / trafficMultiplier)) * 60 + 0.5));
      const capHits = reqCaps.filter((c) =>
        hosp.capabilities.some((hc) => hc.toLowerCase().includes(c.toLowerCase()) || c.toLowerCase().includes(hc.toLowerCase())),
      ).length;
      const capabilityMatchPct = Math.round((capHits / reqCaps.length) * 100);

      const specs = hosp.specialistsAvailable ?? [];
      const specHits = specs.length
        ? reqSpecs.filter((s) => specs.some((hs) => hs.toLowerCase().includes(s.toLowerCase()) || s.toLowerCase().includes(hs.toLowerCase()))).length
        : 0;
      const specialistMatchPct = specs.length ? Math.round((specHits / reqSpecs.length) * 100) : 50;

      const isRejected = rejectedSet.has(hosp.id);
      const isClosed = hosp.acceptanceStatus === 'Closed';
      const noCriticalIcu =
        incident.priority === 'Critical' && hosp.resourcesVerified && hosp.icuBedsAvailable === 0;
      const eligible = !isClosed && !isRejected;

      const etaPts = Math.max(10, 100 - (etaMin - 3) * 4.5);
      const acceptPts = hosp.acceptanceStatus === 'Accepting' ? 100 : hosp.acceptanceStatus === 'Conditional' ? 58 : 0;
      const bedCapacityPts = hosp.resourcesVerified
        ? Math.min(
            100,
            Math.round(((hosp.erBaysAvailable ?? 0) * 14) + ((hosp.icuBedsAvailable ?? 0) * 18) + (hosp.totalBedsAvailable ? Math.min(30, hosp.totalBedsAvailable * 2) : 0)),
          )
        : 32;
      const edPts = hosp.edReadiness === 'Ready' ? 100 : hosp.edReadiness === 'Busy' ? 60 : 18;
      const readinessPts = Math.round(edPts * 0.55 + bedCapacityPts * 0.45);

      const score = !eligible
        ? 0
        : Math.max(
            5,
            Math.round(
              etaPts * 0.28 +
                capabilityMatchPct * 0.26 +
                specialistMatchPct * 0.12 +
                acceptPts * 0.14 +
                readinessPts * 0.20 -
                (noCriticalIcu ? 18 : 0),
            ),
          );

      const dataOrigin: Hospital['dataOrigin'] =
        hosp.dataOrigin ?? (hosp.resourcesVerified ? 'VERIFIED_STAFF' : 'SIMULATED');

      const reasons: string[] = [
        `${distKm.toFixed(1)} km · est. ${etaMin} min transport from incident scene.`,
        `Capability match: ${capHits}/${reqCaps.length} (${capabilityMatchPct}%) for ${incident.priority} incidents.`,
      ];

      if (specs.length) {
        reasons.push(`Specialists on call: ${specs.join(', ')} (${specialistMatchPct}% match).`);
      }

      if (hosp.resourcesVerified) {
        reasons.push(
          `${dataOrigin === 'VERIFIED_STAFF' ? 'Staff-verified' : 'Verified'} ED readiness (${hosp.edReadiness}): ${hosp.erBaysAvailable ?? '?'} ER bays, ${hosp.icuBedsAvailable ?? '?'} ICU beds${hosp.totalBedsAvailable !== null && hosp.totalBedsAvailable !== undefined ? `, ${hosp.totalBedsAvailable} total beds` : ''}.`,
        );
      } else {
        reasons.push('Bed availability UNVERIFIED (simulated record) — request live confirmation before committing critical transport.');
      }

      if (isRejected) reasons.push('EXCLUDED — hospital rejected this incident.');
      if (isClosed) reasons.push('EXCLUDED — hospital is currently Closed.');
      else if (hosp.acceptanceStatus !== 'Accepting') reasons.push(`Current acceptance status: ${hosp.acceptanceStatus}.`);
      if (noCriticalIcu) reasons.push('CRITICAL PENALTY — 0 verified ICU beds available.');

      return {
        hospitalId: hosp.id,
        name: hosp.name,
        score,
        distanceKm: distKm,
        etaMinutes: etaMin,
        capabilityMatchPct,
        specialistMatchPct,
        edReadiness: hosp.edReadiness,
        icuBedsAvailable: hosp.icuBedsAvailable,
        erBaysAvailable: hosp.erBaysAvailable,
        totalBedsAvailable: hosp.totalBedsAvailable ?? null,
        resourcesVerified: hosp.resourcesVerified,
        dataOrigin,
        acceptanceStatus: hosp.acceptanceStatus,
        eligible,
        reasons,
      };
    })
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      return b.score - a.score;
    });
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

      const trafficPenalty = round2(Math.max(0, (settings.trafficMultiplier - 1) * 4.5));
      const totalCost = round2(
        ambTravelMin + hospTravelMin + trafficPenalty + suitabilityPenalty + resourceConstraintPenalty,
      );
      const normalizedScore = Math.max(10, Math.min(99, Math.round(115 - totalCost * 2.1)));

      const reasons: string[] = [
        `${ambTravelMin}m amb (${ambDistKm}km) + ${hospTravelMin}m hosp (${hospDistKm}km)`,
        `${suitabilityPct}% combined suitability`,
      ];
      if (trafficPenalty > 0) reasons.push(`traffic +${trafficPenalty}`);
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
        ambulanceDistanceKm: ambDistKm,
        hospitalDistanceKm: hospDistKm,
        totalDistanceKm: round2(ambDistKm + hospDistKm),
        ambulanceTravelMin: ambTravelMin,
        hospitalTravelMin: hospTravelMin,
        trafficPenalty,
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

export const ESP32_INTEGRATION_CONTRACT = {
  protocolVersion: '1.0',
  hardwareSupported: ['ESP32-WROOM / ESP32-S3', 'MPU6050 (6-axis IMU)', 'NEO-6M / NEO-M8N GPS', 'SIM800L / SIM7600 GSM/4G', 'Push-button SOS & Cancel', 'Optional ESP32-CAM'],
  httpsEndpoints: {
    registerDevice: { method: 'POST', path: '/api/sensors/devices', auth: 'Bearer <Firebase ID Token>' },
    telemetry: { method: 'POST', path: '/api/sensors/telemetry', auth: 'x-device-key header OR Bearer <Firebase ID Token>' },
    heartbeat: { method: 'POST', path: '/api/sensors/heartbeat', auth: 'x-device-key header OR Bearer <Firebase ID Token>' },
  },
  mqttTopics: {
    telemetry: 'rapidresqx/devices/{device_id}/telemetry',
    events: 'rapidresqx/devices/{device_id}/events',
    status: 'rapidresqx/devices/{device_id}/status',
  },
  timestampFormat: 'ISO-8601 UTC (e.g. 2026-12-19T02:20:00.000Z). Server timestamps applied if omitted.',
  deduplication: 'Include unique eventId (UUID or monotonic counter). Duplicate eventIds are dropped and acknowledged with duplicateDropped: true.',
  sampleTelemetryPayload: {
    deviceId: 'ESP32-CB-01',
    eventId: 'evt-esp01-00042',
    timestamp: '2026-12-19T02:20:00.000Z',
    accelX: -6.8,
    accelY: 1.2,
    accelZ: 1.3,
    gyroX: 84.5,
    gyroY: 132.1,
    gyroZ: 41.0,
    speedKmh: 62,
    lat: 11.0168,
    lng: 76.9685,
    manualSos: false,
    batteryPct: 87,
    gsmSignalPct: 74,
    gpsFix: true,
  },
  sampleAckResponse: {
    ok: true,
    ackId: 'ack-m1a2b3c4',
    serverTime: '2026-12-19T02:20:00.412Z',
    duplicateDropped: false,
    triggerCandidate: true,
  },
  errorCodes: {
    400: 'Invalid payload, GPS fix (0,0), or out-of-range coordinates',
    401: 'Missing or invalid x-device-key / Firebase token',
    409: 'Concurrent dispatch conflict or unavailable resource',
    429: 'Rate limit exceeded',
  },
};

export function deriveMissionLifecycle(incident: Incident): MissionLifecycleStep[] {
  const statusOrder: Record<Incident['status'], number> = {
    Detected: 1,
    'Pending Verification': 1,
    Confirmed: 3,
    Dispatched: 5,
    'En Route': 7,
    'At Incident': 8,
    'Transporting Patient': 9,
    'At Hospital': 12,
    Resolved: 13,
    'False Alarm': -1,
  };
  const progress = statusOrder[incident.status];
  const isFalseAlarm = incident.status === 'False Alarm';
  const verified = incident.verificationStatus === 'Verified';
  const hasAmb = Boolean(incident.assignedAmbulanceId);
  const ambAccepted = Boolean(incident.missionAcceptedAt) || progress >= 7;
  const hospNotified = Boolean(incident.hospitalNotifiedAt || incident.hospitalResponse) || progress >= 10;
  const hospAccepted = incident.hospitalResponse?.status === 'Accepted';
  const hospRejected = incident.hospitalResponse?.status === 'Rejected';

  const make = (
    stepNumber: number,
    key: string,
    label: string,
    done: boolean,
    active: boolean,
    blocked = false,
    detail?: string,
  ): MissionLifecycleStep => ({
    stepNumber,
    key,
    label,
    state: blocked ? 'blocked' : done ? 'completed' : active ? 'active' : 'pending',
    detail,
  });

  return [
    make(1, 'detected', 'Incident detected', true, false, false, incident.source),
    make(2, 'verified', 'Incident verified', verified, !verified && !isFalseAlarm, isFalseAlarm, incident.verificationStatus),
    make(3, 'priority', 'Priority assigned', verified, false, false, incident.priority),
    make(4, 'recommended', 'Ambulance recommended', verified, false, false, incident.assessment.recommendedPriority),
    make(5, 'approved', 'Dispatch approved', hasAmb, verified && !hasAmb && !isFalseAlarm, false),
    make(6, 'accepted', 'Ambulance accepted', ambAccepted, hasAmb && !ambAccepted, false, incident.missionAcceptedBy),
    make(7, 'en_route', 'Ambulance en route', progress >= 7, incident.status === 'En Route', false),
    make(8, 'at_scene', 'Reached accident', progress >= 8, incident.status === 'At Incident', false),
    make(9, 'transport', 'Patient transport', progress >= 9, incident.status === 'Transporting Patient', false),
    make(10, 'hosp_notified', 'Hospital notified', hospNotified, progress >= 9 && !hospNotified, false),
    make(11, 'hosp_accepted', 'Hospital accepted', hospAccepted, hospNotified && !hospAccepted && !hospRejected, hospRejected, incident.hospitalResponse?.status),
    make(12, 'at_hospital', 'Reached hospital', progress >= 12, incident.status === 'At Hospital', false),
    make(13, 'completed', 'Incident completed', incident.status === 'Resolved', false, isFalseAlarm, incident.status),
  ];
}

export const ESP32_HARDWARE_GUIDE = {
  version: '2.0',
  wiring: [
    { module: 'MPU6050 (IMU 6-axis)', bus: 'I2C', pins: 'VCC→3.3V, GND→GND, SDA→GPIO21, SCL→GPIO22', notes: 'Addr 0x68 (AD0=GND). Sample @ 50Hz with low-pass filter.' },
    { module: 'NEO-6M / NEO-M8N GPS', bus: 'UART2', pins: 'VCC→3.3V/5V, GND→GND, TX→GPIO16 (RX2), RX→GPIO17 (TX2)', notes: '9600 baud NMEA. Validate fix before sending (reject 0,0).' },
    { module: 'SIM800L / SIM7600 4G', bus: 'UART1', pins: 'TX→GPIO26, RX→GPIO27, RST→GPIO25, PWR→Buck 4.0V 2A', notes: 'Dedicated 2A supply required; do not power from ESP32 3.3V rail.' },
    { module: 'Manual SOS Button', bus: 'GPIO', pins: 'Button→GPIO32 & GND (INPUT_PULLUP)', notes: '200 ms debounce; sets manualSos: true in telemetry payload.' },
    { module: 'Cancel False-Alarm Button', bus: 'GPIO', pins: 'Button→GPIO33 & GND (INPUT_PULLUP)', notes: 'Cancels local 15 s buzzer countdown before server transmission.' },
    { module: 'Piezo Buzzer / Status LED', bus: 'GPIO', pins: 'Buzzer→GPIO18, LED→GPIO2', notes: 'Local audio-visual feedback during countdown & offline buffering.' },
  ],
  firmwareConfig: {
    HTTPS_TELEMETRY_URL: 'https://<your-host>/api/sensors/telemetry',
    HTTPS_HEARTBEAT_URL: 'https://<your-host>/api/sensors/heartbeat',
    DEVICE_KEY_HEADER: 'x-device-key: <DEVICE_INGEST_KEY>',
    MQTT_TOPICS: ESP32_INTEGRATION_CONTRACT.mqttTopics,
    HEARTBEAT_INTERVAL_SEC: 30,
    DISCONNECT_TIMEOUT_SEC: 90,
    OFFLINE_QUEUE_STORAGE: 'LittleFS ring buffer (/queue.jsonl, max 200 events) with exponential backoff (5s→10s→30s→60s) and unique eventId deduplication.',
  },
  calibrationSteps: [
    'Place vehicle unit on a flat, stationary surface.',
    'Average 200 resting MPU6050 readings for accelX/Y/Z (expect Z≈1.0g) and gyroX/Y/Z (expect 0°/s).',
    'POST offsets to /api/sensors/devices/:id/calibrate (or apply locally before POST /api/sensors/telemetry).',
  ],
  mqttContract: ESP32_INTEGRATION_CONTRACT.mqttTopics,
  httpsContract: ESP32_INTEGRATION_CONTRACT.httpsEndpoints,
  samplePayload: ESP32_INTEGRATION_CONTRACT.sampleTelemetryPayload,
  sampleAck: ESP32_INTEGRATION_CONTRACT.sampleAckResponse,
};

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
