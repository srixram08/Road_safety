import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js';

const HERO_FALLBACK_IMG = '/src/assets/images/hero_ambulance_studio_1797669271965.jpg';

const WHEEL_RADIUS = 0.41;
const FRONT_AXLE_X = 1.74;
const REAR_AXLE_X = -1.32;
const WHEEL_Z = 0.9;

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

function createSideLiveryTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const w = 1024;
  const h = 512;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = w;
  colorCanvas.height = h;
  const ctx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = w;
  bumpCanvas.height = h;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, w, h);

  // Subtle vertical metallic pearl gradient for natural body curvature & lower AO
  const bodyGrad = ctx.createLinearGradient(0, 0, 0, h);
  bodyGrad.addColorStop(0, '#F3F5F8');
  bodyGrad.addColorStop(0.18, '#ECEFF3');
  bodyGrad.addColorStop(0.68, '#E4E8EE');
  bodyGrad.addColorStop(0.88, '#D6DCE5');
  bodyGrad.addColorStop(1, '#C5CCD6');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, w, h);

  // Subtle upper drip rail highlight & shadow crease
  ctx.fillStyle = 'rgba(255,255,255,0.65)';
  ctx.fillRect(0, 14, w, 4);
  ctx.fillStyle = 'rgba(20,24,32,0.16)';
  ctx.fillRect(0, 18, w, 4);

  // Lower crimson emergency beltline band
  const bandY = 304;
  const bandH = 98;
  const redGrad = ctx.createLinearGradient(0, bandY, 0, bandY + bandH);
  redGrad.addColorStop(0, '#C81E24');
  redGrad.addColorStop(0.5, '#B0171D');
  redGrad.addColorStop(1, '#8C1217');
  ctx.fillStyle = redGrad;
  ctx.fillRect(0, bandY, w, bandH);

  // Thin crisp silver/white pinstripe flanking crimson band
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.fillRect(0, bandY - 5, w, 3);
  ctx.fillRect(0, bandY + bandH + 2, w, 3);

  // Deep graphite lower sill trim stripe
  ctx.fillStyle = '#1D2229';
  ctx.fillRect(0, bandY + bandH + 8, w, 30);

  // Subtle diagonal reflective safety chevrons at rear of band
  for (let i = 0; i < 6; i++) {
    const x = 60 + i * 38;
    ctx.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.92)' : 'rgba(229,231,235,0.8)';
    ctx.beginPath();
    ctx.moveTo(x + 18, bandY + 6);
    ctx.lineTo(x + 34, bandY + 6);
    ctx.lineTo(x + 14, bandY + bandH * 0.5);
    ctx.lineTo(x + 34, bandY + bandH - 6);
    ctx.lineTo(x + 18, bandY + bandH - 6);
    ctx.lineTo(x - 2, bandY + bandH * 0.5);
    ctx.closePath();
    ctx.fill();
  }

  // Subtle recessed dark-blue/graphite emergency accent tick
  ctx.fillStyle = '#1B2430';
  ctx.fillRect(326, bandY, 8, bandH);

  // Star-of-Life inspired geometric medical emblem (crisp, authentic proportion)
  const cx = 196;
  const cy = 166;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = '#1D4ED8';
  for (let a = 0; a < 3; a++) {
    ctx.save();
    ctx.rotate((a * Math.PI) / 3);
    ctx.fillRect(-16, -62, 32, 124);
    ctx.restore();
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(-4, -36, 8, 72);
  ctx.beginPath();
  ctx.arc(0, -14, 11, 0, Math.PI * 2);
  ctx.strokeStyle = '#FFFFFF';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.restore();

  // Sharp crimson emergency cross & wordmark
  ctx.fillStyle = '#B91C1C';
  ctx.fillRect(310, 126, 26, 76);
  ctx.fillRect(285, 151, 76, 26);

  ctx.fillStyle = '#161A20';
  ctx.font = '800 58px Roboto, Inter, sans-serif';
  ctx.fillText('RAPIDRESQ X', 384, 168);

  ctx.fillStyle = '#4B5563';
  ctx.font = '600 21px Roboto, Inter, sans-serif';
  ctx.fillText('ADVANCED LIFE SUPPORT  ·  EMERGENCY MEDICAL UNIT', 386, 200);

  // Unit badge on lower band
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 40px Roboto, Inter, sans-serif';
  ctx.fillText('ALS · 01', 796, bandY + 63);
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '600 18px Roboto, Inter, sans-serif';
  ctx.fillText('DIAL 108', 654, bandY + 56);

  // Realistic vertical body panel seams & recessed compartment doors (color + bump)
  const seams = [264, 520, 770];
  for (const sx of seams) {
    ctx.strokeStyle = 'rgba(20,24,32,0.22)';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(sx, 26);
    ctx.lineTo(sx, h - 18);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(sx + 2.5, 26);
    ctx.lineTo(sx + 2.5, h - 18);
    ctx.stroke();

    bCtx.strokeStyle = '#383838';
    bCtx.lineWidth = 4;
    bCtx.beginPath();
    bCtx.moveTo(sx, 26);
    bCtx.lineTo(sx, h - 18);
    bCtx.stroke();
  }

  // Equipment compartment door outlines with stainless paddle latches
  const compartments = [
    { x: 46, y: 274, w: 190, h: 178 },
    { x: 806, y: 248, w: 168, h: 198 },
  ];
  for (const comp of compartments) {
    ctx.strokeStyle = 'rgba(17,24,39,0.34)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(comp.x, comp.y, comp.w, comp.h);
    ctx.strokeStyle = 'rgba(255,255,255,0.45)';
    ctx.lineWidth = 1.2;
    ctx.strokeRect(comp.x + 2, comp.y + 2, comp.w - 4, comp.h - 4);

    bCtx.strokeStyle = '#2A2A2A';
    bCtx.lineWidth = 4;
    bCtx.strokeRect(comp.x, comp.y, comp.w, comp.h);

    // Chrome recessed paddle latch
    const lx = comp.x + comp.w - 38;
    const ly = comp.y + comp.h * 0.46;
    ctx.fillStyle = '#1E242D';
    ctx.fillRect(lx, ly, 24, 30);
    ctx.fillStyle = '#D4D9E2';
    ctx.fillRect(lx + 4, ly + 4, 16, 22);
    ctx.fillStyle = '#4B5563';
    ctx.fillRect(lx + 6, ly + 12, 12, 8);
    bCtx.fillStyle = '#B8B8B8';
    bCtx.fillRect(lx, ly, 24, 30);

    // Black door hinges
    for (const hy of [comp.y + 34, comp.y + comp.h - 48]) {
      ctx.fillStyle = '#262B33';
      ctx.fillRect(comp.x - 4, hy, 12, 22);
      bCtx.fillStyle = '#C8C8C8';
      bCtx.fillRect(comp.x - 4, hy, 12, 22);
    }
  }

  // Subtle side scene-light bezels along upper roof edge
  for (const lx of [160, 820]) {
    ctx.fillStyle = '#1F242C';
    ctx.fillRect(lx, 42, 92, 24);
    ctx.fillStyle = '#EEF4FF';
    ctx.fillRect(lx + 5, 46, 82, 16);
    bCtx.fillStyle = '#B0B0B0';
    bCtx.fillRect(lx, 42, 92, 24);
  }

  // Amber & red side clearance marker dots
  ctx.fillStyle = '#D97706';
  ctx.fillRect(942, 464, 24, 10);
  ctx.fillStyle = '#DC2626';
  ctx.fillRect(58, 464, 24, 10);

  // Subtle horizontal panel rivets near lower sill
  ctx.fillStyle = 'rgba(23,25,29,0.28)';
  for (let rx = 24; rx < w; rx += 46) {
    ctx.beginPath();
    ctx.arc(rx, 488, 1.8, 0, Math.PI * 2);
    ctx.fill();
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

function createRearLiveryTextures(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const s = 512;
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = s;
  colorCanvas.height = s;
  const ctx = colorCanvas.getContext('2d')!;

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = s;
  bumpCanvas.height = s;
  const bCtx = bumpCanvas.getContext('2d')!;
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, s, s);

  // Pearl white metallic rear doors
  const grad = ctx.createLinearGradient(0, 0, 0, s);
  grad.addColorStop(0, '#F0F3F7');
  grad.addColorStop(0.65, '#E4E8EE');
  grad.addColorStop(1, '#CCD3DD');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, s, s);

  // Bold NFPA-inspired rear reflective red & high-vis yellow chevron apron
  ctx.save();
  ctx.beginPath();
  ctx.rect(18, 292, s - 36, 198);
  ctx.clip();
  ctx.fillStyle = '#B91C1C';
  ctx.fillRect(18, 292, s - 36, 198);
  ctx.fillStyle = '#EAB308';
  const stripeW = 34;
  for (let i = -8; i < 14; i++) {
    // Left angled half
    ctx.beginPath();
    ctx.moveTo(s / 2, 292 + i * stripeW * 1.45);
    ctx.lineTo(s / 2, 292 + i * stripeW * 1.45 + stripeW * 0.72);
    ctx.lineTo(18, 292 + i * stripeW * 1.45 + 210 + stripeW * 0.72);
    ctx.lineTo(18, 292 + i * stripeW * 1.45 + 210);
    ctx.closePath();
    ctx.fill();
    // Right angled half
    ctx.beginPath();
    ctx.moveTo(s / 2, 292 + i * stripeW * 1.45);
    ctx.lineTo(s / 2, 292 + i * stripeW * 1.45 + stripeW * 0.72);
    ctx.lineTo(s - 18, 292 + i * stripeW * 1.45 + 210 + stripeW * 0.72);
    ctx.lineTo(s - 18, 292 + i * stripeW * 1.45 + 210);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();

  // Header safety banner
  ctx.fillStyle = '#1B2028';
  ctx.fillRect(18, 28, s - 36, 54);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '800 32px Roboto, Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('AMBULANCE', s / 2, 66);

  // Small warning & unit badge above chevron
  ctx.fillStyle = '#B91C1C';
  ctx.fillRect(18, 250, s - 36, 36);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 18px Roboto, Inter, sans-serif';
  ctx.fillText('KEEP BACK 30M  ·  UNIT ALS-01', s / 2, 274);
  ctx.textAlign = 'left';

  // Door outer perimeter frame & center weatherstrip seam
  ctx.strokeStyle = 'rgba(17,24,39,0.45)';
  ctx.lineWidth = 4;
  ctx.strokeRect(20, 92, s - 40, s - 106);

  ctx.fillStyle = '#1C2026';
  ctx.fillRect(s / 2 - 4, 92, 8, s - 106);
  bCtx.fillStyle = '#1C1C1C';
  bCtx.fillRect(s / 2 - 5, 92, 10, s - 106);
  bCtx.strokeStyle = '#2C2C2C';
  bCtx.lineWidth = 6;
  bCtx.strokeRect(20, 92, s - 40, s - 106);

  // External door hinges on far left and right edges
  for (const hy of [140, 260, 410]) {
    ctx.fillStyle = '#2A3038';
    ctx.fillRect(10, hy, 18, 26);
    ctx.fillRect(s - 28, hy, 18, 26);
    bCtx.fillStyle = '#D0D0D0';
    bCtx.fillRect(10, hy, 18, 26);
    bCtx.fillRect(s - 28, hy, 18, 26);
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

function createTireTreadTexture(maxAniso: number): THREE.CanvasTexture {
  const w = 256;
  const h = 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#707070';
  ctx.fillRect(0, 0, w, h);

  // Circumferential rain grooves
  ctx.fillStyle = '#1A1A1A';
  for (const x of [58, 102, 154, 198]) {
    ctx.fillRect(x, 0, 12, h);
  }
  // Angled tread sipes
  ctx.strokeStyle = '#242424';
  ctx.lineWidth = 6;
  for (let y = 0; y < h; y += 26) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(58, y + 12);
    ctx.moveTo(114, y + 10);
    ctx.lineTo(154, y + 2);
    ctx.moveTo(210, y + 12);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAniso;
  return tex;
}

function createGrilleMeshTexture(maxAniso: number): {
  map: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
} {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0D0F13';
  ctx.fillRect(0, 0, s, s);

  const b = document.createElement('canvas');
  b.width = s;
  b.height = s;
  const bCtx = b.getContext('2d')!;
  bCtx.fillStyle = '#202020';
  bCtx.fillRect(0, 0, s, s);

  ctx.strokeStyle = '#2D333E';
  ctx.lineWidth = 2.6;
  bCtx.strokeStyle = '#CCCCCC';
  bCtx.lineWidth = 3;

  const stepX = 18;
  const stepY = 14;
  for (let row = -1; row < s / stepY + 2; row++) {
    for (let col = -1; col < s / stepX + 2; col++) {
      const cx = col * stepX + (row % 2 === 0 ? 0 : stepX / 2);
      const cy = row * stepY;
      const drawHex = (g: CanvasRenderingContext2D) => {
        g.beginPath();
        for (let k = 0; k < 6; k++) {
          const ang = (k * Math.PI) / 3 + Math.PI / 6;
          const px = cx + Math.cos(ang) * 7.5;
          const py = cy + Math.sin(ang) * 7.5;
          if (k === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.stroke();
      };
      drawHex(ctx);
      drawHex(bCtx);
    }
  }

  const map = new THREE.CanvasTexture(c);
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(3, 1.5);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const bumpMap = new THREE.CanvasTexture(b);
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.repeat.set(3, 1.5);
  bumpMap.anisotropy = maxAniso;

  return { map, bumpMap };
}

function createLicensePlateTexture(maxAniso: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 68;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#F3F4F6';
  ctx.fillRect(0, 0, 256, 68);
  ctx.fillStyle = '#1D4ED8';
  ctx.fillRect(4, 4, 28, 60);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 13px Roboto, sans-serif';
  ctx.fillText('IND', 7, 50);
  ctx.strokeStyle = '#1F2937';
  ctx.lineWidth = 4;
  ctx.strokeRect(2, 2, 252, 64);
  ctx.fillStyle = '#111827';
  ctx.font = '800 30px Roboto, monospace';
  ctx.fillText('TN 38 G 2401', 42, 46);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createDiamondPlateTexture(maxAniso: number): THREE.CanvasTexture {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#707070';
  ctx.fillRect(0, 0, s, s);
  ctx.fillStyle = '#D6D6D6';
  for (let y = 0; y < s; y += 16) {
    for (let x = 0; x < s; x += 16) {
      ctx.save();
      ctx.translate(x + 8, y + 8);
      ctx.rotate(((x + y) / 16) % 2 === 0 ? Math.PI / 4 : -Math.PI / 4);
      ctx.fillRect(-5, -1.5, 10, 3);
      ctx.restore();
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(8, 2);
  tex.anisotropy = maxAniso;
  return tex;
}

function createContactShadowTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Soft wide underbody ambient occlusion shadow
  const bodyGrad = ctx.createRadialGradient(w / 2, h / 2, 22, w / 2, h / 2, 225);
  bodyGrad.addColorStop(0, 'rgba(15, 20, 28, 0.48)');
  bodyGrad.addColorStop(0.58, 'rgba(15, 20, 28, 0.24)');
  bodyGrad.addColorStop(0.84, 'rgba(15, 20, 28, 0.08)');
  bodyGrad.addColorStop(1, 'rgba(15, 20, 28, 0)');
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(0, 0, w, h);

  // Tight dark tire contact occlusion pads
  const pads: [number, number][] = [
    [w * 0.72, h * 0.23],
    [w * 0.72, h * 0.77],
    [w * 0.28, h * 0.23],
    [w * 0.28, h * 0.77],
  ];
  for (const [px, py] of pads) {
    const g = ctx.createRadialGradient(px, py, 2, px, py, 34);
    g.addColorStop(0, 'rgba(8, 11, 16, 0.65)');
    g.addColorStop(0.6, 'rgba(8, 11, 16, 0.22)');
    g.addColorStop(1, 'rgba(8, 11, 16, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(px, py, 36, 18, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function buildWheelGeometryProfile(): THREE.LatheGeometry {
  // Cross-section revolved around Y-axis; rotated so axle aligns with Z-axis
  // Outer radius = WHEEL_RADIUS (0.41m), width ≈ 0.26m
  const pts: THREE.Vector2[] = [
    new THREE.Vector2(0.245, -0.115),
    new THREE.Vector2(0.28, -0.125),
    new THREE.Vector2(0.34, -0.132), // outer sidewall bulge
    new THREE.Vector2(0.39, -0.122), // shoulder curve
    new THREE.Vector2(0.408, -0.105),
    new THREE.Vector2(0.41, -0.065),
    new THREE.Vector2(0.41, 0.065), // tread crown
    new THREE.Vector2(0.408, 0.105),
    new THREE.Vector2(0.39, 0.122),
    new THREE.Vector2(0.34, 0.132),
    new THREE.Vector2(0.28, 0.125),
    new THREE.Vector2(0.245, 0.115),
    new THREE.Vector2(0.245, -0.115),
  ];
  const geo = new THREE.LatheGeometry(pts, 40);
  geo.rotateX(Math.PI / 2);
  return geo;
}

function buildAmbulanceGroup(maxAniso: number): {
  group: THREE.Group;
  redLights: THREE.MeshStandardMaterial;
  blueLights: THREE.MeshStandardMaterial;
  rearAmber: THREE.MeshStandardMaterial;
  dispose: () => void;
} {
  const group = new THREE.Group();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // --- Shared PBR Automotive Materials ---
  const paintPearl = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xe6ebf0, // controlled pearl white so highlights pop against shaded contours
      roughness: 0.24,
      metalness: 0.14,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 0.95,
    }),
  );

  const paintCrimson = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xb41920,
      roughness: 0.22,
      metalness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.07,
      envMapIntensity: 1.0,
    }),
  );

  const matteCladding = track(
    new THREE.MeshStandardMaterial({
      color: 0x1a1e24,
      roughness: 0.72,
      metalness: 0.12,
    }),
  );

  const underbodyBlack = track(
    new THREE.MeshStandardMaterial({
      color: 0x0c0e12,
      roughness: 0.92,
      metalness: 0.05,
    }),
  );

  const chromeMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xd9dfe8,
      roughness: 0.12,
      metalness: 0.95,
      envMapIntensity: 1.25,
    }),
  );

  const gunmetalRimMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x3a414c,
      roughness: 0.28,
      metalness: 0.85,
      envMapIntensity: 1.1,
    }),
  );

  const brakeDiscMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x8f97a3,
      roughness: 0.36,
      metalness: 0.88,
    }),
  );

  const caliperMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xb91c1c,
      roughness: 0.3,
      metalness: 0.4,
    }),
  );

  const treadTex = track(createTireTreadTexture(maxAniso));
  const tireMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x181b20,
      roughness: 0.88,
      metalness: 0.04,
      bumpMap: treadTex,
      bumpScale: 0.015,
    }),
  );

  const windshieldGlass = track(
    new THREE.MeshPhysicalMaterial({
      color: 0x101822,
      roughness: 0.05,
      metalness: 0.18,
      clearcoat: 1.0,
      clearcoatRoughness: 0.04,
      reflectivity: 1.0,
      transparent: true,
      opacity: 0.82,
      envMapIntensity: 1.4,
    }),
  );

  const mirrorGlassMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xdce4ee,
      roughness: 0.04,
      metalness: 0.98,
    }),
  );

  const clearPolyLens = track(
    new THREE.MeshPhysicalMaterial({
      color: 0xf4f8fc,
      roughness: 0.08,
      metalness: 0.05,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );

  const drlMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xe6f2ff,
      emissiveIntensity: 2.2,
      roughness: 0.15,
    }),
  );

  const projectorMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf8fbff,
      emissive: 0xdceeff,
      emissiveIntensity: 2.6,
      roughness: 0.08,
    }),
  );

  const amberMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xd97706,
      emissiveIntensity: 1.4,
      roughness: 0.2,
    }),
  );

  const redLights = track(
    new THREE.MeshStandardMaterial({
      color: 0xdc2626,
      emissive: 0xef4444,
      emissiveIntensity: 2.0,
      roughness: 0.18,
    }),
  );

  const blueLights = track(
    new THREE.MeshStandardMaterial({
      color: 0x2563eb,
      emissive: 0x3b82f6,
      emissiveIntensity: 1.8,
      roughness: 0.18,
    }),
  );

  const rearAmber = track(
    new THREE.MeshStandardMaterial({
      color: 0xf59e0b,
      emissive: 0xf59e0b,
      emissiveIntensity: 0.85,
      roughness: 0.22,
    }),
  );

  const sideTex = createSideLiveryTextures(maxAniso);
  track(sideTex.map);
  track(sideTex.bumpMap);
  const sideLiveryMat = track(
    new THREE.MeshPhysicalMaterial({
      map: sideTex.map,
      bumpMap: sideTex.bumpMap,
      bumpScale: 0.014,
      roughness: 0.25,
      metalness: 0.1,
      clearcoat: 0.95,
      clearcoatRoughness: 0.07,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const rearTex = createRearLiveryTextures(maxAniso);
  track(rearTex.map);
  track(rearTex.bumpMap);
  const rearLiveryMat = track(
    new THREE.MeshPhysicalMaterial({
      map: rearTex.map,
      bumpMap: rearTex.bumpMap,
      bumpScale: 0.018,
      roughness: 0.25,
      metalness: 0.1,
      clearcoat: 0.95,
      clearcoatRoughness: 0.08,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    }),
  );

  const grilleTex = createGrilleMeshTexture(maxAniso);
  track(grilleTex.map);
  track(grilleTex.bumpMap);
  const grilleMeshMat = track(
    new THREE.MeshStandardMaterial({
      map: grilleTex.map,
      bumpMap: grilleTex.bumpMap,
      bumpScale: 0.02,
      roughness: 0.55,
      metalness: 0.45,
    }),
  );

  const plateTex = track(createLicensePlateTexture(maxAniso));
  const plateMat = track(
    new THREE.MeshStandardMaterial({
      map: plateTex,
      roughness: 0.35,
      metalness: 0.15,
    }),
  );

  const diamondTex = track(createDiamondPlateTexture(maxAniso));
  const diamondMat = track(
    new THREE.MeshStandardMaterial({
      color: 0xc2c8d2,
      bumpMap: diamondTex,
      bumpScale: 0.018,
      roughness: 0.36,
      metalness: 0.85,
    }),
  );

  const skidPlateMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x9ca3af,
      roughness: 0.38,
      metalness: 0.78,
    }),
  );

  // ==========================================================
  // 1. UNDERBODY CHASSIS FLOOR & RECESSED WHEEL-WELL LINERS
  // ==========================================================
  const chassisPan = new THREE.Mesh(
    track(new THREE.BoxGeometry(5.05, 0.26, 1.72)),
    underbodyBlack,
  );
  chassisPan.position.set(0.02, 0.49, 0);
  chassisPan.castShadow = true;
  chassisPan.receiveShadow = true;
  group.add(chassisPan);

  // Differential axle beams connecting left/right wheels underneath
  const axleGeo = track(new THREE.CylinderGeometry(0.055, 0.055, 1.74, 12));
  axleGeo.rotateX(Math.PI / 2);
  for (const ax of [FRONT_AXLE_X, REAR_AXLE_X]) {
    const axle = new THREE.Mesh(axleGeo, underbodyBlack);
    axle.position.set(ax, WHEEL_RADIUS, 0);
    group.add(axle);
  }

  // Deep dark cylindrical wheel-well cavities so no white paint ever shows behind tires
  const linerOuterGeo = track(
    new THREE.CylinderGeometry(0.485, 0.485, 0.34, 24, 1, true, Math.PI / 2, Math.PI),
  );
  linerOuterGeo.rotateX(Math.PI / 2);
  const linerMat = track(
    new THREE.MeshStandardMaterial({
      color: 0x0b0d11,
      roughness: 0.94,
      metalness: 0.02,
      side: THREE.DoubleSide,
    }),
  );
  const wellBackGeo = track(new THREE.CircleGeometry(0.48, 24, 0, Math.PI));
  const archFlareGeo = track(new THREE.TorusGeometry(0.495, 0.048, 12, 28, Math.PI));

  for (const [wx, wzSign] of [
    [FRONT_AXLE_X, 1],
    [FRONT_AXLE_X, -1],
    [REAR_AXLE_X, 1],
    [REAR_AXLE_X, -1],
  ] as [number, number][]) {
    const wz = wzSign * WHEEL_Z;
    // Matte dark inner backplate
    const back = new THREE.Mesh(wellBackGeo, underbodyBlack);
    back.position.set(wx, WHEEL_RADIUS + 0.01, wzSign * 0.74);
    back.rotation.y = wzSign > 0 ? 0 : Math.PI;
    group.add(back);

    // Matte dark curved upper arch tunnel liner
    const liner = new THREE.Mesh(linerOuterGeo, linerMat);
    liner.position.set(wx, WHEEL_RADIUS + 0.01, wz - wzSign * 0.03);
    group.add(liner);

    // Sculpted matte-graphite fender flare wrapping upper half of wheel well
    const flare = new THREE.Mesh(archFlareGeo, matteCladding);
    flare.position.set(wx, WHEEL_RADIUS + 0.02, wz + wzSign * 0.085);
    flare.castShadow = true;
    group.add(flare);
  }

  // ==========================================================
  // 2. HIGH-CUBE REAR MEDICAL MODULE (with beveled stamping)
  // ==========================================================
  const modShape = new THREE.Shape();
  modShape.moveTo(-2.54, 0.6);
  modShape.lineTo(0.88, 0.6);
  modShape.lineTo(0.88, 2.58);
  modShape.quadraticCurveTo(0.88, 2.68, 0.76, 2.68);
  modShape.lineTo(-2.42, 2.68);
  modShape.quadraticCurveTo(-2.54, 2.68, -2.54, 2.56);
  modShape.closePath();

  const modGeo = track(
    new THREE.ExtrudeGeometry(modShape, {
      depth: 2.0,
      bevelEnabled: true,
      bevelThickness: 0.075,
      bevelSize: 0.065,
      bevelSegments: 5,
    }),
  );
  modGeo.translate(0, 0, -1.0);
  const rearModule = new THREE.Mesh(modGeo, paintPearl);
  rearModule.castShadow = true;
  rearModule.receiveShadow = true;
  group.add(rearModule);

  // Subtle dark pass-through rubber collar between cab & medical box
  const collar = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.14, 1.98, 1.98)),
    matteCladding,
  );
  collar.position.set(0.88, 1.63, 0);
  group.add(collar);

  // High-res side livery panels (flush on left & right walls)
  const sidePanelGeo = track(new THREE.PlaneGeometry(3.32, 1.9));
  const leftLivery = new THREE.Mesh(sidePanelGeo, sideLiveryMat);
  leftLivery.position.set(-0.83, 1.62, 1.076);
  group.add(leftLivery);

  const rightLivery = new THREE.Mesh(sidePanelGeo, sideLiveryMat);
  rightLivery.rotation.y = Math.PI;
  rightLivery.position.set(-0.83, 1.62, -1.076);
  group.add(rightLivery);

  // Extruded aluminum side rub rails / protective molding bars
  const rubRailGeo = track(new THREE.BoxGeometry(3.26, 0.055, 0.032));
  for (const zSign of [-1, 1]) {
    const rail = new THREE.Mesh(rubRailGeo, matteCladding);
    rail.position.set(-0.83, 0.62, zSign * 1.08);
    group.add(rail);
  }

  // Rear high-res double doors panel
  const rearPanel = new THREE.Mesh(
    track(new THREE.PlaneGeometry(1.94, 1.92)),
    rearLiveryMat,
  );
  rearPanel.rotation.y = -Math.PI / 2;
  rearPanel.position.set(-2.616, 1.63, 0);
  group.add(rearPanel);

  // Twin dark-framed rear door windows
  const rearFrameGeo = track(new THREE.BoxGeometry(0.035, 0.56, 0.58));
  const rearGlassGeo = track(new THREE.BoxGeometry(0.042, 0.48, 0.5));
  for (const wz of [-0.45, 0.45]) {
    const frame = new THREE.Mesh(rearFrameGeo, matteCladding);
    frame.position.set(-2.612, 1.94, wz);
    group.add(frame);
    const rg = new THREE.Mesh(rearGlassGeo, windshieldGlass);
    rg.position.set(-2.618, 1.94, wz);
    group.add(rg);
  }

  // Brushed stainless rear vertical grab handles
  const rearHandleGeo = track(new THREE.CylinderGeometry(0.014, 0.014, 0.42, 10));
  for (const hz of [-0.14, 0.14]) {
    const handle = new THREE.Mesh(rearHandleGeo, chromeMat);
    handle.position.set(-2.645, 1.48, hz);
    group.add(handle);
  }

  // Rear vertical smoked taillight clusters (red brake + amber turn + white reverse)
  const tailHousingGeo = track(new THREE.BoxGeometry(0.055, 0.52, 0.13));
  const tailRedGeo = track(new THREE.BoxGeometry(0.064, 0.24, 0.095));
  const tailAmbGeo = track(new THREE.BoxGeometry(0.064, 0.11, 0.095));
  const tailRevGeo = track(new THREE.BoxGeometry(0.064, 0.08, 0.095));
  for (const zSign of [-1, 1]) {
    const z = zSign * 0.92;
    const housing = new THREE.Mesh(tailHousingGeo, underbodyBlack);
    housing.position.set(-2.61, 1.18, z);
    group.add(housing);
    const tRed = new THREE.Mesh(tailRedGeo, redLights);
    tRed.position.set(-2.615, 1.29, z);
    group.add(tRed);
    const tAmb = new THREE.Mesh(tailAmbGeo, amberMat);
    tAmb.position.set(-2.615, 1.1, z);
    group.add(tAmb);
    const tRev = new THREE.Mesh(tailRevGeo, drlMat);
    tRev.position.set(-2.615, 0.99, z);
    group.add(tRev);
  }

  // Rear diamond-plate step bumper + rubber bumperettes + rear license plate
  const rearStepBase = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.32, 0.14, 2.08)),
    matteCladding,
  );
  rearStepBase.position.set(-2.66, 0.53, 0);
  rearStepBase.castShadow = true;
  group.add(rearStepBase);

  const rearStepTop = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.28, 0.025, 1.98)),
    diamondMat,
  );
  rearStepTop.position.set(-2.68, 0.605, 0);
  group.add(rearStepTop);

  const rearPlate = new THREE.Mesh(
    track(new THREE.PlaneGeometry(0.46, 0.125)),
    plateMat,
  );
  rearPlate.rotation.y = -Math.PI / 2;
  rearPlate.position.set(-2.825, 0.53, 0);
  group.add(rearPlate);

  // Rear upper high-mount reverse camera pod & strobe bar
  const camPod = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.11, 0.075, 0.12)),
    matteCladding,
  );
  camPod.position.set(-2.61, 2.71, 0);
  group.add(camPod);

  const rearBarHousing = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.08, 0.08, 1.1)),
    matteCladding,
  );
  rearBarHousing.position.set(-2.59, 2.66, 0);
  group.add(rearBarHousing);

  const rearBarGlowGeo = track(new THREE.BoxGeometry(0.086, 0.048, 0.42));
  const rearBarL = new THREE.Mesh(rearBarGlowGeo, redLights);
  rearBarL.position.set(-2.595, 2.66, -0.3);
  group.add(rearBarL);
  const rearBarR = new THREE.Mesh(rearBarGlowGeo, rearAmber);
  rearBarR.position.set(-2.595, 2.66, 0.3);
  group.add(rearBarR);

  // Subtle stainless exhaust pipe tip under rear left corner
  const exhaustGeo = track(new THREE.CylinderGeometry(0.036, 0.036, 0.34, 12));
  exhaustGeo.rotateZ(Math.PI / 2);
  const exhaust = new THREE.Mesh(exhaustGeo, chromeMat);
  exhaust.position.set(-2.48, 0.39, -0.68);
  group.add(exhaust);

  // Black rubber mudflaps behind rear wheels
  const flapGeo = track(new THREE.BoxGeometry(0.032, 0.28, 0.28));
  for (const zSign of [-1, 1]) {
    const flap = new THREE.Mesh(flapGeo, underbodyBlack);
    flap.position.set(REAR_AXLE_X - 0.48, 0.34, zSign * WHEEL_Z);
    group.add(flap);
  }

  // Side cab boarding steps between front wheel arch and rear box
  const stepBoardGeo = track(new THREE.BoxGeometry(0.95, 0.055, 0.16));
  for (const zSign of [-1, 1]) {
    const board = new THREE.Mesh(stepBoardGeo, diamondMat);
    board.position.set(1.18, 0.38, zSign * 0.96);
    board.castShadow = true;
    group.add(board);
    const bracket = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.95, 0.08, 0.1)),
      matteCladding,
    );
    bracket.position.set(1.18, 0.42, zSign * 0.9);
    group.add(bracket);
  }

  // ==========================================================
  // 3. SCULPTED MODERN CAB (Sprinter / Type-I proportions)
  // ==========================================================
  const cabShape = new THREE.Shape();
  cabShape.moveTo(0.86, 0.56);
  cabShape.lineTo(2.62, 0.56);
  cabShape.quadraticCurveTo(2.74, 0.62, 2.75, 0.96);
  cabShape.lineTo(2.71, 1.32);
  cabShape.quadraticCurveTo(2.64, 1.48, 2.38, 1.54);
  cabShape.lineTo(2.02, 1.6); // hood cowl base
  cabShape.lineTo(1.36, 2.38); // raked windshield header
  cabShape.quadraticCurveTo(1.24, 2.49, 1.06, 2.5); // subtle rounded roof cap
  cabShape.lineTo(0.86, 2.5);
  cabShape.closePath();

  const cabGeo = track(
    new THREE.ExtrudeGeometry(cabShape, {
      depth: 1.78,
      bevelEnabled: true,
      bevelThickness: 0.08,
      bevelSize: 0.06,
      bevelSegments: 5,
    }),
  );
  cabGeo.translate(0, 0, -0.89);
  const cabMesh = new THREE.Mesh(cabGeo, paintPearl);
  cabMesh.castShadow = true;
  cabMesh.receiveShadow = true;
  group.add(cabMesh);

  // Subtle sculpted hood center ridge bulge (sits flush above beveled hood face)
  const hoodBulge = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.62, 0.028, 0.74)),
    paintPearl,
  );
  hoodBulge.position.set(2.3, 1.622, 0);
  hoodBulge.rotation.z = -0.165;
  group.add(hoodBulge);

  // Flush crimson racing hood stripe wrapping seamlessly along hood surface
  const hoodStripe = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.64, 0.014, 1.56)),
    paintCrimson,
  );
  hoodStripe.position.set(2.31, 1.638, 0);
  hoodStripe.rotation.z = -0.165;
  group.add(hoodStripe);

  // Flush left & right cab door crimson continuity stripes
  const doorStripeGeo = track(new THREE.BoxGeometry(1.16, 0.28, 0.02));
  for (const zSign of [-1, 1]) {
    const ds = new THREE.Mesh(doorStripeGeo, paintCrimson);
    ds.position.set(1.48, 1.08, zSign * 0.968);
    group.add(ds);

    const doorPin = new THREE.Mesh(
      track(new THREE.BoxGeometry(1.16, 0.016, 0.022)),
      paintPearl,
    );
    doorPin.position.set(1.48, 1.23, zSign * 0.969);
    group.add(doorPin);

    // Lower graphite sill strip continuation
    const sill = new THREE.Mesh(
      track(new THREE.BoxGeometry(1.16, 0.08, 0.022)),
      matteCladding,
    );
    sill.position.set(1.48, 0.89, zSign * 0.968);
    group.add(sill);
  }

  // --- Dark Cab Interior Depth Silhouette (behind laminated glass) ---
  const dash = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.55, 0.36, 1.44)),
    underbodyBlack,
  );
  dash.position.set(1.66, 1.62, 0);
  group.add(dash);

  const steeringWheel = new THREE.Mesh(
    track(new THREE.TorusGeometry(0.14, 0.02, 8, 20)),
    matteCladding,
  );
  steeringWheel.position.set(1.42, 1.72, 0.38);
  steeringWheel.rotation.y = Math.PI / 2;
  steeringWheel.rotation.x = 0.22;
  group.add(steeringWheel);

  for (const sz of [-0.38, 0.38]) {
    const seat = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.18, 0.56, 0.38)),
      matteCladding,
    );
    seat.position.set(1.06, 1.78, sz);
    group.add(seat);
  }

  // --- Flush Raked Laminated Front Windshield (NO clipping bars!) ---
  const wsGroup = new THREE.Group();
  const xBot = 2.02;
  const yBot = 1.6;
  const xTop = 1.36;
  const yTop = 2.38;
  const wsMidX = (xBot + xTop) / 2;
  const wsMidY = (yBot + yTop) / 2;
  const wsLen = Math.hypot(xTop - xBot, yTop - yBot);
  // Outward normal angle from vertical plane (+X faces forward-up)
  const wsPitch = Math.atan2(xBot - xTop, yTop - yBot);

  wsGroup.position.set(wsMidX + 0.056, wsMidY + 0.048, 0);
  wsGroup.rotation.z = wsPitch;

  // Matte-black molded rubber gasket surround + opaque dark interior recess
  const wsFrame = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.036, wsLen - 0.01, 1.66)),
    matteCladding,
  );
  wsGroup.add(wsFrame);

  const wsBacking = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.022, wsLen - 0.12, 1.54)),
    underbodyBlack,
  );
  wsBacking.position.x = 0.004;
  wsGroup.add(wsBacking);

  // Laminated solar-tinted curved-look windshield glass
  const wsGlass = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.022, wsLen - 0.12, 1.54)),
    windshieldGlass,
  );
  wsGlass.position.x = 0.016;
  wsGroup.add(wsGlass);

  // Subtle lower cowl vent panel
  const cowlVent = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.044, 0.09, 1.62)),
    underbodyBlack,
  );
  cowlVent.position.set(0.006, -wsLen / 2 + 0.045, 0);
  wsGroup.add(cowlVent);

  // Twin articulated black windshield wipers resting flush on lower glass
  for (const wz of [-0.36, 0.34]) {
    const wiperArm = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.018, 0.022, 0.44)),
      underbodyBlack,
    );
    wiperArm.position.set(0.034, -wsLen / 2 + 0.14, wz);
    wiperArm.rotation.x = 0.14;
    wsGroup.add(wiperArm);
  }
  group.add(wsGroup);

  // --- Flush Left & Right Trapezoidal Side Cab Windows (ZERO windshield overlap!) ---
  const sideWinShape = new THREE.Shape();
  sideWinShape.moveTo(1.01, 1.58);
  sideWinShape.lineTo(1.88, 1.58);
  sideWinShape.lineTo(1.36, 2.26);
  sideWinShape.lineTo(1.01, 2.26);
  sideWinShape.closePath();

  const sideWinFrameShape = new THREE.Shape();
  sideWinFrameShape.moveTo(0.96, 1.54);
  sideWinFrameShape.lineTo(1.94, 1.54);
  sideWinFrameShape.lineTo(1.39, 2.31);
  sideWinFrameShape.lineTo(0.96, 2.31);
  sideWinFrameShape.closePath();

  const sideFrameGeo = track(
    new THREE.ExtrudeGeometry(sideWinFrameShape, { depth: 0.024, bevelEnabled: false }),
  );
  const sideGlassGeo = track(
    new THREE.ExtrudeGeometry(sideWinShape, { depth: 0.03, bevelEnabled: false }),
  );

  for (const zSign of [-1, 1]) {
    const sf = new THREE.Mesh(sideFrameGeo, matteCladding);
    sf.position.z = zSign > 0 ? 0.955 : -0.979;
    group.add(sf);
    const sg = new THREE.Mesh(sideGlassGeo, windshieldGlass);
    sg.position.z = zSign > 0 ? 0.956 : -0.986;
    group.add(sg);

    // Sculpted door pull handle & keyhole button
    const handle = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.18, 0.048, 0.042)),
      matteCladding,
    );
    handle.position.set(1.12, 1.38, zSign * 0.985);
    group.add(handle);

    const keyhole = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.014, 0.014, 0.044, 10)),
      chromeMat,
    );
    keyhole.rotation.x = Math.PI / 2;
    keyhole.position.set(1.05, 1.38, zSign * 0.985);
    group.add(keyhole);

    // Dual-arm sculpted towing side mirrors with glass face & amber indicator
    const armTop = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.075, 0.036, 0.24)),
      matteCladding,
    );
    armTop.position.set(1.68, 1.84, zSign * 1.07);
    group.add(armTop);
    const armBot = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.075, 0.036, 0.24)),
      matteCladding,
    );
    armBot.position.set(1.68, 1.62, zSign * 1.07);
    group.add(armBot);

    const mirrorHousing = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.13, 0.38, 0.14)),
      matteCladding,
    );
    mirrorHousing.position.set(1.68, 1.74, zSign * 1.2);
    mirrorHousing.castShadow = true;
    group.add(mirrorHousing);

    const mirrorFace = new THREE.Mesh(
      track(new THREE.PlaneGeometry(0.11, 0.32)),
      mirrorGlassMat,
    );
    mirrorFace.rotation.y = -Math.PI / 2;
    mirrorFace.position.set(1.613, 1.74, zSign * 1.2);
    group.add(mirrorFace);

    const mirrorSignal = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.045, 0.032, 0.025)),
      amberMat,
    );
    mirrorSignal.position.set(1.725, 1.74, zSign * 1.265);
    group.add(mirrorSignal);
  }

  // ==========================================================
  // 4. FRONT FASCIA: HONEYCOMB GRILLE, PROJECTOR HEADLIGHTS & SCULPTED BUMPER
  // ==========================================================
  // Upper recessed honeycomb grille opening
  const grilleSurround = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.08, 0.38, 1.04)),
    matteCladding,
  );
  grilleSurround.position.set(2.77, 1.15, 0);
  group.add(grilleSurround);

  const grilleCore = new THREE.Mesh(
    track(new THREE.PlaneGeometry(0.96, 0.31)),
    grilleMeshMat,
  );
  grilleCore.rotation.y = Math.PI / 2;
  grilleCore.position.set(2.812, 1.15, 0);
  group.add(grilleCore);

  // Twin horizontal satin-chrome grille louvers
  for (const gy of [1.21, 1.09]) {
    const slat = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.04, 0.036, 0.94)),
      chromeMat,
    );
    slat.position.set(2.805, gy, 0);
    group.add(slat);
  }

  // Central RX emblem badge framed in chrome
  const badgeOuter = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.095, 0.095, 0.045, 24)),
    chromeMat,
  );
  badgeOuter.rotation.z = Math.PI / 2;
  badgeOuter.position.set(2.815, 1.15, 0);
  group.add(badgeOuter);

  const badgeInner = new THREE.Mesh(
    track(new THREE.CylinderGeometry(0.072, 0.072, 0.052, 24)),
    paintCrimson,
  );
  badgeInner.rotation.z = Math.PI / 2;
  badgeInner.position.set(2.817, 1.15, 0);
  group.add(badgeInner);

  // Stealth red/blue grille emergency strobe pods
  const grillePodGeo = track(new THREE.BoxGeometry(0.036, 0.055, 0.14));
  const gpLeft = new THREE.Mesh(grillePodGeo, redLights);
  gpLeft.position.set(2.82, 1.15, -0.32);
  group.add(gpLeft);
  const gpRight = new THREE.Mesh(grillePodGeo, blueLights);
  gpRight.position.set(2.82, 1.15, 0.32);
  group.add(gpRight);

  // Smoked-housing LED projector headlights with DRL signature & amber corners
  for (const zSign of [-1, 1]) {
    const hz = zSign * 0.72;
    const housing = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.11, 0.23, 0.36)),
      underbodyBlack,
    );
    housing.position.set(2.76, 1.19, hz);
    group.add(housing);

    // Clear outer headlight lens cover
    const lens = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.02, 0.21, 0.34)),
      clearPolyLens,
    );
    lens.position.set(2.822, 1.19, hz);
    lens.renderOrder = 2;
    group.add(lens);

    // Dual chrome projector rings + glowing LED optics
    for (const pz of [-0.08, 0.07]) {
      const ring = new THREE.Mesh(
        track(new THREE.TorusGeometry(0.044, 0.011, 10, 18)),
        chromeMat,
      );
      ring.rotation.y = Math.PI / 2;
      ring.position.set(2.796, 1.2, hz + pz * zSign);
      group.add(ring);

      const core = new THREE.Mesh(
        track(new THREE.SphereGeometry(0.036, 12, 12)),
        projectorMat,
      );
      core.scale.set(0.45, 1, 1);
      core.position.set(2.798, 1.2, hz + pz * zSign);
      group.add(core);
    }

    // Inverted-L crisp white DRL signature bar
    const drlHoriz = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.025, 0.022, 0.28)),
      drlMat,
    );
    drlHoriz.position.set(2.804, 1.115, hz);
    group.add(drlHoriz);

    // Corner amber turn indicator
    const turn = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.03, 0.085, 0.055)),
      amberMat,
    );
    turn.position.set(2.798, 1.19, hz + zSign * 0.14);
    group.add(turn);
  }

  // Sculpted beveled multi-part front bumper (wraps smoothly around corners)
  const bumperShape = new THREE.Shape();
  bumperShape.moveTo(-0.94, 0.0);
  bumperShape.quadraticCurveTo(-1.02, 0.0, -1.02, 0.18);
  bumperShape.lineTo(-1.02, 0.34);
  bumperShape.lineTo(1.02, 0.34);
  bumperShape.lineTo(1.02, 0.18);
  bumperShape.quadraticCurveTo(1.02, 0.0, 0.94, 0.0);
  bumperShape.closePath();

  const bumperGeo = track(
    new THREE.ExtrudeGeometry(bumperShape, {
      depth: 0.34,
      bevelEnabled: true,
      bevelThickness: 0.05,
      bevelSize: 0.035,
      bevelSegments: 4,
    }),
  );
  bumperGeo.rotateY(Math.PI / 2);
  const frontBumper = new THREE.Mesh(bumperGeo, matteCladding);
  frontBumper.position.set(2.51, 0.41, 0);
  frontBumper.castShadow = true;
  frontBumper.receiveShadow = true;
  group.add(frontBumper);

  // Lower central honeycomb air intake & brushed metallic skid plate
  const lowerIntake = new THREE.Mesh(
    track(new THREE.PlaneGeometry(1.06, 0.16)),
    grilleMeshMat,
  );
  lowerIntake.rotation.y = Math.PI / 2;
  lowerIntake.position.set(2.904, 0.56, 0);
  group.add(lowerIntake);

  const skidPlate = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.18, 0.08, 1.02)),
    skidPlateMat,
  );
  skidPlate.position.set(2.845, 0.43, 0);
  skidPlate.rotation.z = 0.25;
  group.add(skidPlate);

  // Recessed fog lights & twin red recovery tow-hook caps
  for (const zSign of [-1, 1]) {
    const fBezel = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.068, 0.068, 0.04, 16)),
      underbodyBlack,
    );
    fBezel.rotation.z = Math.PI / 2;
    fBezel.position.set(2.895, 0.58, zSign * 0.72);
    group.add(fBezel);

    const fBulb = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.044, 0.044, 0.046, 16)),
      drlMat,
    );
    fBulb.rotation.z = Math.PI / 2;
    fBulb.position.set(2.902, 0.58, zSign * 0.72);
    group.add(fBulb);

    const towCap = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.032, 0.044, 0.068)),
      paintCrimson,
    );
    towCap.position.set(2.905, 0.7, zSign * 0.62);
    group.add(towCap);
  }

  // Front commercial license plate
  const frontPlate = new THREE.Mesh(
    track(new THREE.PlaneGeometry(0.5, 0.135)),
    plateMat,
  );
  frontPlate.rotation.y = Math.PI / 2;
  frontPlate.position.set(2.912, 0.73, 0);
  group.add(frontPlate);

  // ==========================================================
  // 5. ROOF HARDWARE: CLEAR-HOUSING LED LIGHTBAR, HVAC & ANTENNAS
  // ==========================================================
  const lightbarGroup = new THREE.Group();
  lightbarGroup.position.set(0.76, 2.81, 0);

  // Extruded aluminum mounting feet
  for (const fz of [-0.62, 0.62]) {
    const foot = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.24, 0.09, 0.14)),
      matteCladding,
    );
    foot.position.set(0, -0.04, fz);
    lightbarGroup.add(foot);
  }

  // Lightbar base tray
  const barTray = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.32, 0.045, 1.66)),
    matteCladding,
  );
  lightbarGroup.add(barTray);

  // Internal chrome parabolic divider pods + glowing alternating LED arrays
  const ledPodGeo = track(new THREE.BoxGeometry(0.18, 0.078, 0.24));
  const dividerGeo = track(new THREE.BoxGeometry(0.22, 0.088, 0.03));
  for (const idx of [-2, -1, 0, 1, 2]) {
    const z = idx * 0.3;
    const mat = idx < 0 ? redLights : idx > 0 ? blueLights : drlMat;
    const pod = new THREE.Mesh(ledPodGeo, mat);
    pod.position.set(0, 0.055, z);
    lightbarGroup.add(pod);

    if (idx < 2) {
      const div = new THREE.Mesh(dividerGeo, chromeMat);
      div.position.set(0, 0.055, z + 0.15);
      lightbarGroup.add(div);
    }
  }

  // Sleek curved clear polycarbonate outer lightbar dome
  const domeGeo = track(new THREE.BoxGeometry(0.34, 0.115, 1.7));
  const dome = new THREE.Mesh(domeGeo, clearPolyLens);
  dome.position.set(0, 0.06, 0);
  dome.renderOrder = 2;
  lightbarGroup.add(dome);
  group.add(lightbarGroup);

  // Sculpted aerodynamic rear HVAC / medical AC shroud
  const hvacShape = new THREE.Shape();
  hvacShape.moveTo(-0.58, 0);
  hvacShape.lineTo(0.58, 0);
  hvacShape.quadraticCurveTo(0.54, 0.16, 0.34, 0.19);
  hvacShape.lineTo(-0.34, 0.19);
  hvacShape.quadraticCurveTo(-0.54, 0.16, -0.58, 0);
  const hvacGeo = track(
    new THREE.ExtrudeGeometry(hvacShape, {
      depth: 0.94,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 3,
    }),
  );
  hvacGeo.translate(0, 0, -0.47);
  const hvac = new THREE.Mesh(hvacGeo, paintPearl);
  hvac.position.set(-0.92, 2.75, 0);
  hvac.castShadow = true;
  group.add(hvac);

  // Dark cooling louver vent inset on HVAC rear/top
  const hvacVent = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.46, 0.03, 0.56)),
    grilleMeshMat,
  );
  hvacVent.position.set(-0.92, 2.97, 0);
  group.add(hvacVent);

  // Roof corner red clearance beacons
  const beaconGeo = track(new THREE.BoxGeometry(0.18, 0.075, 0.1));
  for (const zSign of [-1, 1]) {
    const rb = new THREE.Mesh(beaconGeo, redLights);
    rb.position.set(-2.42, 2.78, zSign * 0.94);
    group.add(rb);
  }

  // Twin slim VHF/LTE whip antennas + shark-fin GPS puck
  const whipGeo = track(new THREE.CylinderGeometry(0.005, 0.01, 0.56, 8));
  for (const [ax, az] of [
    [-0.1, -0.62],
    [-0.25, 0.62],
  ] as [number, number][]) {
    const base = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.025, 0.035, 0.035, 10)),
      matteCladding,
    );
    base.position.set(ax, 2.76, az);
    group.add(base);

    const whip = new THREE.Mesh(whipGeo, underbodyBlack);
    whip.position.set(ax - 0.05, 3.04, az);
    whip.rotation.z = 0.18;
    group.add(whip);
  }

  const sharkFin = new THREE.Mesh(
    track(new THREE.BoxGeometry(0.18, 0.08, 0.07)),
    matteCladding,
  );
  sharkFin.position.set(0.18, 2.78, 0);
  group.add(sharkFin);

  // ==========================================================
  // 6. PHOTOREALISTIC WHEELS: PROFILED TIRES, 5-TWIN-SPOKE RIMS & BRAKES
  // ==========================================================
  const tireGeo = track(buildWheelGeometryProfile());
  const barrelOuterGeo = track(new THREE.CylinderGeometry(0.255, 0.255, 0.22, 32, 1, true));
  barrelOuterGeo.rotateX(Math.PI / 2);
  const rimLipGeo = track(new THREE.TorusGeometry(0.252, 0.016, 10, 32));
  const innerDishGeo = track(new THREE.CylinderGeometry(0.22, 0.24, 0.05, 28));
  innerDishGeo.rotateX(Math.PI / 2);
  const rotorGeo = track(new THREE.CylinderGeometry(0.185, 0.185, 0.026, 24));
  rotorGeo.rotateX(Math.PI / 2);
  const caliperGeo = track(new THREE.BoxGeometry(0.075, 0.145, 0.075));
  const hubCapGeo = track(new THREE.CylinderGeometry(0.058, 0.064, 0.055, 20));
  hubCapGeo.rotateX(Math.PI / 2);
  const lugGeo = track(new THREE.CylinderGeometry(0.011, 0.011, 0.04, 8));
  lugGeo.rotateX(Math.PI / 2);
  const spokeGeo = track(new THREE.BoxGeometry(0.026, 0.21, 0.032));

  for (const [wx, zSign] of [
    [FRONT_AXLE_X, 1],
    [FRONT_AXLE_X, -1],
    [REAR_AXLE_X, 1],
    [REAR_AXLE_X, -1],
  ] as [number, number][]) {
    const wGroup = new THREE.Group();
    wGroup.position.set(wx, WHEEL_RADIUS, zSign * WHEEL_Z);

    // Molded profiled rubber tire with tread bump map
    const tire = new THREE.Mesh(tireGeo, tireMat);
    tire.castShadow = true;
    tire.receiveShadow = true;
    wGroup.add(tire);

    // Machined rim barrel + outer lip ring
    const barrel = new THREE.Mesh(barrelOuterGeo, gunmetalRimMat);
    wGroup.add(barrel);

    const lip = new THREE.Mesh(rimLipGeo, chromeMat);
    lip.position.z = zSign * 0.11;
    wGroup.add(lip);

    // Recessed brake rotor disc & crimson brake caliper visible behind spokes
    const rotor = new THREE.Mesh(rotorGeo, brakeDiscMat);
    rotor.position.z = zSign * 0.025;
    wGroup.add(rotor);

    const caliper = new THREE.Mesh(caliperGeo, caliperMat);
    caliper.position.set(-0.145, 0.035, zSign * 0.042);
    wGroup.add(caliper);

    // Deep concave rim center backing (stops light bleed)
    const dish = new THREE.Mesh(innerDishGeo, underbodyBlack);
    dish.position.z = -zSign * 0.02;
    wGroup.add(dish);

    // Concave 5-twin-spoke alloy wheel design
    for (let s = 0; s < 5; s++) {
      const baseAngle = (s * Math.PI * 2) / 5;
      for (const offset of [-0.14, 0.14]) {
        const ang = baseAngle + offset;
        const spoke = new THREE.Mesh(spokeGeo, chromeMat);
        spoke.position.set(
          Math.cos(ang) * 0.14,
          Math.sin(ang) * 0.14,
          zSign * 0.092,
        );
        spoke.rotation.z = ang + Math.PI / 2;
        wGroup.add(spoke);
      }
    }

    // Center hub cap + 6 chrome lug nuts
    const hub = new THREE.Mesh(hubCapGeo, gunmetalRimMat);
    hub.position.z = zSign * 0.088;
    wGroup.add(hub);

    const hubBadge = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.024, 0.024, 0.06, 16)),
      paintCrimson,
    );
    hubBadge.rotation.x = Math.PI / 2;
    hubBadge.position.z = zSign * 0.091;
    wGroup.add(hubBadge);

    for (let l = 0; l < 6; l++) {
      const la = (l * Math.PI * 2) / 6;
      const lug = new THREE.Mesh(lugGeo, chromeMat);
      lug.position.set(Math.cos(la) * 0.082, Math.sin(la) * 0.082, zSign * 0.088);
      wGroup.add(lug);
    }

    group.add(wGroup);
  }

  return {
    group,
    redLights,
    blueLights,
    rearAmber,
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
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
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
    renderer.toneMappingExposure = 0.94; // keeps white clearcoat crisp & crimson deep
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0xf4f5f7, 0);

    const width = container.clientWidth || 640;
    const height = container.clientHeight || 460;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    // Studio HDR environment reflections on every device
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(31, width / height, 0.1, 80);
    camera.position.set(6.2, 2.35, 6.4);

    // Bounded OrbitControls — user can smoothly inspect every realistic angle
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0.15, 1.24, 0);
    controls.enablePan = false;
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.06;
    controls.minDistance = 5.4;
    controls.maxDistance = 12.0;
    controls.minPolarAngle = 0.35;
    controls.maxPolarAngle = Math.PI / 2 - 0.04;
    controls.update();

    let userInteracting = false;
    const onControlStart = () => {
      userInteracting = true;
    };
    controls.addEventListener('start', onControlStart);

    // Balanced automotive studio lighting rig
    const hemi = new THREE.HemisphereLight(0xeef3fa, 0x748091, 0.58);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6ea, 1.95);
    keyLight.position.set(7.2, 10.2, 6.8);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(2048, 2048);
    keyLight.shadow.camera.left = -5.5;
    keyLight.shadow.camera.right = 5.5;
    keyLight.shadow.camera.top = 5.5;
    keyLight.shadow.camera.bottom = -5.5;
    keyLight.shadow.bias = -0.0004;
    keyLight.shadow.normalBias = 0.025;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xcfe0ff, 1.25);
    rimLight.position.set(-7.5, 4.8, -5.8);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0xdce6f5, 0.45);
    fillLight.position.set(3.5, 1.8, -5.0);
    scene.add(fillLight);

    // Elongated automotive studio softboxes (GPU only; skipped on software WebGL)
    const softboxes: THREE.RectAreaLight[] = [];
    if (!isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      const overheadBox = new THREE.RectAreaLight(0xffffff, 2.2, 8.0, 2.2);
      overheadBox.position.set(0.2, 6.2, 0.2);
      overheadBox.lookAt(0.2, 1.2, 0);
      scene.add(overheadBox);
      softboxes.push(overheadBox);

      const sideStrip = new THREE.RectAreaLight(0xeff5ff, 1.4, 7.0, 1.2);
      sideStrip.position.set(0.4, 2.2, 6.8);
      sideStrip.lookAt(0.4, 1.4, 0);
      scene.add(sideStrip);
      softboxes.push(sideStrip);
    }

    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    // Real ground shadow catcher
    const floorGeo = new THREE.PlaneGeometry(36, 36);
    const floorMat = new THREE.ShadowMaterial({ opacity: 0.22 });
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    // Soft dual contact shadow anchored directly beneath chassis & all 4 tires
    const shadowTex = createContactShadowTexture();
    const contactGeo = new THREE.PlaneGeometry(6.8, 3.2);
    const contactMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.92,
    });
    const contactPlane = new THREE.Mesh(contactGeo, contactMat);
    contactPlane.rotation.x = -Math.PI / 2;
    contactPlane.position.y = 0.008;
    scene.add(contactPlane);

    // Clean understated automotive turntable platform ring (no distracting stray wires)
    const outerRingGeo = new THREE.RingGeometry(3.68, 3.715, 96);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: 0x1e293b,
      transparent: true,
      opacity: 0.14,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.004;
    scene.add(outerRing);

    const innerRingGeo = new THREE.RingGeometry(3.48, 3.495, 96);
    const innerRingMat = new THREE.MeshBasicMaterial({
      color: 0xb91c1c,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, innerRingMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.005;
    scene.add(innerRing);

    // Composite photorealistic ambulance hero model
    const amb = buildAmbulanceGroup(maxAniso);
    scene.add(amb.group);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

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
    let lastFrameMs = performance.now();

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
      const nowMs = performance.now();
      const delta = Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;

      if (!prefersReducedMotion) {
        elapsedTotal += delta;

        // Subtle studio showcase turntable drift until the user drags to inspect
        if (!userInteracting && !isSoftwareGl) {
          amb.group.rotation.y = Math.sin(elapsedTotal * 0.28) * 0.14;
          contactPlane.rotation.z = amb.group.rotation.y;
        }

        // Crisp alternating emergency LED lightbar flash
        const phase = (elapsedTotal * 2.2) % 1;
        const leftOn = phase < 0.16 || (phase > 0.24 && phase < 0.4);
        const rightOn = phase > 0.5 && (phase < 0.66 || (phase > 0.74 && phase < 0.9));
        amb.redLights.emissiveIntensity = leftOn ? 2.6 : 0.3;
        amb.blueLights.emissiveIntensity = rightOn ? 2.6 : 0.3;
        amb.rearAmber.emissiveIntensity = Math.sin(elapsedTotal * 6) > 0 ? 1.8 : 0.25;
      }

      controls.update();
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
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      amb.dispose();
      softboxes.forEach((sb) => sb.dispose?.());
      floorGeo.dispose();
      floorMat.dispose();
      shadowTex.dispose();
      contactGeo.dispose();
      contactMat.dispose();
      outerRingGeo.dispose();
      outerRingMat.dispose();
      innerRingGeo.dispose();
      innerRingMat.dispose();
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
