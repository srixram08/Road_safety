import { useEffect, useRef } from 'react';
import L from 'leaflet';
import { MAP_CENTER } from '../lib/seedData.ts';
import type {
  Ambulance,
  FirstResponder,
  HazardZone,
  Hospital,
  Incident,
  RoadRiskHotspot,
  RouteOption,
} from '../types/ecosystem.ts';

interface EmergencyMapProps {
  incidents?: Incident[];
  ambulances?: Ambulance[];
  hospitals?: Hospital[];
  responders?: FirstResponder[];
  hazards?: HazardZone[];
  hotspots?: RoadRiskHotspot[];
  routes?: { route: RouteOption; color: string; dashed?: boolean }[];
  selectedIncidentId?: string | null;
  heightClass?: string;
  onSelectIncident?: (inc: Incident) => void;
  onMapClick?: (lat: number, lng: number) => void;
  center?: [number, number];
  zoom?: number;
}

const PRIORITY_COLOR: Record<string, string> = {
  Critical: '#E52B32',
  High: '#F0A52B',
  Moderate: '#238BFF',
  Low: '#20A36B',
};

function makeMarkerIcon(svg: string, size = 28): L.DivIcon {
  return L.divIcon({
    html: svg,
    className: 'rrx-map-marker',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

export function EmergencyMap({
  incidents = [],
  ambulances = [],
  hospitals = [],
  responders = [],
  hazards = [],
  hotspots = [],
  routes = [],
  selectedIncidentId,
  heightClass = 'h-[420px]',
  onSelectIncident,
  onMapClick,
  center = MAP_CENTER,
  zoom = 12,
}: EmergencyMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layersRef = useRef<L.LayerGroup | null>(null);
  const onMapClickRef = useRef(onMapClick);
  const onSelectIncidentRef = useRef(onSelectIncident);

  useEffect(() => {
    onMapClickRef.current = onMapClick;
  }, [onMapClick]);

  useEffect(() => {
    onSelectIncidentRef.current = onSelectIncident;
  }, [onSelectIncident]);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center,
      zoom,
      zoomControl: true,
      preferCanvas: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      className: 'rrx-light-tiles',
      attribution: '&copy; OpenStreetMap',
    }).addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClickRef.current?.(Number(e.latlng.lat.toFixed(5)), Number(e.latlng.lng.toFixed(5)));
    });

    layersRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;

    return () => {
      map.remove();
      mapRef.current = null;
      layersRef.current = null;
    };
  }, [center, zoom]);

  useEffect(() => {
    const group = layersRef.current;
    if (!group) return;
    group.clearLayers();

    for (const hs of hotspots) {
      const color = hs.riskScore >= 80 ? '#E52B32' : hs.riskScore >= 70 ? '#F0A52B' : '#238BFF';
      L.circle([hs.lat, hs.lng], {
        radius: 260 + hs.riskScore * 4,
        color,
        weight: 1.5,
        opacity: 0.65,
        fillColor: color,
        fillOpacity: 0.14,
      })
        .bindPopup(
          `<div class="text-xs space-y-1">
            <div class="font-bold text-[#17191D]">${hs.corridorName}</div>
            <div class="text-[#4B5563]">Risk score: <span class="font-mono font-semibold text-[#E52B32]">${hs.riskScore}/100</span></div>
            <div class="text-[#6B7280]">Historical: ${hs.historicalCount} · Simulated: ${hs.simulatedCount}</div>
            <div class="text-[#6B7280]">Peak: ${hs.peakWindow}</div>
          </div>`,
        )
        .addTo(group);
    }

    for (const haz of hazards) {
      if (!haz.active) continue;
      const color = PRIORITY_COLOR[haz.severity] || '#F0A52B';
      L.circle([haz.lat, haz.lng], {
        radius: haz.radiusMeters,
        color,
        weight: 2,
        dashArray: '6 5',
        fillColor: color,
        fillOpacity: 0.12,
      })
        .bindPopup(
          `<div class="text-xs space-y-1">
            <div class="font-bold text-[#B86E00]">Hazard Zone · ${haz.incidentId}</div>
            <div class="text-[#17191D]">${haz.locationName}</div>
            <div class="text-[#6B7280]">Radius: ${haz.radiusMeters}m · Est. ${haz.nearbyVehiclesCount} nearby vehicles (simulated)</div>
          </div>`,
        )
        .addTo(group);
    }

    for (const item of routes) {
      if (!item.route.coordinates.length) continue;
      L.polyline(item.route.coordinates, {
        color: item.color,
        weight: item.dashed ? 3 : 4.5,
        opacity: item.dashed ? 0.78 : 0.94,
        dashArray: item.dashed ? '8 8' : undefined,
      })
        .bindPopup(
          `<div class="text-xs space-y-1">
            <div class="font-bold text-[#17191D]">${item.route.label}</div>
            <div class="text-[#4B5563]">${item.route.distanceKm} km · ETA ${item.route.etaMinutes} min</div>
            <div class="text-[#6B7280]">${item.route.source} · ${item.route.trafficStatus}</div>
          </div>`,
        )
        .addTo(group);
    }

    for (const hosp of hospitals) {
      const color = hosp.acceptanceStatus === 'Accepting' ? '#20A36B' : hosp.acceptanceStatus === 'Conditional' ? '#F0A52B' : '#E52B32';
      const icon = makeMarkerIcon(
        `<div style="width:28px;height:28px;border-radius:6px;background:#FFFFFF;border:2px solid ${color};box-shadow:0 2px 8px rgba(23,25,29,0.18);display:flex;align-items:center;justify-content:center;color:${color};font-weight:700;font-size:13px;font-family:'Roboto Mono',monospace;">H</div>`,
        28,
      );
      L.marker([hosp.lat, hosp.lng], { icon })
        .bindPopup(
          `<div class="text-xs space-y-1">
            <div class="font-bold text-[#17191D]">${hosp.name}</div>
            <div class="text-[#4B5563]">${hosp.acceptanceStatus} · ED ${hosp.edReadiness}</div>
            <div class="text-[#6B7280]">${
              hosp.resourcesVerified
                ? `Verified: ${hosp.erBaysAvailable ?? '?'} ER / ${hosp.icuBedsAvailable ?? '?'} ICU`
                : 'Resources UNVERIFIED'
            }</div>
          </div>`,
        )
        .addTo(group);
    }

    for (const r of responders) {
      const color = r.available ? '#238BFF' : '#8B9099';
      const icon = makeMarkerIcon(
        `<div style="width:22px;height:22px;border-radius:9999px;background:#FFFFFF;border:2px solid ${color};box-shadow:0 2px 6px rgba(23,25,29,0.16);display:flex;align-items:center;justify-content:center;color:${color};font-size:10px;font-weight:700;font-family:'Roboto Mono',monospace;">R</div>`,
        22,
      );
      L.marker([r.lat, r.lng], { icon })
        .bindPopup(
          `<div class="text-xs space-y-1">
            <div class="font-bold text-[#17191D]">${r.name}</div>
            <div class="text-[#4B5563]">${r.qualification}</div>
            <div class="text-[#6B7280]">${r.area} · ${r.responseStatus}</div>
          </div>`,
        )
        .addTo(group);
    }

    for (const amb of ambulances) {
      const bg = amb.status === 'Available' ? '#20A36B' : amb.status === 'Unavailable' ? '#6B7280' : '#238BFF';
      const icon = makeMarkerIcon(
        `<div style="width:32px;height:22px;border-radius:5px;background:#17191D;border:2px solid ${bg};box-shadow:0 2px 8px rgba(23,25,29,0.22);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-size:9px;font-weight:700;font-family:'Roboto Mono',monospace;">+${amb.callsign.slice(-2)}</div>`,
        32,
      );
      L.marker([amb.lat, amb.lng], { icon })
        .bindPopup(
          `<div class="text-xs space-y-1">
            <div class="font-bold text-[#17191D]">${amb.callsign}</div>
            <div class="text-[#4B5563]">${amb.vehicleType} · ${amb.status}</div>
            <div class="text-[#6B7280]">Crew: ${amb.crewLead}</div>
          </div>`,
        )
        .addTo(group);
    }

    for (const inc of incidents) {
      if (inc.status === 'False Alarm') continue;
      const color = inc.status === 'Resolved' ? '#6B7280' : PRIORITY_COLOR[inc.priority] || '#E52B32';
      const isSelected = selectedIncidentId === inc.id;
      const size = isSelected ? 34 : 26;
      const icon = makeMarkerIcon(
        `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${color};border:2.5px solid #FFFFFF;box-shadow:0 2px 10px rgba(23,25,29,0.28);display:flex;align-items:center;justify-content:center;color:#FFFFFF;font-weight:700;font-size:${isSelected ? 13 : 11}px;">!</div>`,
        size,
      );
      const marker = L.marker([inc.lat, inc.lng], { icon }).bindPopup(
        `<div class="text-xs space-y-1">
          <div class="font-bold text-[#17191D]">${inc.id} · ${inc.priority}</div>
          <div class="text-[#17191D]">${inc.title}</div>
          <div class="text-[#4B5563]">${inc.locationName}</div>
          <div class="text-[#6B7280]">Status: ${inc.status}</div>
        </div>`,
      );
      marker.on('click', () => onSelectIncidentRef.current?.(inc));
      marker.addTo(group);
    }
  }, [ambulances, hazards, hospitals, hotspots, incidents, responders, routes, selectedIncidentId]);

  return (
    <div className={`relative isolate z-0 w-full ${heightClass} rounded-lg overflow-hidden border border-[#E5E7EB] bg-[#ECEEF2]`}>
      <div ref={containerRef} className="w-full h-full" />
      <div className="pointer-events-none absolute bottom-3 left-3 z-[400] flex flex-wrap items-center gap-3 rounded-md bg-white/95 border border-[#E5E7EB] px-3 py-1.5 text-[11px] font-medium text-[#4B5563] shadow-sm">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#E52B32]" />
          Incident
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-sm bg-[#17191D] border border-[#238BFF]" />
          Ambulance
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-sm bg-white border-2 border-[#20A36B]" />
          Hospital
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-full bg-white border-2 border-[#238BFF]" />
          Responder
        </span>
      </div>
    </div>
  );
}
