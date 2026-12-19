import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const FALLBACK_CITY_IMG = '/src/assets/images/feature_route_corridor_1797669271820.jpg';

const _pos = new THREE.Vector3();
const _tan = new THREE.Vector3();
const _look = new THREE.Vector3();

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

export function DigitalTwinScene() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [fallback, setFallback] = useState(false);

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
    renderer.toneMappingExposure = 1.05;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = false;
    renderer.setClearColor(0x17191d, 1);

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 380;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x17191d);
    scene.fog = new THREE.Fog(0x17191d, 16, 36);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 80);
    camera.position.set(11.5, 9.2, 12.2);
    camera.lookAt(0, 0.4, 0);

    scene.add(new THREE.HemisphereLight(0xdce6f7, 0x17191d, 0.85));
    const dir = new THREE.DirectionalLight(0xffffff, 1.4);
    dir.position.set(10, 14, 8);
    scene.add(dir);

    // Minimalist road deck plane
    const groundGeo = new THREE.PlaneGeometry(36, 36);
    const groundMat = new THREE.MeshStandardMaterial({ color: 0x1d2026, roughness: 0.9, metalness: 0.1 });
    const ground = new THREE.Mesh(groundGeo, groundMat);
    ground.rotation.x = -Math.PI / 2;
    scene.add(ground);

    const grid = new THREE.GridHelper(28, 14, 0x2f3540, 0x25282d);
    grid.position.y = 0.02;
    scene.add(grid);

    // Architectural city blocks via InstancedMesh
    const blockCoords: [number, number, number, number, number][] = [
      [-6.5, -5.5, 1.6, 2.2, 1.6],
      [-3.5, -5.8, 1.8, 1.4, 1.4],
      [0.5, -6.2, 2.2, 2.8, 1.6],
      [4.2, -5.6, 1.8, 1.8, 1.6],
      [-6.8, -1.5, 1.5, 1.6, 2.0],
      [-3.2, -2.0, 1.4, 2.6, 1.4],
      [3.8, -1.4, 1.6, 1.3, 1.8],
      [6.5, -2.0, 1.8, 2.4, 1.5],
      [-6.2, 3.0, 1.8, 1.5, 1.6],
      [-2.8, 3.6, 2.0, 2.1, 1.4],
      [1.2, 4.2, 1.6, 1.2, 1.8],
      [5.2, 3.6, 1.9, 2.7, 1.6],
      [-1.0, 0.8, 1.2, 0.9, 1.2],
      [2.2, 1.4, 1.3, 1.5, 1.2],
    ];
    const unitBox = new THREE.BoxGeometry(1, 1, 1);
    const blockMat = new THREE.MeshStandardMaterial({ color: 0x2c3038, roughness: 0.72, metalness: 0.2 });
    const cityMesh = new THREE.InstancedMesh(unitBox, blockMat, blockCoords.length);
    const dummy = new THREE.Object3D();
    const tint = new THREE.Color();
    blockCoords.forEach(([x, z, w, h, d], idx) => {
      dummy.position.set(x, h / 2 + 0.02, z);
      dummy.scale.set(w, h, d);
      dummy.updateMatrix();
      cityMesh.setMatrixAt(idx, dummy.matrix);
      tint.setHex(idx % 3 === 0 ? 0x343944 : 0x2a2e36);
      cityMesh.setColorAt(idx, tint);
    });
    cityMesh.instanceMatrix.needsUpdate = true;
    cityMesh.computeBoundingSphere();
    scene.add(cityMesh);

    // Dynamic optimal route (electric blue) + alternative route (red)
    const primaryCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.2, 0.08, 1.2),
      new THREE.Vector3(-1.4, 0.08, 2.1),
      new THREE.Vector3(0.4, 0.08, -0.4),
      new THREE.Vector3(2.8, 0.08, -2.6),
      new THREE.Vector3(5.6, 0.08, -0.4),
    ]);
    const primaryTube = new THREE.TubeGeometry(primaryCurve, 64, 0.11, 8, false);
    const primaryMat = new THREE.MeshStandardMaterial({
      color: 0x238bff,
      emissive: 0x238bff,
      emissiveIntensity: 0.75,
      roughness: 0.25,
    });
    scene.add(new THREE.Mesh(primaryTube, primaryMat));

    const altCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-5.2, 0.06, 1.2),
      new THREE.Vector3(-4.2, 0.06, -3.4),
      new THREE.Vector3(0.6, 0.06, -3.8),
      new THREE.Vector3(5.6, 0.06, -0.4),
    ]);
    const altTube = new THREE.TubeGeometry(altCurve, 48, 0.055, 6, false);
    const altMat = new THREE.MeshStandardMaterial({
      color: 0xe52b32,
      emissive: 0xe52b32,
      emissiveIntensity: 0.5,
      roughness: 0.35,
      transparent: true,
      opacity: 0.78,
    });
    scene.add(new THREE.Mesh(altTube, altMat));

    // Incident hazard ring
    const ringGeo = new THREE.RingGeometry(0.55, 0.72, 32);
    ringGeo.rotateX(-Math.PI / 2);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0xe52b32, side: THREE.DoubleSide });
    const hazardRing = new THREE.Mesh(ringGeo, ringMat);
    hazardRing.position.set(-5.2, 0.09, 1.2);
    scene.add(hazardRing);

    const incBeaconGeo = new THREE.CylinderGeometry(0.12, 0.12, 1.6, 12);
    const incBeacon = new THREE.Mesh(incBeaconGeo, altMat);
    incBeacon.position.set(-5.2, 0.8, 1.2);
    scene.add(incBeacon);

    // Hospital marker tower (cross top)
    const hospGroup = new THREE.Group();
    const hospMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.2 });
    const hospGreen = new THREE.MeshStandardMaterial({
      color: 0x20a36b,
      emissive: 0x20a36b,
      emissiveIntensity: 0.6,
      roughness: 0.3,
    });
    const hospBaseGeo = new THREE.BoxGeometry(1.5, 1.8, 1.5);
    const hospBase = new THREE.Mesh(hospBaseGeo, hospMat);
    hospBase.position.y = 0.9;
    hospGroup.add(hospBase);
    const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.72, 0.24), hospGreen);
    crossV.position.y = 2.28;
    const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.24, 0.24), hospGreen);
    crossH.position.y = 2.28;
    hospGroup.add(crossV, crossH);
    hospGroup.position.set(5.6, 0.02, -0.4);
    scene.add(hospGroup);

    // Moving composite miniature ambulance
    const unitGroup = new THREE.Group();
    const unitBody = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.56, 0.52), hospMat);
    unitBody.position.y = 0.34;
    const unitStripe = new THREE.Mesh(new THREE.BoxGeometry(0.98, 0.14, 0.54), altMat);
    unitStripe.position.y = 0.26;
    const unitCab = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.5), hospMat);
    unitCab.position.set(0.54, 0.28, 0);
    const unitLight = new THREE.Mesh(
      new THREE.BoxGeometry(0.14, 0.08, 0.38),
      new THREE.MeshBasicMaterial({ color: 0x238bff }),
    );
    unitLight.position.set(0.22, 0.66, 0);
    unitGroup.add(unitBody, unitStripe, unitCab, unitLight);
    scene.add(unitGroup);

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
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 8);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 8);
    }

    const tick = () => {
      if (stopped) return;
      const delta = Math.min(0.05, clock.getDelta());
      if (!prefersReducedMotion) elapsed += delta;

      const t = (elapsed * 0.14 + 0.18) % 1;
      primaryCurve.getPointAt(t, _pos);
      primaryCurve.getTangentAt(t, _tan);
      unitGroup.position.copy(_pos);
      _look.copy(_pos).add(_tan);
      unitGroup.lookAt(_look.x, _pos.y, _look.z);
      unitGroup.rotateY(-Math.PI / 2);

      const angle = 0.72 + Math.sin(elapsed * 0.25) * 0.16;
      camera.position.set(Math.cos(angle) * 14.2, 8.6, Math.sin(angle) * 14.2);
      camera.lookAt(0, 0.35, 0);

      const ringScale = 1 + Math.sin(elapsed * 3.0) * 0.12;
      hazardRing.scale.set(ringScale, ringScale, 1);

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
      groundGeo.dispose();
      groundMat.dispose();
      unitBox.dispose();
      blockMat.dispose();
      primaryTube.dispose();
      primaryMat.dispose();
      altTube.dispose();
      altMat.dispose();
      ringGeo.dispose();
      ringMat.dispose();
      incBeaconGeo.dispose();
      hospBaseGeo.dispose();
      hospMat.dispose();
      hospGreen.dispose();
      if (scene.environment) scene.environment.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (fallback) {
    return (
      <div className="w-full h-[360px] rounded-xl overflow-hidden border border-[#2D3139] bg-[#1D2026]">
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
    <div
      ref={mountRef}
      className="w-full h-[360px] lg:h-[420px] rounded-xl overflow-hidden border border-[#2D3139] bg-[#17191D]"
      aria-label="Interactive 3D Digital Twin emergency corridor simulation"
    />
  );
}
