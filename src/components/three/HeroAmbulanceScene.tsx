import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';

const HERO_FALLBACK_IMG = '/src/assets/images/hero_ambulance_studio_1797669271965.jpg';

const _vec3 = new THREE.Vector3();
const _targetPos = new THREE.Vector3();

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

function createSideLiveryTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, 512, 256);

  // Lower emergency red racing band
  ctx.fillStyle = '#E52B32';
  ctx.fillRect(0, 148, 512, 54);
  ctx.fillStyle = '#17191D';
  ctx.fillRect(0, 202, 512, 16);

  // Dynamic chevron stripes
  ctx.fillStyle = '#FFFFFF';
  for (let i = 0; i < 4; i++) {
    const x = 352 + i * 32;
    ctx.beginPath();
    ctx.moveTo(x, 148);
    ctx.lineTo(x + 16, 148);
    ctx.lineTo(x + 28, 175);
    ctx.lineTo(x + 16, 202);
    ctx.lineTo(x, 202);
    ctx.lineTo(x + 12, 175);
    ctx.closePath();
    ctx.fill();
  }

  // Minimal medical cross mark
  ctx.fillStyle = '#E52B32';
  ctx.fillRect(104, 42, 26, 76);
  ctx.fillRect(79, 67, 76, 26);

  // Clean Roboto wordmark
  ctx.fillStyle = '#17191D';
  ctx.font = '700 32px Roboto, sans-serif';
  ctx.fillText('RAPIDRESQ X', 176, 86);
  ctx.fillStyle = '#6B7280';
  ctx.font = '500 14px Roboto, sans-serif';
  ctx.fillText('EMERGENCY RESPONSE UNIT', 178, 110);

  // Unit number
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 26px Roboto, sans-serif';
  ctx.fillText('ALS · 01', 36, 184);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const grad = ctx.createRadialGradient(128, 64, 16, 128, 64, 120);
  grad.addColorStop(0, 'rgba(23,25,29,0.42)');
  grad.addColorStop(0.55, 'rgba(23,25,29,0.18)');
  grad.addColorStop(1, 'rgba(23,25,29,0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 128);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildAmbulanceGroup(maxAniso: number): {
  group: THREE.Group;
  wheels: THREE.Object3D[];
  redLens: THREE.MeshStandardMaterial;
  blueLens: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const wheels: THREE.Object3D[] = [];

  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const paintWhite = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.22,
      metalness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
    }),
  );
  const paintRed = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe52b32,
      roughness: 0.24,
      metalness: 0.16,
      clearcoat: 1.0,
      clearcoatRoughness: 0.1,
    }),
  );
  const graphiteTrim = track(
    new THREE.MeshStandardMaterial({
      color: 0x1d2026,
      roughness: 0.62,
      metalness: 0.25,
    }),
  );
  const alloyMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xcbd0d8,
      roughness: 0.22,
      metalness: 0.88,
    }),
  );
  const tireMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x15171b,
      roughness: 0.88,
      metalness: 0.04,
    }),
  );
  const glassMat = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x162230,
      roughness: 0.06,
      metalness: 0.15,
      clearcoat: 1.0,
      reflectivity: 0.9,
      transparent: true,
      opacity: 0.92,
    }),
  );
  const redLens = track(
    new THREE.MeshStandardMaterial({
      color: 0xe52b32,
      emissive: 0xe52b32,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    }),
  );
  const blueLens = track(
    new THREE.MeshStandardMaterial({
      color: 0x238bff,
      emissive: 0x238bff,
      emissiveIntensity: 1.2,
      roughness: 0.2,
    }),
  );
  const headLightMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf8fbff,
      emissive: 0xdbeafe,
      emissiveIntensity: 1.2,
      roughness: 0.12,
    }),
  );
  const sideTex = track(createSideLiveryTexture(maxAniso));
  const liveryMat = track(
    new THREE.MeshPhysicalMaterial({
      map: sideTex,
      roughness: 0.25,
      metalness: 0.06,
      clearcoat: 0.95,
      clearcoatRoughness: 0.12,
    }),
  );

  // 1. Lower chassis pan
  const chassisGeo = track(new THREE.BoxGeometry(5.1, 0.34, 2.02));
  const chassis = new THREE.Mesh(chassisGeo, graphiteTrim);
  chassis.position.set(0.05, 0.54, 0);
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  group.add(chassis);

  // 2. Sculpted rear medical module (beveled extrusion)
  const boxShape = new THREE.Shape();
  boxShape.moveTo(-2.55, 0.62);
  boxShape.lineTo(0.85, 0.62);
  boxShape.lineTo(0.85, 2.66);
  boxShape.lineTo(-2.45, 2.66);
  boxShape.quadraticCurveTo(-2.55, 2.66, -2.55, 2.52);
  boxShape.closePath();
  const moduleGeo = track(
    new THREE.ExtrudeGeometry(boxShape, {
      depth: 2.02,
      bevelEnabled: true,
      bevelThickness: 0.09,
      bevelSize: 0.07,
      bevelSegments: 4,
    }),
  );
  moduleGeo.translate(0, 0, -1.01);
  const rearModule = new THREE.Mesh(moduleGeo, paintWhite);
  rearModule.castShadow = true;
  rearModule.receiveShadow = true;
  group.add(rearModule);

  // Side livery decal planes with polygonOffset to avoid z-fighting
  const decalMat = track(liveryMat.clone());
  decalMat.polygonOffset = true;
  decalMat.polygonOffsetFactor = -1;
  decalMat.polygonOffsetUnits = -1;
  const decalGeo = track(new THREE.PlaneGeometry(3.26, 1.72));
  const leftDecal = new THREE.Mesh(decalGeo, decalMat);
  leftDecal.position.set(-0.85, 1.62, 1.105);
  group.add(leftDecal);

  const rightDecal = new THREE.Mesh(decalGeo, decalMat);
  rightDecal.rotation.y = Math.PI;
  rightDecal.position.set(-0.85, 1.62, -1.105);
  group.add(rightDecal);

  // Rear red safety stripe & upper spoiler bar
  const rearStripeGeo = track(new THREE.BoxGeometry(0.06, 0.34, 2.1));
  const rearStripe = new THREE.Mesh(rearStripeGeo, paintRed);
  rearStripe.position.set(-2.62, 1.15, 0);
  group.add(rearStripe);

  const rearWindowGeo = track(new THREE.BoxGeometry(0.05, 0.56, 0.62));
  for (const z of [-0.46, 0.46]) {
    const rw = new THREE.Mesh(rearWindowGeo, glassMat);
    rw.position.set(-2.62, 1.88, z);
    group.add(rw);
  }

  // 3. Cab profile with raked hood & windshield (beveled ExtrudeGeometry)
  const cabShape = new THREE.Shape();
  cabShape.moveTo(0.82, 0.62);
  cabShape.lineTo(2.58, 0.62);
  cabShape.quadraticCurveTo(2.74, 0.64, 2.74, 0.92);
  cabShape.lineTo(2.68, 1.32);
  cabShape.quadraticCurveTo(2.46, 1.54, 1.98, 1.62);
  cabShape.lineTo(1.38, 2.38);
  cabShape.lineTo(0.82, 2.58);
  cabShape.closePath();

  const cabGeo = track(
    new THREE.ExtrudeGeometry(cabShape, {
      depth: 1.86,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 4,
    }),
  );
  cabGeo.translate(0, 0, -0.93);
  const cab = new THREE.Mesh(cabGeo, paintWhite);
  cab.castShadow = true;
  cab.receiveShadow = true;
  group.add(cab);

  // Hood red accent band
  const hoodRedGeo = track(new THREE.BoxGeometry(0.76, 0.14, 1.86));
  const hoodRed = new THREE.Mesh(hoodRedGeo, paintRed);
  hoodRed.position.set(2.3, 1.46, 0);
  hoodRed.rotation.z = -0.22;
  group.add(hoodRed);

  // Cab door red stripe
  const doorStripeGeo = track(new THREE.BoxGeometry(1.18, 0.34, 2.04));
  const doorStripe = new THREE.Mesh(doorStripeGeo, paintRed);
  doorStripe.position.set(1.42, 1.09, 0);
  group.add(doorStripe);

  // Raked front windshield
  const wsGeo = track(new THREE.BoxGeometry(0.06, 0.88, 1.64));
  const windshield = new THREE.Mesh(wsGeo, glassMat);
  windshield.position.set(1.74, 1.98, 0);
  windshield.rotation.z = 0.68;
  group.add(windshield);

  // Side cab windows
  const sideWinGeo = track(new THREE.BoxGeometry(0.86, 0.56, 2.04));
  const sideWin = new THREE.Mesh(sideWinGeo, glassMat);
  sideWin.position.set(1.28, 1.85, 0);
  group.add(sideWin);

  // Front graphite bumper + grille + headlights
  const bumperGeo = track(new THREE.BoxGeometry(0.32, 0.42, 2.06));
  const bumper = new THREE.Mesh(bumperGeo, graphiteTrim);
  bumper.position.set(2.68, 0.62, 0);
  bumper.castShadow = true;
  group.add(bumper);

  const grilleGeo = track(new THREE.BoxGeometry(0.08, 0.34, 1.08));
  const grille = new THREE.Mesh(grilleGeo, graphiteTrim);
  grille.position.set(2.77, 1.08, 0);
  group.add(grille);

  const grilleBarGeo = track(new THREE.BoxGeometry(0.09, 0.05, 1.04));
  const grilleBar = new THREE.Mesh(grilleBarGeo, alloyMat);
  grilleBar.position.set(2.775, 1.08, 0);
  group.add(grilleBar);

  const hlGeo = track(new THREE.BoxGeometry(0.1, 0.16, 0.34));
  for (const z of [-0.72, 0.72]) {
    const hl = new THREE.Mesh(hlGeo, headLightMat);
    hl.position.set(2.76, 1.12, z);
    group.add(hl);
  }

  // Rear taillights
  const tlGeo = track(new THREE.BoxGeometry(0.06, 0.38, 0.16));
  for (const z of [-0.88, 0.88]) {
    const tl = new THREE.Mesh(tlGeo, redLens);
    tl.position.set(-2.63, 1.16, z);
    group.add(tl);
  }

  // Roof flush emergency lightbar
  const barBaseGeo = track(new THREE.BoxGeometry(0.32, 0.07, 1.62));
  const barBase = new THREE.Mesh(barBaseGeo, graphiteTrim);
  barBase.position.set(1.06, 2.74, 0);
  group.add(barBase);

  const lensGeo = track(new THREE.BoxGeometry(0.28, 0.1, 0.62));
  const leftLens = new THREE.Mesh(lensGeo, redLens);
  leftLens.position.set(1.06, 2.8, -0.44);
  group.add(leftLens);

  const rightLens = new THREE.Mesh(lensGeo, blueLens);
  rightLens.position.set(1.06, 2.8, 0.44);
  group.add(rightLens);

  // Roof AC pod
  const acGeo = track(new THREE.BoxGeometry(0.88, 0.16, 0.96));
  const acPod = new THREE.Mesh(acGeo, paintWhite);
  acPod.position.set(-0.65, 2.82, 0);
  acPod.castShadow = true;
  group.add(acPod);

  // Rear red roof corner beacon strips
  const cornerBeaconGeo = track(new THREE.BoxGeometry(0.24, 0.11, 0.14));
  for (const z of [-0.94, 0.94]) {
    const cb = new THREE.Mesh(cornerBeaconGeo, redLens);
    cb.position.set(-2.46, 2.76, z);
    group.add(cb);
  }

  // Side mirrors
  const mirrorArmGeo = track(new THREE.BoxGeometry(0.14, 0.08, 0.24));
  const mirrorHeadGeo = track(new THREE.BoxGeometry(0.14, 0.34, 0.12));
  for (const zSign of [-1, 1]) {
    const arm = new THREE.Mesh(mirrorArmGeo, graphiteTrim);
    arm.position.set(1.52, 1.68, zSign * 1.12);
    group.add(arm);
    const head = new THREE.Mesh(mirrorHeadGeo, graphiteTrim);
    head.position.set(1.52, 1.78, zSign * 1.24);
    group.add(head);
  }

  // 4. Four detailed wheel assemblies grounded flush at y = 0 (radius = 0.44)
  const wheelPositions: [number, number][] = [
    [1.76, 0.98],
    [1.76, -0.98],
    [-1.48, 0.98],
    [-1.48, -0.98],
  ];
  const tireGeo = track(new THREE.CylinderGeometry(0.44, 0.44, 0.28, 28));
  tireGeo.rotateX(Math.PI / 2);
  const rimGeo = track(new THREE.CylinderGeometry(0.28, 0.28, 0.3, 18));
  rimGeo.rotateX(Math.PI / 2);
  const hubGeo = track(new THREE.CylinderGeometry(0.11, 0.11, 0.32, 12));
  hubGeo.rotateX(Math.PI / 2);
  const spokeGeo = track(new THREE.BoxGeometry(0.46, 0.055, 0.31));
  const archGeo = track(new THREE.TorusGeometry(0.5, 0.055, 10, 22, Math.PI));

  for (const [wx, wz] of wheelPositions) {
    const arch = new THREE.Mesh(archGeo, graphiteTrim);
    arch.position.set(wx, 0.46, wz > 0 ? wz + 0.08 : wz - 0.08);
    group.add(arch);

    const wGroup = new THREE.Group();
    wGroup.position.set(wx, 0.44, wz);
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    tire.receiveShadow = true;
    wGroup.add(tire);
    wGroup.add(new THREE.Mesh(rimGeo, alloyMat));
    wGroup.add(new THREE.Mesh(hubGeo, graphiteTrim));
    for (let s = 0; s < 3; s++) {
      const spoke = new THREE.Mesh(spokeGeo, graphiteTrim);
      spoke.rotation.z = (s * Math.PI) / 3;
      wGroup.add(spoke);
    }
    group.add(wGroup);
    wheels.push(wGroup);
  }

  // Slight front three-quarter grounding check
  return {
    group,
    wheels,
    redLens,
    blueLens,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

export function HeroAmbulanceScene() {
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
        alpha: true,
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
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(0xf4f5f7, 0);

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 460;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 80);
    camera.position.set(6.4, 2.8, 7.6);
    camera.lookAt(0.1, 1.18, 0);

    // Warm key + cool hemisphere fill + rim light
    const hemi = new THREE.HemisphereLight(0xf3f7ff, 0xd8dce3, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff9f2, 2.1);
    keyLight.position.set(7.5, 11, 6.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.left = -6;
    keyLight.shadow.camera.right = 6;
    keyLight.shadow.camera.top = 6;
    keyLight.shadow.camera.bottom = -6;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xe5efff, 1.0);
    rimLight.position.set(-7, 5, -6);
    scene.add(rimLight);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Subtle studio floor shadow + minimal architectural platform ring
    const floorGeo = new THREE.PlaneGeometry(36, 36);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.16 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const shadowTex = createContactShadowTexture();
    const contactGeo = new THREE.PlaneGeometry(6.8, 3.3);
    const contactMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    });
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = 0.015;
    scene.add(contactPlane);

    // Subtle route visualization behind the ambulance
    const routeCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-4.4, 0.06, -1.6),
      new THREE.Vector3(-1.8, 0.06, -2.5),
      new THREE.Vector3(1.1, 0.06, -1.9),
      new THREE.Vector3(3.6, 0.06, -2.9),
      new THREE.Vector3(5.2, 0.06, -1.3),
    ]);
    const routeGeo = new THREE.TubeGeometry(routeCurve, 64, 0.045, 8, false);
    const routeMat = new THREE.MeshStandardMaterial({
      color: 0xe52b32,
      emissive: 0xe52b32,
      emissiveIntensity: 0.55,
      roughness: 0.3,
    });
    const routeMesh = new THREE.Mesh(routeGeo, routeMat);
    scene.add(routeMesh);

    // Floating route marker pins (incident red + hospital blue)
    const pinGeo = new THREE.CylinderGeometry(0.16, 0.02, 0.42, 16);
    const pinHeadGeo = new THREE.SphereGeometry(0.18, 16, 16);
    const incidentPin = new THREE.Group();
    const incMat = new THREE.MeshStandardMaterial({ color: 0xe52b32, roughness: 0.25 });
    const incStem = new THREE.Mesh(pinGeo, incMat);
    incStem.position.y = 0.25;
    const incHead = new THREE.Mesh(pinHeadGeo, incMat);
    incHead.position.y = 0.56;
    incidentPin.add(incStem, incHead);
    incidentPin.position.set(-4.4, 0.05, -1.6);
    scene.add(incidentPin);

    const hospPin = new THREE.Group();
    const hospMat = new THREE.MeshStandardMaterial({ color: 0x238bff, roughness: 0.25 });
    const hStem = new THREE.Mesh(pinGeo, hospMat);
    hStem.position.y = 0.25;
    const hHead = new THREE.Mesh(pinHeadGeo, hospMat);
    hHead.position.y = 0.56;
    hospPin.add(hStem, hHead);
    hospPin.position.set(5.2, 0.05, -1.3);
    scene.add(hospPin);

    // Traveling signal pulse along route curve
    const pulseGeo = new THREE.SphereGeometry(0.11, 14, 14);
    const pulseMat = new THREE.MeshBasicMaterial({ color: 0x238bff });
    const pulseDot = new THREE.Mesh(pulseGeo, pulseMat);
    scene.add(pulseDot);

    // Composite ambulance hero model
    const amb = buildAmbulanceGroup(maxAniso);
    amb.group.rotation.y = -0.32;
    scene.add(amb.group);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let pointerX = 0;
    let pointerY = 0;
    const onPointerMove = (e: PointerEvent) => {
      const rect = container.getBoundingClientRect();
      pointerX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
      pointerY = ((e.clientY - rect.top) / Math.max(1, rect.height)) * 2 - 1;
    };
    container.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      const w = container.clientWidth || 640;
      const h = container.clientHeight || 460;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(container);

    let frameId = 0;
    let stopped = false;
    const clock = new THREE.Clock();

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

    let elapsedTotal = 0;
    const tick = () => {
      if (stopped) return;
      const delta = Math.min(0.05, clock.getDelta());
      if (!prefersReducedMotion) {
        elapsedTotal += delta;
        const baseYaw = -0.34 + Math.sin(elapsedTotal * 0.42) * 0.14;
        amb.group.rotation.y = THREE.MathUtils.damp(
          amb.group.rotation.y,
          baseYaw + pointerX * 0.18,
          4.5,
          delta,
        );

        _targetPos.set(6.3 + pointerX * 0.45, 2.75 - pointerY * 0.25, 7.6);
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _targetPos.x, 3.2, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _targetPos.y, 3.2, delta);
        camera.lookAt(0.1, 1.18, 0);

        // Subtle roof lightbar alternation
        const flash = Math.sin(elapsedTotal * 6.5) > 0;
        amb.redLens.emissiveIntensity = flash ? 2.1 : 0.45;
        amb.blueLens.emissiveIntensity = flash ? 0.45 : 1.9;

        // Floating markers & route pulse
        incidentPin.position.y = 0.05 + Math.sin(elapsedTotal * 2.2) * 0.08;
        hospPin.position.y = 0.05 + Math.cos(elapsedTotal * 2.0) * 0.08;

        const t = (elapsedTotal * 0.22) % 1;
        routeCurve.getPointAt(t, _vec3);
        pulseDot.position.copy(_vec3);
      } else {
        routeCurve.getPointAt(0.55, _vec3);
        pulseDot.position.copy(_vec3);
      }

      renderer.render(scene, camera);

      if (prefersReducedMotion) return;
      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      stopped = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      ro.disconnect();
      container.removeEventListener('pointermove', onPointerMove);
      amb.dispose();
      floorGeo.dispose();
      floorMat.dispose();
      shadowTex.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      routeGeo.dispose();
      routeMat.dispose();
      pinGeo.dispose();
      pinHeadGeo.dispose();
      incMat.dispose();
      hospMat.dispose();
      pulseGeo.dispose();
      pulseMat.dispose();
      if (scene.environment) scene.environment.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (fallback) {
    return (
      <div className="relative w-full h-full min-h-[340px] rounded-xl overflow-hidden bg-[#F4F5F7] border border-slate-200">
        <img
          src={HERO_FALLBACK_IMG}
          alt="RapidResQ X modern emergency ambulance"
          referrerPolicy="no-referrer"
          className="w-full h-full object-cover"
        />
      </div>
    );
  }

  return (
    <div className="relative w-full h-full min-h-[340px] sm:min-h-[420px] lg:min-h-[480px]">
      <div
        ref={mountRef}
        className="w-full h-full cursor-grab active:cursor-grabbing"
        aria-label="Interactive 3D RapidResQ X emergency ambulance"
      />
    </div>
  );
}
