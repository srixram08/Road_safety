import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { DigitalTwinScenarioResult } from '../../types/ecosystem.ts';

const FALLBACK_CITY_IMG = '/src/assets/images/feature_route_corridor_1797669271820.jpg';

const _pos = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _look = new THREE.Vector3();
const _camTargetPos = new THREE.Vector3();
const _camTargetLook = new THREE.Vector3();
const _dummy = new THREE.Object3D();
const _color = new THREE.Color();

export type TwinCameraPreset = 'overview' | 'corridor' | 'follow';

export interface DigitalTwinSceneProps {
  incidentCount?: number;
  trafficLevel?: DigitalTwinScenarioResult['trafficLevel'];
  networkOutage?: boolean;
  ambulanceBreakdown?: boolean;
  hospitalRejection?: boolean;
  playing?: boolean;
  heightClass?: string;
  showDock?: boolean;
}

const INCIDENT_SLOTS: [number, number][] = [
  [-5.2, 1.2],
  [-1.6, 2.4],
  [0.6, -0.8],
  [-3.8, -3.2],
  [2.4, 2.2],
  [3.6, -3.0],
];

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function buildAmbulanceMesh(accentHex: number): THREE.Group {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf6f7f9, roughness: 0.32, metalness: 0.15 });
  const stripeMat = new THREE.MeshStandardMaterial({ color: accentHex, emissive: accentHex, emissiveIntensity: 0.35, roughness: 0.4, metalness: 0.1 });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.12, metalness: 0.65 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.85, metalness: 0.05 });

  const body = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.56, 0.54), bodyMat);
  body.position.set(-0.08, 0.36, 0);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.13, 0.56), stripeMat);
  stripe.position.set(-0.08, 0.27, 0);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.42, 0.52), bodyMat);
  cab.position.set(0.55, 0.29, 0);
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.2, 0.46), glassMat);
  windshield.position.set(0.68, 0.38, 0);
  const lightbar = new THREE.Mesh(
    new THREE.BoxGeometry(0.14, 0.08, 0.38),
    new THREE.MeshBasicMaterial({ color: accentHex }),
  );
  lightbar.position.set(0.28, 0.68, 0);

  const wheelGeo = new THREE.CylinderGeometry(0.11, 0.11, 0.09, 12);
  wheelGeo.rotateX(Math.PI / 2);
  const wheelCoords: [number, number][] = [
    [-0.36, 0.27],
    [-0.36, -0.27],
    [0.44, 0.27],
    [0.44, -0.27],
  ];
  for (const [wx, wz] of wheelCoords) {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx, 0.11, wz);
    group.add(w);
  }

  group.add(body, stripe, cab, windshield, lightbar);
  return group;
}

function buildHospitalTower(colorHex: number, crossHex: number): { group: THREE.Group; crossMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.36, metalness: 0.18 });
  const trimMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.55, metalness: 0.25 });
  const crossMat = new THREE.MeshStandardMaterial({
    color: crossHex,
    emissive: crossHex,
    emissiveIntensity: 0.65,
    roughness: 0.28,
  });

  const podium = new THREE.Mesh(new THREE.BoxGeometry(2.1, 0.65, 1.9), trimMat);
  podium.position.y = 0.325;
  const tower = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.85, 1.45), baseMat);
  tower.position.y = 1.55;
  const pad = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 0.06, 20), trimMat);
  pad.position.set(0, 2.51, 0);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.62), crossMat);
  crossV.position.y = 2.56;
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.08, 0.18), crossMat);
  crossH.position.y = 2.56;

  group.add(podium, tower, pad, crossV, crossH);
  return { group, crossMat };
}

export function DigitalTwinScene({
  incidentCount = 2,
  trafficLevel = 'Moderate',
  networkOutage = false,
  ambulanceBreakdown = false,
  hospitalRejection = false,
  playing = true,
  heightClass = 'h-[360px] lg:h-[420px]',
  showDock = false,
}: DigitalTwinSceneProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);
  const [preset, setPreset] = useState<TwinCameraPreset>('overview');
  const [dockOpen, setDockOpen] = useState(true);

  const propsRef = useRef({
    incidentCount,
    trafficLevel,
    networkOutage,
    ambulanceBreakdown,
    hospitalRejection,
    playing,
    preset,
  });

  useEffect(() => {
    propsRef.current = {
      incidentCount,
      trafficLevel,
      networkOutage,
      ambulanceBreakdown,
      hospitalRejection,
      playing,
      preset,
    };
  }, [incidentCount, trafficLevel, networkOutage, ambulanceBreakdown, hospitalRejection, playing, preset]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const prefersReducedMotion =
      typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isSoftwareGl = detectSoftwareWebGL();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      setFallback(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x16191f, 1);

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 380;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x16191f);
    scene.fog = new THREE.Fog(0x16191f, 18, 40);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.1, 80);
    camera.position.set(12.2, 9.4, 12.8);
    camera.lookAt(0, 0.4, 0);

    scene.add(new THREE.HemisphereLight(0xdce8fa, 0x1a1e26, 0.9));
    const keyLight = new THREE.DirectionalLight(0xfff5e6, 1.35);
    keyLight.position.set(10, 16, 8);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0x7aa7ff, 0.5);
    rimLight.position.set(-10, 8, -10);
    scene.add(rimLight);

    // Ground & road network grid
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(46, 46),
      new THREE.MeshStandardMaterial({ color: 0x1c2027, roughness: 0.92, metalness: 0.08 }),
    );
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const grid = new THREE.GridHelper(32, 16, 0x334052, 0x242a33);
    grid.position.y = 0.02;
    scene.add(grid);

    // City blocks via InstancedMesh
    const blockCoords: [number, number, number, number, number][] = [
      [-7.2, -6.0, 1.7, 2.4, 1.6],
      [-4.0, -6.2, 1.8, 1.5, 1.4],
      [0.6, -6.6, 2.3, 3.0, 1.6],
      [4.5, -5.8, 1.8, 1.9, 1.6],
      [-7.4, -1.6, 1.5, 1.7, 2.0],
      [-3.4, -2.0, 1.4, 2.5, 1.4],
      [3.8, -1.6, 1.6, 1.4, 1.8],
      [7.2, -2.2, 1.9, 2.5, 1.5],
      [-6.8, 3.4, 1.8, 1.6, 1.6],
      [-2.8, 4.1, 2.0, 2.2, 1.4],
      [1.2, 4.6, 1.6, 1.3, 1.8],
      [5.4, 4.0, 1.9, 2.8, 1.6],
      [-1.0, 0.8, 1.2, 0.9, 1.2],
      [2.2, 1.5, 1.3, 1.5, 1.2],
      [-8.5, 0.8, 1.4, 2.1, 1.8],
      [8.2, 1.4, 1.6, 2.0, 1.5],
    ];
    const cityMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      new THREE.MeshStandardMaterial({ color: 0x2c323c, roughness: 0.72, metalness: 0.22 }),
      blockCoords.length,
    );
    blockCoords.forEach(([x, z, w, h, d], idx) => {
      _dummy.position.set(x, h / 2 + 0.02, z);
      _dummy.scale.set(w, h, d);
      _dummy.updateMatrix();
      cityMesh.setMatrixAt(idx, _dummy.matrix);
      _color.setHex(idx % 3 === 0 ? 0x353c48 : 0x2a303a);
      cityMesh.setColorAt(idx, _color);
    });
    cityMesh.instanceMatrix.needsUpdate = true;
    cityMesh.computeBoundingSphere();
    scene.add(cityMesh);

    // Primary optimal route (blue) + bypass / rejection reroute (green/cyan) + nearest baseline (amber/red)
    const intelCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.2, 0.09, 1.2),
      new THREE.Vector3(-1.6, 0.09, 2.4),
      new THREE.Vector3(0.6, 0.09, -0.8),
      new THREE.Vector3(2.8, 0.09, -2.5),
      new THREE.Vector3(5.6, 0.09, -0.4),
    ]);
    const intelMat = new THREE.MeshStandardMaterial({ color: 0x238bff, emissive: 0x238bff, emissiveIntensity: 0.75, roughness: 0.25 });
    const intelRouteMesh = new THREE.Mesh(new THREE.TubeGeometry(intelCurve, 64, 0.11, 8, false), intelMat);
    scene.add(intelRouteMesh);

    const rerouteCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.2, 0.08, 1.2),
      new THREE.Vector3(-1.6, 0.08, 2.4),
      new THREE.Vector3(1.4, 0.08, 3.6),
      new THREE.Vector3(4.8, 0.08, 3.2),
      new THREE.Vector3(5.6, 0.08, -4.4),
    ]);
    const rerouteMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x16a34a, emissiveIntensity: 0.65, roughness: 0.3 });
    const rerouteMesh = new THREE.Mesh(new THREE.TubeGeometry(rerouteCurve, 64, 0.09, 8, false), rerouteMat);
    scene.add(rerouteMesh);

    const nearestCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.2, 0.07, 1.2),
      new THREE.Vector3(-3.8, 0.07, -3.2),
      new THREE.Vector3(0.8, 0.07, -3.6),
      new THREE.Vector3(5.6, 0.07, -0.4),
    ]);
    const nearestMat = new THREE.MeshStandardMaterial({ color: 0xe52b32, emissive: 0xe52b32, emissiveIntensity: 0.45, roughness: 0.35, transparent: true, opacity: 0.78 });
    const nearestMesh = new THREE.Mesh(new THREE.TubeGeometry(nearestCurve, 48, 0.06, 6, false), nearestMat);
    scene.add(nearestMesh);

    // Moving civilian congestion traffic via InstancedMesh (24 cars along road ring)
    const TRAFFIC_COUNT = 24;
    const trafficMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.42, 0.2, 0.22),
      new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.5, metalness: 0.3 }),
      TRAFFIC_COUNT,
    );
    trafficMesh.frustumCulled = false;
    scene.add(trafficMesh);

    // Dynamic incident beacons (up to 6)
    const incidentMarkers = INCIDENT_SLOTS.map(([x, z]) => {
      const grp = new THREE.Group();
      const ringGeo = new THREE.RingGeometry(0.42, 0.58, 28);
      ringGeo.rotateX(-Math.PI / 2);
      const ring = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({ color: 0xe52b32, side: THREE.DoubleSide }));
      ring.position.y = 0.09;
      const beacon = new THREE.Mesh(
        new THREE.CylinderGeometry(0.11, 0.11, 1.45, 10),
        new THREE.MeshStandardMaterial({ color: 0xe52b32, emissive: 0xe52b32, emissiveIntensity: 0.6 }),
      );
      beacon.position.y = 0.72;
      grp.add(ring, beacon);
      grp.position.set(x, 0, z);
      scene.add(grp);
      return grp;
    });

    // Primary & backup hospital towers
    const primaryHospital = buildHospitalTower(0xf8fafc, 0x20a36b);
    primaryHospital.group.position.set(5.6, 0.02, -0.4);
    scene.add(primaryHospital.group);

    const backupHospital = buildHospitalTower(0xe2e8f0, 0x238bff);
    backupHospital.group.position.set(5.6, 0.02, -4.4);
    scene.add(backupHospital.group);

    // Composite ambulances
    const ambIntel = buildAmbulanceMesh(0x238bff);
    const ambNearest = buildAmbulanceMesh(0xf0a52b);
    scene.add(ambIntel, ambNearest);

    // Breakdown warning cone on nearest ambulance lane
    const breakdownMarker = new THREE.Mesh(
      new THREE.ConeGeometry(0.28, 0.72, 12),
      new THREE.MeshStandardMaterial({ color: 0xf0a52b, emissive: 0xf0a52b, emissiveIntensity: 0.65 }),
    );
    breakdownMarker.position.set(-1.5, 0.42, -3.5);
    scene.add(breakdownMarker);

    const onResize = () => {
      const w = container.clientWidth || 720;
      const h = container.clientHeight || 380;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    let frameId = 0;
    let stopped = false;
    const clock = new THREE.Clock();
    let elapsed = 0;

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 90);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (stopped) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) frameId = window.setTimeout(poll, 8);
        else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 8);
    }

    const tick = () => {
      if (stopped) return;
      const delta = Math.min(0.05, clock.getDelta());
      const p = propsRef.current;
      if (!prefersReducedMotion && p.playing) elapsed += delta;

      // Sync scenario visuals cleanly without rebuilding WebGL context
      incidentMarkers.forEach((m, idx) => {
        m.visible = idx < p.incidentCount;
      });
      rerouteMesh.visible = p.hospitalRejection;
      backupHospital.group.visible = p.hospitalRejection;
      primaryHospital.crossMat.color.setHex(p.hospitalRejection ? 0xe52b32 : 0x20a36b);
      primaryHospital.crossMat.emissive.setHex(p.hospitalRejection ? 0xe52b32 : 0x20a36b);
      breakdownMarker.visible = p.ambulanceBreakdown;

      // Network outage dims ambient road links subtly
      intelMat.emissiveIntensity = p.networkOutage ? 0.32 : 0.78;
      nearestMat.opacity = p.networkOutage ? 0.45 : 0.78;

      const speedFactor =
        p.trafficLevel === 'Gridlock' ? 0.06 : p.trafficLevel === 'Heavy' ? 0.1 : p.trafficLevel === 'Moderate' ? 0.15 : 0.22;

      const activeIntelCurve = p.hospitalRejection ? rerouteCurve : intelCurve;
      const tIntel = (elapsed * speedFactor * 1.25 + 0.18) % 1;
      activeIntelCurve.getPointAt(tIntel, _pos);
      activeIntelCurve.getTangentAt(tIntel, _tan);
      ambIntel.position.copy(_pos);
      _look.copy(_pos).add(_tan);
      ambIntel.lookAt(_look.x, _pos.y, _look.z);
      ambIntel.rotateY(-Math.PI / 2);

      const tNear = p.ambulanceBreakdown ? Math.min(0.46, (elapsed * speedFactor * 0.78 + 0.08) % 1) : (elapsed * speedFactor * 0.85 + 0.08) % 1;
      nearestCurve.getPointAt(tNear, _pos);
      nearestCurve.getTangentAt(tNear, _tan);
      ambNearest.position.copy(_pos);
      _look.copy(_pos).add(_tan);
      ambNearest.lookAt(_look.x, _pos.y, _look.z);
      ambNearest.rotateY(-Math.PI / 2);

      // Update civilian congestion cars
      const activeTraffic =
        p.trafficLevel === 'Gridlock' ? 24 : p.trafficLevel === 'Heavy' ? 18 : p.trafficLevel === 'Moderate' ? 11 : 6;
      const trafficColor =
        p.trafficLevel === 'Gridlock' ? 0xef4444 : p.trafficLevel === 'Heavy' ? 0xf59e0b : 0x94a3b8;
      for (let i = 0; i < TRAFFIC_COUNT; i++) {
        if (i >= activeTraffic) {
          _dummy.scale.set(0, 0, 0);
        } else {
          const curve = i % 2 === 0 ? nearestCurve : intelCurve;
          const u = (elapsed * speedFactor * 0.55 + i / activeTraffic) % 1;
          curve.getPointAt(u, _pos);
          curve.getTangentAt(u, _tan);
          _dummy.position.set(_pos.x, 0.14, _pos.z + (i % 2 === 0 ? -0.26 : 0.26));
          _dummy.rotation.set(0, -Math.atan2(_tan.z, _tan.x), 0);
          _dummy.scale.set(1, 1, 1);
          _color.setHex(i % 4 === 0 ? trafficColor : 0x64748b);
          trafficMesh.setColorAt(i, _color);
        }
        _dummy.updateMatrix();
        trafficMesh.setMatrixAt(i, _dummy.matrix);
      }
      trafficMesh.instanceMatrix.needsUpdate = true;
      if (trafficMesh.instanceColor) trafficMesh.instanceColor.needsUpdate = true;

      // Smooth damped camera preset transitions
      if (p.preset === 'follow') {
        _camTargetPos.set(ambIntel.position.x - 4.2, 4.4, ambIntel.position.z + 5.8);
        _camTargetLook.copy(ambIntel.position);
      } else if (p.preset === 'corridor') {
        _camTargetPos.set(0.2, 5.2, 11.4);
        _camTargetLook.set(0.4, 0.5, -0.6);
      } else {
        const angle = 0.72 + Math.sin(elapsed * 0.18) * 0.12;
        _camTargetPos.set(Math.cos(angle) * 14.8, 9.2, Math.sin(angle) * 14.8);
        _camTargetLook.set(0, 0.35, -0.4);
      }
      camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, 3.2, delta);
      camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, 3.2, delta);
      camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, 3.2, delta);
      camera.lookAt(_camTargetLook);

      renderer.render(scene, camera);

      if (prefersReducedMotion) return;
      if (isSoftwareGl) afterDraw(tick);
      else frameId = requestAnimationFrame(tick);
    };
    tick();

    return () => {
      stopped = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      if (scene.environment) scene.environment.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, []);

  if (fallback) {
    return (
      <div className={`w-full ${heightClass} rounded-xl overflow-hidden border border-[#2D3139] bg-[#1D2026]`}>
        <img
          src={FALLBACK_CITY_IMG}
          alt="Digital Twin simulated road network"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-[#2D3139] bg-[#16191F]`}>
      <div ref={mountRef} className="w-full h-full" aria-label="Interactive 3D Digital Twin emergency corridor simulation" />
      <div className="absolute top-3 left-3 px-2.5 py-1 rounded bg-[#16191F] border border-[#2D3139] text-[10px] font-mono text-[#E5E7EB]">
        SIMULATED 3D DIGITAL TWIN · {trafficLevel.toUpperCase()} TRAFFIC
        {hospitalRejection ? ' · REROUTE ACTIVE' : ''}
        {ambulanceBreakdown ? ' · FAULT STAGED' : ''}
        {networkOutage ? ' · OFFLINE LINK' : ''}
      </div>

      {showDock && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1">
          <button
            onClick={() => setDockOpen((v) => !v)}
            className="px-2.5 py-0.5 rounded bg-[#1F242D] border border-[#374151] text-[10px] font-medium text-[#D1D5DB] hover:text-white cursor-pointer"
          >
            {dockOpen ? 'Hide Camera Bar' : 'Show Camera Bar'}
          </button>
          {dockOpen && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#16191F] border border-[#374151]">
              {(['overview', 'corridor', 'follow'] as TwinCameraPreset[]).map((cam) => (
                <button
                  key={cam}
                  onClick={() => setPreset(cam)}
                  className={`px-2.5 py-1 rounded text-[11px] font-semibold capitalize cursor-pointer ${
                    preset === cam ? 'bg-[#238BFF] text-white' : 'text-[#CBD5E1] hover:bg-[#252B36]'
                  }`}
                >
                  {cam === 'follow' ? 'Follow Unit' : cam}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
