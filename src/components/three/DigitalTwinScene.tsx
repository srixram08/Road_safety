import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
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

// Road network coordinates (all routes, cars, and incident markers strictly follow these)
const V_ROADS: { x: number; w: number }[] = [
  { x: -14.0, w: 2.2 },
  { x: -7.0, w: 2.4 },
  { x: 0.0, w: 2.6 },
  { x: 7.0, w: 2.6 },
  { x: 14.0, w: 2.2 },
];
const H_ROADS: { z: number; w: number }[] = [
  { z: -12.0, w: 2.2 },
  { z: -6.0, w: 2.4 },
  { z: 0.0, w: 2.8 },
  { z: 6.0, w: 2.4 },
  { z: 12.0, w: 2.2 },
];

// Incident markers placed strictly at road intersections / lanes (zero building overlap)
const INCIDENT_SLOTS: [number, number][] = [
  [-7.0, 6.0],
  [0.0, 0.0],
  [-7.0, -6.0],
  [3.5, 6.0],
  [0.0, -6.0],
  [7.0, 0.0],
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

function seededRand(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

interface TexturePack {
  all: THREE.Texture[];
  add: <T extends THREE.Texture>(tex: T) => T;
}

function createTexturePack(): TexturePack {
  const all: THREE.Texture[] = [];
  return {
    all,
    add<T extends THREE.Texture>(tex: T): T {
      all.push(tex);
      return tex;
    },
  };
}

function createSkyDomeTexture(pack: TexturePack): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 512);
  grad.addColorStop(0.0, '#0a1220');
  grad.addColorStop(0.38, '#132136');
  grad.addColorStop(0.56, '#1f3049');
  grad.addColorStop(0.68, '#2b384c');
  grad.addColorStop(0.78, '#1e2531');
  grad.addColorStop(1.0, '#141820');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 512);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return pack.add(tex);
}

function createAsphaltBaseTexture(pack: TexturePack, maxAniso: number): { map: THREE.CanvasTexture; roughnessMap: THREE.CanvasTexture } {
  const size = 512;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#21262e';
  ctx.fillRect(0, 0, size, size);

  const r = document.createElement('canvas');
  r.width = size;
  r.height = size;
  const rctx = r.getContext('2d')!;
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, size, size);

  const rand = seededRand(1042);
  for (let i = 0; i < 6500; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const v = 26 + Math.floor(rand() * 22);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    ctx.fillRect(x, y, 2, 2);
    const rv = 155 + Math.floor(rand() * 75);
    rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rctx.fillRect(x, y, 3, 3);
  }

  // Subtle damp asphalt streaks for dusk specular sheen
  for (let i = 0; i < 18; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const rad = 35 + rand() * 70;
    const rg = rctx.createRadialGradient(x, y, 0, x, y, rad);
    rg.addColorStop(0, 'rgba(95,95,95,0.45)');
    rg.addColorStop(1, 'rgba(200,200,200,0)');
    rctx.fillStyle = rg;
    rctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  const map = pack.add(new THREE.CanvasTexture(c));
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(8, 8);
  map.anisotropy = maxAniso;

  const roughnessMap = pack.add(new THREE.CanvasTexture(r));
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.set(8, 8);
  roughnessMap.anisotropy = maxAniso;
  return { map, roughnessMap };
}

function createRoadStripTexture(pack: TexturePack, maxAniso: number, horizontal: boolean, repeatLen: number): THREE.CanvasTexture {
  const w = horizontal ? 512 : 256;
  const h = horizontal ? 256 : 512;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#252a33';
  ctx.fillRect(0, 0, w, h);

  const rand = seededRand(horizontal ? 202 : 303);
  for (let i = 0; i < 3200; i++) {
    const v = 30 + Math.floor(rand() * 18);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }

  if (horizontal) {
    // Tire wear tracks
    ctx.fillStyle = 'rgba(15,18,22,0.28)';
    ctx.fillRect(0, h * 0.24, w, h * 0.14);
    ctx.fillRect(0, h * 0.62, w, h * 0.14);
    // Solid shoulder edge lines
    ctx.fillStyle = 'rgba(226,232,240,0.68)';
    ctx.fillRect(0, 12, w, 5);
    ctx.fillRect(0, h - 17, w, 5);
    // Center dashed lane divider (warm amber double thin)
    ctx.fillStyle = 'rgba(245,189,66,0.72)';
    for (let x = 16; x < w; x += 64) {
      ctx.fillRect(x, h / 2 - 6, 36, 3);
      ctx.fillRect(x, h / 2 + 3, 36, 3);
    }
  } else {
    ctx.fillStyle = 'rgba(15,18,22,0.28)';
    ctx.fillRect(w * 0.24, 0, w * 0.14, h);
    ctx.fillRect(w * 0.62, 0, w * 0.14, h);
    ctx.fillStyle = 'rgba(226,232,240,0.68)';
    ctx.fillRect(12, 0, 5, h);
    ctx.fillRect(w - 17, 0, 5, h);
    ctx.fillStyle = 'rgba(245,189,66,0.72)';
    for (let y = 16; y < h; y += 64) {
      ctx.fillRect(w / 2 - 6, y, 3, 36);
      ctx.fillRect(w / 2 + 3, y, 3, 36);
    }
  }

  const tex = pack.add(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(horizontal ? repeatLen : 1, horizontal ? 1 : repeatLen);
  tex.anisotropy = maxAniso;
  return tex;
}

function createCrosswalkTexture(pack: TexturePack, maxAniso: number): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#262b35';
  ctx.fillRect(0, 0, s, s);

  const rand = seededRand(777);
  for (let i = 0; i < 1600; i++) {
    const v = 32 + Math.floor(rand() * 18);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    ctx.fillRect(rand() * s, rand() * s, 2, 2);
  }

  // Zebra crosswalk bars on all 4 approaches
  ctx.fillStyle = 'rgba(235,240,248,0.78)';
  const stripeCount = 7;
  const start = 36;
  const span = s - start * 2;
  const step = span / stripeCount;
  for (let i = 0; i < stripeCount; i++) {
    const p = start + i * step + 4;
    const thick = step * 0.56;
    ctx.fillRect(p, 4, thick, 24);
    ctx.fillRect(p, s - 28, thick, 24);
    ctx.fillRect(4, p, 24, thick);
    ctx.fillRect(s - 28, p, 24, thick);
  }

  const tex = pack.add(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createSidewalkTexture(pack: TexturePack, maxAniso: number): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#474f5b';
  ctx.fillRect(0, 0, s, s);
  const rand = seededRand(901);
  for (let i = 0; i < 2000; i++) {
    const v = 62 + Math.floor(rand() * 24);
    ctx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    ctx.fillRect(rand() * s, rand() * s, 2, 2);
  }
  ctx.strokeStyle = 'rgba(30,36,44,0.45)';
  ctx.lineWidth = 2;
  for (let i = 0; i <= s; i += 64) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, s);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(s, i);
    ctx.stroke();
  }
  const tex = pack.add(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.anisotropy = maxAniso;
  return tex;
}

interface BuildingMatSet {
  material: THREE.MeshStandardMaterial;
}

function createBuildingFacadeMaterial(
  pack: TexturePack,
  maxAniso: number,
  seed: number,
  style: 'glass-cool' | 'corporate-dark' | 'residential-warm' | 'limestone-mid',
): BuildingMatSet {
  const w = 256;
  const h = 512;
  const colorC = document.createElement('canvas');
  colorC.width = w;
  colorC.height = h;
  const ctx = colorC.getContext('2d')!;

  const emC = document.createElement('canvas');
  emC.width = w;
  emC.height = h;
  const ectx = emC.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  const roughC = document.createElement('canvas');
  roughC.width = w;
  roughC.height = h;
  const rctx = roughC.getContext('2d')!;

  const baseColor =
    style === 'glass-cool'
      ? '#2b394d'
      : style === 'corporate-dark'
        ? '#1d2430'
        : style === 'residential-warm'
          ? '#4b4744'
          : '#5a5f68';

  const spandrelColor =
    style === 'glass-cool'
      ? '#1d2735'
      : style === 'corporate-dark'
        ? '#141922'
        : style === 'residential-warm'
          ? '#3b3735'
          : '#424750';

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, w, h);
  rctx.fillStyle = style === 'glass-cool' || style === 'corporate-dark' ? '#999999' : '#d8d8d8';
  rctx.fillRect(0, 0, w, h);

  const cols = style === 'glass-cool' ? 8 : style === 'corporate-dark' ? 10 : 6;
  const rows = style === 'glass-cool' ? 18 : style === 'corporate-dark' ? 20 : 14;
  const padX = style === 'glass-cool' ? 5 : style === 'corporate-dark' ? 4 : 9;
  const padY = style === 'glass-cool' ? 6 : style === 'corporate-dark' ? 6 : 9;
  const cellW = w / cols;
  const cellH = h / rows;

  const rand = seededRand(seed);

  for (let r = 0; r < rows; r++) {
    // Spandrel horizontal band
    ctx.fillStyle = spandrelColor;
    ctx.fillRect(0, r * cellH, w, padY * 0.65);

    const floorLitBias = r === rows - 1 ? 0.85 : rand() < 0.25 ? 0.65 : 0.22;
    for (let c = 0; c < cols; c++) {
      const wx = c * cellW + padX * 0.5;
      const wy = r * cellH + padY * 0.7;
      const ww = cellW - padX;
      const wh = cellH - padY;

      // Reflective glazing base
      ctx.fillStyle = style === 'glass-cool' ? '#36506e' : style === 'corporate-dark' ? '#243548' : '#263241';
      ctx.fillRect(wx, wy, ww, wh);
      rctx.fillStyle = style === 'glass-cool' || style === 'corporate-dark' ? '#2c2c2c' : '#404040';
      rctx.fillRect(wx, wy, ww, wh);

      // Subtle sky reflection sheen inside glass
      ctx.fillStyle = 'rgba(130,175,220,0.16)';
      ctx.fillRect(wx, wy, ww, wh * 0.35);

      const lit = rand() < floorLitBias;
      if (lit) {
        const warm = rand() < (style === 'residential-warm' ? 0.86 : 0.55);
        const brightness = 0.55 + rand() * 0.45;
        const color = warm
          ? `rgb(${Math.round(255 * brightness)},${Math.round(212 * brightness)},${Math.round(145 * brightness)})`
          : `rgb(${Math.round(188 * brightness)},${Math.round(220 * brightness)},${Math.round(255 * brightness)})`;
        ctx.fillStyle = color;
        ctx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);
        ectx.fillStyle = color;
        ectx.fillRect(wx + 1, wy + 1, ww - 2, wh - 2);

        // Occasional window blind / interior divider silhouette
        if (rand() < 0.45) {
          ectx.fillStyle = 'rgba(0,0,0,0.35)';
          ectx.fillRect(wx + 1, wy + 1, ww - 2, wh * 0.38);
        }
      }
    }
  }

  // Ground-floor illuminated lobby band
  ctx.fillStyle = '#18202c';
  ctx.fillRect(0, h - cellH * 1.15, w, cellH * 1.15);
  for (let c = 0; c < cols; c++) {
    const gx = c * cellW + 4;
    const gw = cellW - 8;
    const gy = h - cellH * 0.95;
    const gh = cellH * 0.78;
    ctx.fillStyle = '#d9b583';
    ctx.fillRect(gx, gy, gw, gh);
    ectx.fillStyle = '#cfa064';
    ectx.fillRect(gx, gy, gw, gh);
  }

  const map = pack.add(new THREE.CanvasTexture(colorC));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;

  const emissiveMap = pack.add(new THREE.CanvasTexture(emC));
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAniso;

  const roughnessMap = pack.add(new THREE.CanvasTexture(roughC));
  roughnessMap.anisotropy = maxAniso;

  const material = new THREE.MeshStandardMaterial({
    map,
    emissive: 0xffffff,
    emissiveMap,
    emissiveIntensity: style === 'glass-cool' ? 0.58 : style === 'corporate-dark' ? 0.48 : 0.65,
    roughnessMap,
    roughness: 0.72,
    metalness: style === 'glass-cool' || style === 'corporate-dark' ? 0.55 : 0.18,
  });

  return { material };
}

function createHospitalFacadeTexture(pack: TexturePack, maxAniso: number): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#e5ebf2';
  ctx.fillRect(0, 0, w, h);

  const e = document.createElement('canvas');
  e.width = w;
  e.height = h;
  const ectx = e.getContext('2d')!;
  ectx.fillStyle = '#000000';
  ectx.fillRect(0, 0, w, h);

  // Subtle architectural panel seams
  ctx.strokeStyle = 'rgba(100,116,139,0.22)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= w; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }

  // Horizontal blue-tinted hospital ribbon windows
  const rand = seededRand(505);
  for (let r = 0; r < 6; r++) {
    const y = 26 + r * 36;
    ctx.fillStyle = '#334c69';
    ctx.fillRect(10, y, w - 20, 18);
    for (let x = 14; x < w - 18; x += 28) {
      if (rand() < 0.72) {
        const col = rand() < 0.65 ? '#cce4ff' : '#ffe8be';
        ctx.fillStyle = col;
        ctx.fillRect(x, y + 2, 22, 14);
        ectx.fillStyle = col;
        ectx.fillRect(x, y + 2, 22, 14);
      }
    }
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(0, y + 20, w, 4);
  }

  const map = pack.add(new THREE.CanvasTexture(c));
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAniso;
  const emissiveMap = pack.add(new THREE.CanvasTexture(e));
  emissiveMap.colorSpace = THREE.SRGBColorSpace;
  emissiveMap.anisotropy = maxAniso;
  return { map, emissiveMap };
}

function createHelipadTexture(pack: TexturePack, maxAniso: number): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#39424f';
  ctx.fillRect(0, 0, s, s);

  // Subtle concrete grain
  const rand = seededRand(88);
  for (let i = 0; i < 1200; i++) {
    const v = 50 + Math.floor(rand() * 22);
    ctx.fillStyle = `rgb(${v},${v + 5},${v + 12})`;
    ctx.fillRect(rand() * s, rand() * s, 2, 2);
  }

  // Outer dashed circle
  ctx.strokeStyle = '#facc15';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, 98, 0, Math.PI * 2);
  ctx.stroke();

  // Inner circle
  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, 74, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp 'H'
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(s / 2 - 42, s / 2 - 46, 18, 92);
  ctx.fillRect(s / 2 + 24, s / 2 - 46, 18, 92);
  ctx.fillRect(s / 2 - 34, s / 2 - 9, 68, 18);

  const tex = pack.add(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAniso;
  return tex;
}

function createEmergencySignTexture(pack: TexturePack, label: string, bgHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 30px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 128, 34);
  const tex = pack.add(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRouteRibbonTexture(pack: TexturePack, hexCss: string, repeatX: number): THREE.CanvasTexture {
  const w = 128;
  const h = 32;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;

  // Soft outer glow band
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0.0, 'rgba(0,0,0,0)');
  g.addColorStop(0.18, hexCss);
  g.addColorStop(0.5, '#ffffff');
  g.addColorStop(0.82, hexCss);
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 0.72;
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);

  // Crisp directional chevrons scrolling forward
  ctx.globalAlpha = 0.96;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let x = 22; x < w; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x - 10, 7);
    ctx.lineTo(x + 8, h / 2);
    ctx.lineTo(x - 10, h - 7);
    ctx.stroke();
  }

  const tex = pack.add(new THREE.CanvasTexture(c));
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(repeatX, 1);
  return tex;
}

function buildRoadRibbonGeometry(curve: THREE.CatmullRomCurve3, width: number, y: number, segments = 160): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const pt = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const right = new THREE.Vector3();

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    curve.getPointAt(u, pt);
    curve.getTangentAt(u, tan);
    tan.y = 0;
    tan.normalize();
    right.crossVectors(tan, up).normalize().multiplyScalar(width * 0.5);

    positions.push(pt.x - right.x, y, pt.z - right.z);
    positions.push(pt.x + right.x, y, pt.z + right.z);
    uvs.push(u, 0);
    uvs.push(u, 1);

    if (i < segments) {
      const a = i * 2;
      indices.push(a, a + 1, a + 2);
      indices.push(a + 1, a + 3, a + 2);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDetailedAmbulance(accentHex: number, isPrimary: boolean): {
  group: THREE.Group;
  beaconL: THREE.MeshBasicMaterial;
  beaconR: THREE.MeshBasicMaterial;
  strobeLight: THREE.PointLight | null;
} {
  const group = new THREE.Group();
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xf4f6f9, roughness: 0.24, metalness: 0.25 });
  const roofTrimMat = new THREE.MeshStandardMaterial({ color: 0xdbe2ec, roughness: 0.36, metalness: 0.3 });
  const stripeMat = new THREE.MeshStandardMaterial({
    color: accentHex,
    emissive: accentHex,
    emissiveIntensity: 0.45,
    roughness: 0.3,
    metalness: 0.15,
  });
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.08, metalness: 0.85 });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x111317, roughness: 0.88, metalness: 0.08 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.3, metalness: 0.78 });
  const bumperMat = new THREE.MeshStandardMaterial({ color: 0x1e242c, roughness: 0.65, metalness: 0.35 });
  const headlightMat = new THREE.MeshBasicMaterial({ color: 0xfff8dc });
  const taillightMat = new THREE.MeshBasicMaterial({ color: 0xff2b38 });

  // Patient box chassis
  const box = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.56, 0.58), bodyMat);
  box.position.set(-0.22, 0.4, 0);
  box.castShadow = true;

  // Roof chamfer + HVAC unit
  const roofCap = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.06, 0.52), roofTrimMat);
  roofCap.position.set(-0.22, 0.7, 0);
  const hvac = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.07, 0.26), roofTrimMat);
  hvac.position.set(-0.34, 0.74, 0);

  // Side accent livery stripe & emergency cross
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.12, 0.595), stripeMat);
  stripe.position.set(-0.22, 0.3, 0);
  const sideCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.2, 0.6), stripeMat);
  sideCrossV.position.set(-0.26, 0.5, 0);
  const sideCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.6), stripeMat);
  sideCrossH.position.set(-0.26, 0.5, 0);

  // Sculpted van cab + hood
  const cab = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.46, 0.54), bodyMat);
  cab.position.set(0.38, 0.35, 0);
  cab.castShadow = true;
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.52), bodyMat);
  hood.position.set(0.64, 0.24, 0);
  hood.castShadow = true;
  const windshield = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.21, 0.48), glassMat);
  windshield.position.set(0.55, 0.44, 0);
  windshield.rotation.z = -0.35;
  const sideWin = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.555), glassMat);
  sideWin.position.set(0.4, 0.44, 0);

  // Bumpers, grille, lights
  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 0.56), bumperMat);
  frontBumper.position.set(0.76, 0.14, 0);
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 0.58), bumperMat);
  rearBumper.position.set(-0.69, 0.14, 0);
  const grille = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.12, 0.3), bumperMat);
  grille.position.set(0.765, 0.25, 0);

  const hlGeo = new THREE.BoxGeometry(0.04, 0.07, 0.1);
  const hlL = new THREE.Mesh(hlGeo, headlightMat);
  hlL.position.set(0.765, 0.25, 0.19);
  const hlR = hlL.clone();
  hlR.position.z = -0.19;

  // Soft headlight projection beams on road
  const beamGeo = new THREE.PlaneGeometry(1.5, 0.75);
  beamGeo.rotateX(-Math.PI / 2);
  const beamMat = new THREE.MeshBasicMaterial({
    color: 0xfff3c4,
    transparent: true,
    opacity: 0.16,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beam = new THREE.Mesh(beamGeo, beamMat);
  beam.position.set(1.48, 0.06, 0);

  const tlGeo = new THREE.BoxGeometry(0.04, 0.09, 0.08);
  const tlL = new THREE.Mesh(tlGeo, taillightMat);
  tlL.position.set(-0.69, 0.29, 0.22);
  const tlR = tlL.clone();
  tlR.position.z = -0.22;

  // Flashing dual-color emergency lightbar
  const barBase = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.04, 0.42), bumperMat);
  barBase.position.set(0.29, 0.62, 0);
  const beaconL = new THREE.MeshBasicMaterial({ color: 0xff2b38 });
  const beaconR = new THREE.MeshBasicMaterial({ color: 0x2563eb });
  const lightL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.17), beaconL);
  lightL.position.set(0.29, 0.66, 0.11);
  const lightR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.17), beaconR);
  lightR.position.set(0.29, 0.66, -0.11);

  // Wheels with rims
  const wheelGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.09, 14);
  wheelGeo.rotateX(Math.PI / 2);
  const rimGeo = new THREE.CylinderGeometry(0.065, 0.065, 0.1, 10);
  rimGeo.rotateX(Math.PI / 2);
  const wheelCoords: [number, number][] = [
    [-0.44, 0.27],
    [-0.44, -0.27],
    [0.52, 0.27],
    [0.52, -0.27],
  ];
  for (const [wx, wz] of wheelCoords) {
    const w = new THREE.Mesh(wheelGeo, tireMat);
    w.position.set(wx, 0.125, wz);
    const r = new THREE.Mesh(rimGeo, rimMat);
    r.position.set(wx, 0.125, wz);
    group.add(w, r);
  }

  let strobeLight: THREE.PointLight | null = null;
  if (isPrimary) {
    strobeLight = new THREE.PointLight(0x238bff, 2.2, 6.5, 2);
    strobeLight.position.set(0.3, 1.05, 0);
    group.add(strobeLight);
  }

  group.add(
    box,
    roofCap,
    hvac,
    stripe,
    sideCrossV,
    sideCrossH,
    cab,
    hood,
    windshield,
    sideWin,
    frontBumper,
    rearBumper,
    grille,
    hlL,
    hlR,
    beam,
    tlL,
    tlR,
    barBase,
    lightL,
    lightR,
  );
  return { group, beaconL, beaconR, strobeLight };
}

function buildHospitalCampus(
  pack: TexturePack,
  maxAniso: number,
  crossHex: number,
  label: string,
): { group: THREE.Group; crossMat: THREE.MeshStandardMaterial; beaconMat: THREE.MeshBasicMaterial } {
  const group = new THREE.Group();
  const { map, emissiveMap } = createHospitalFacadeTexture(pack, maxAniso);
  const helipadTex = createHelipadTexture(pack, maxAniso);
  const erSignTex = createEmergencySignTexture(pack, label, '#c81e24');

  const wallMat = new THREE.MeshStandardMaterial({
    map,
    emissive: 0xffffff,
    emissiveMap,
    emissiveIntensity: 0.42,
    roughness: 0.44,
    metalness: 0.18,
  });
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x3a4350, roughness: 0.72, metalness: 0.15 });
  const lightTrimMat = new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.4, metalness: 0.25 });
  const glassLobbyMat = new THREE.MeshStandardMaterial({
    color: 0xbfe0ff,
    emissive: 0x7ab8f5,
    emissiveIntensity: 0.45,
    roughness: 0.14,
    metalness: 0.55,
  });
  const crossMat = new THREE.MeshStandardMaterial({
    color: crossHex,
    emissive: crossHex,
    emissiveIntensity: 1.05,
    roughness: 0.2,
  });
  const beaconMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });

  // Stepped podium / clinical wing
  const podium = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.78, 2.55), concreteMat);
  podium.position.set(0.15, 0.45, 0);
  podium.castShadow = true;
  podium.receiveShadow = true;

  // Illuminated glazed ground lobby facing West road
  const lobby = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.52, 1.55), glassLobbyMat);
  lobby.position.set(-1.56, 0.34, 0);

  // Red EMERGENCY ambulance bay canopy projecting toward Hospital Avenue
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.14, 1.5), lightTrimMat);
  canopy.position.set(-1.92, 0.62, 0);
  canopy.castShadow = true;
  const canopyFascia = new THREE.Mesh(
    new THREE.BoxGeometry(0.05, 0.18, 1.52),
    new THREE.MeshBasicMaterial({ map: erSignTex }),
  );
  canopyFascia.position.set(-2.4, 0.62, 0);
  const colGeo = new THREE.CylinderGeometry(0.04, 0.04, 0.56, 8);
  const col1 = new THREE.Mesh(colGeo, lightTrimMat);
  col1.position.set(-2.3, 0.31, 0.62);
  const col2 = col1.clone();
  col2.position.z = -0.62;

  // Main multi-wing tower
  const tower = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.55, 1.75), wallMat);
  tower.position.set(0.4, 2.08, 0);
  tower.castShadow = true;
  tower.receiveShadow = true;

  const sideWing = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.65, 2.25), wallMat);
  sideWing.position.set(-0.55, 1.55, 0.1);
  sideWing.castShadow = true;

  // Roof parapet & mechanical penthouse
  const parapet = new THREE.Mesh(new THREE.BoxGeometry(2.22, 0.12, 1.87), lightTrimMat);
  parapet.position.set(0.4, 3.38, 0);
  const penthouse = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.42, 0.62), concreteMat);
  penthouse.position.set(0.95, 3.6, -0.45);

  // Rooftop Helipad deck with crisp painted 'H'
  const padMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(0.68, 0.72, 0.08, 28),
    new THREE.MeshStandardMaterial({ map: helipadTex, roughness: 0.78, metalness: 0.1 }),
  );
  padMesh.position.set(0.15, 3.44, 0.12);

  // Green corner perimeter pad lights
  const padLightGeo = new THREE.SphereGeometry(0.035, 6, 6);
  const padLightMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
  for (let i = 0; i < 6; i++) {
    const ang = (i / 6) * Math.PI * 2;
    const pl = new THREE.Mesh(padLightGeo, padLightMat);
    pl.position.set(0.15 + Math.cos(ang) * 0.64, 3.5, 0.12 + Math.sin(ang) * 0.64);
    group.add(pl);
  }

  // Aviation obstruction beacon on penthouse antenna
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.03, 0.45, 6), concreteMat);
  mast.position.set(1.18, 4.02, -0.58);
  const beacon = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), beaconMat);
  beacon.position.set(1.18, 4.26, -0.58);

  // Glowing medical cross emblems on West & South tower facades
  const crossWestV = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.62, 0.18), crossMat);
  crossWestV.position.set(-0.67, 2.75, 0.35);
  const crossWestH = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.18, 0.62), crossMat);
  crossWestH.position.set(-0.67, 2.75, 0.35);

  const crossSouthV = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.62, 0.07), crossMat);
  crossSouthV.position.set(0.45, 2.75, 0.9);
  const crossSouthH = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.07), crossMat);
  crossSouthH.position.set(0.45, 2.75, 0.9);

  // Warm lobby ambient light bounce
  const erLight = new THREE.PointLight(0xffcf9e, 1.5, 5.2, 2);
  erLight.position.set(-2.0, 0.95, 0);

  group.add(
    podium,
    lobby,
    canopy,
    canopyFascia,
    col1,
    col2,
    tower,
    sideWing,
    parapet,
    penthouse,
    padMesh,
    mast,
    beacon,
    crossWestV,
    crossWestH,
    crossSouthV,
    crossSouthH,
    erLight,
  );
  return { group, crossMat, beaconMat };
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

    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    const pack = createTexturePack();

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setClearColor(0x131d2d, 1);

    const width = container.clientWidth || 720;
    const height = container.clientHeight || 380;
    renderer.setSize(width, height);
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x172234, 0.022);

    // Twilight gradient sky dome
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(58, 24, 16),
      new THREE.MeshBasicMaterial({ map: createSkyDomeTexture(pack), side: THREE.BackSide, fog: false }),
    );
    scene.add(skyDome);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    scene.environment = pmrem.fromScene(roomEnv, 0.04).texture;
    scene.environmentIntensity = 0.72;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(38, width / height, 0.2, 120);
    camera.position.set(11.4, 9.6, 15.2);
    camera.lookAt(0.4, 0.7, 0.0);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.06;
    controls.enablePan = false;
    controls.enableZoom = showDock;
    controls.minDistance = 8.5;
    controls.maxDistance = 32;
    controls.minPolarAngle = 0.25;
    controls.maxPolarAngle = Math.PI * 0.44;
    controls.target.set(0.4, 0.7, 0.0);
    let userDragging = false;
    let lastInteractionTime = -999;
    const onControlStart = () => {
      userDragging = true;
    };
    const onControlEnd = () => {
      userDragging = false;
      lastInteractionTime = performance.now();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('end', onControlEnd);

    // Twilight architectural lighting + soft moonlight shadows
    scene.add(new THREE.HemisphereLight(0x8bb6f2, 0x20242c, 0.92));

    const keyLight = new THREE.DirectionalLight(0xffe9c7, 1.55);
    keyLight.position.set(14, 22, 11);
    if (!isSoftwareGl) {
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 4;
      keyLight.shadow.camera.far = 60;
      const d = 20;
      keyLight.shadow.camera.left = -d;
      keyLight.shadow.camera.right = d;
      keyLight.shadow.camera.top = d;
      keyLight.shadow.camera.bottom = -d;
      keyLight.shadow.bias = -0.0005;
    }
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x639bff, 0.78);
    rimLight.position.set(-16, 11, -14);
    scene.add(rimLight);

    // ===== Textured City Ground & Real Asphalt Street Network =====
    const asphalt = createAsphaltBaseTexture(pack, maxAniso);
    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(86, 86),
      new THREE.MeshStandardMaterial({
        map: asphalt.map,
        roughnessMap: asphalt.roughnessMap,
        roughness: 0.92,
        metalness: 0.14,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    const roadLen = 48;
    H_ROADS.forEach(({ z, w }) => {
      const tex = createRoadStripTexture(pack, maxAniso, true, 12);
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(roadLen, w),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.12 }),
      );
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(0, 0.015, z);
      strip.receiveShadow = true;
      scene.add(strip);
    });

    V_ROADS.forEach(({ x, w }) => {
      const tex = createRoadStripTexture(pack, maxAniso, false, 12);
      const strip = new THREE.Mesh(
        new THREE.PlaneGeometry(w, roadLen),
        new THREE.MeshStandardMaterial({ map: tex, roughness: 0.78, metalness: 0.12 }),
      );
      strip.rotation.x = -Math.PI / 2;
      strip.position.set(x, 0.018, 0);
      strip.receiveShadow = true;
      scene.add(strip);
    });

    const crosswalkTex = createCrosswalkTexture(pack, maxAniso);
    const crosswalkMat = new THREE.MeshStandardMaterial({ map: crosswalkTex, roughness: 0.8, metalness: 0.1 });
    for (const vr of V_ROADS) {
      for (const hr of H_ROADS) {
        const box = new THREE.Mesh(new THREE.PlaneGeometry(vr.w + 0.1, hr.w + 0.1), crosswalkMat);
        box.rotation.x = -Math.PI / 2;
        box.position.set(vr.x, 0.022, hr.z);
        box.receiveShadow = true;
        scene.add(box);
      }
    }

    // ===== Sidewalk City Block Pads (Strict set-back from road edges) =====
    const sidewalkMat = new THREE.MeshStandardMaterial({
      map: createSidewalkTexture(pack, maxAniso),
      roughness: 0.86,
      metalness: 0.08,
    });
    const xSpans: [number, number][] = [
      [-19.2, -15.35],
      [-12.65, -8.45],
      [-5.55, -1.55],
      [1.55, 5.45],
      [8.55, 12.65],
      [15.35, 19.2],
    ];
    const zSpans: [number, number][] = [
      [-17.2, -13.35],
      [-10.65, -7.45],
      [-4.55, -1.65],
      [1.65, 4.55],
      [7.45, 10.65],
      [13.35, 17.2],
    ];

    const facadeMats = [
      createBuildingFacadeMaterial(pack, maxAniso, 11, 'glass-cool').material,
      createBuildingFacadeMaterial(pack, maxAniso, 22, 'corporate-dark').material,
      createBuildingFacadeMaterial(pack, maxAniso, 33, 'residential-warm').material,
      createBuildingFacadeMaterial(pack, maxAniso, 44, 'limestone-mid').material,
    ];
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x262c36, roughness: 0.85, metalness: 0.15 });
    const hvacMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.65, metalness: 0.35 });
    const treeTrunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3b30, roughness: 0.92 });
    const treeCrownMat = new THREE.MeshStandardMaterial({ color: 0x254b38, roughness: 0.88, metalness: 0.04 });

    const treePositions: [number, number][] = [];
    const polePositions: [number, number, number][] = []; // [x, z, rotY]
    const rand = seededRand(2026);
    const roofProps: { x: number; y: number; z: number; sx: number; sy: number; sz: number }[] = [];

    xSpans.forEach(([x0, x1], xi) => {
      zSpans.forEach(([z0, z1], zi) => {
        const cx = (x0 + x1) / 2;
        const cz = (z0 + z1) / 2;
        const pw = x1 - x0;
        const pd = z1 - z0;

        // Raised sidewalk curb pad
        const pad = new THREE.Mesh(new THREE.BoxGeometry(pw, 0.12, pd), sidewalkMat);
        pad.position.set(cx, 0.06, cz);
        pad.receiveShadow = true;
        scene.add(pad);

        // Reserve Primary Hospital (xi=4, zi=3) & Backup Hospital (xi=4, zi=2) campuses
        const isPrimaryHosp = xi === 4 && zi === 3;
        const isBackupHosp = xi === 4 && zi === 2;
        if (isPrimaryHosp || isBackupHosp) {
          treePositions.push([x0 + 0.35, z0 + 0.35], [x0 + 0.35, z1 - 0.35], [x1 - 0.35, z0 + 0.35]);
          return;
        }

        // Urban street corner trees on inner blocks
        if (xi >= 1 && xi <= 4 && zi >= 1 && zi <= 4) {
          treePositions.push([x0 + 0.32, z0 + 0.32], [x1 - 0.32, z1 - 0.32]);
          polePositions.push([x0 + 0.14, cz, 0], [x1 - 0.14, cz, Math.PI]);
        }

        // Fill blocks with varied realistic multi-tier architectural buildings
        const innerDist = Math.hypot(cx, cz);
        const isOuter = xi === 0 || xi === 5 || zi === 0 || zi === 5;
        const splitTwo = !isOuter && rand() < 0.58;
        const count = splitTwo ? 2 : 1;

        for (let b = 0; b < count; b++) {
          const bw = splitTwo ? pw * 0.41 : pw * (0.64 + rand() * 0.18);
          const bd = splitTwo ? pd * (0.68 + rand() * 0.14) : pd * (0.62 + rand() * 0.18);
          const bx = splitTwo ? cx + (b === 0 ? -pw * 0.22 : pw * 0.22) : cx;
          const bz = cz;

          const baseH = isOuter ? 1.5 + rand() * 3.8 : innerDist < 9 ? 2.4 + rand() * 4.4 : 1.7 + rand() * 3.2;
          const bh = Number(baseH.toFixed(2));
          const mat = facadeMats[Math.floor(rand() * facadeMats.length)];

          // Podium skirt
          const podH = 0.45;
          const pod = new THREE.Mesh(new THREE.BoxGeometry(bw + 0.18, podH, bd + 0.18), mat);
          pod.position.set(bx, 0.12 + podH / 2, bz);
          pod.castShadow = true;
          pod.receiveShadow = true;
          scene.add(pod);

          // Main tower shaft
          const body = new THREE.Mesh(new THREE.BoxGeometry(bw, bh, bd), [
            mat,
            mat,
            roofMat,
            roofMat,
            mat,
            mat,
          ]);
          body.position.set(bx, 0.12 + bh / 2, bz);
          body.castShadow = true;
          body.receiveShadow = true;
          scene.add(body);

          // Stepped setback crown on taller towers
          let topY = 0.12 + bh;
          if (bh > 3.6) {
            const cw = bw * 0.68;
            const cd = bd * 0.68;
            const ch = 0.65 + rand() * 0.9;
            const crown = new THREE.Mesh(new THREE.BoxGeometry(cw, ch, cd), [
              mat,
              mat,
              roofMat,
              roofMat,
              mat,
              mat,
            ]);
            crown.position.set(bx, topY + ch / 2, bz);
            crown.castShadow = true;
            scene.add(crown);
            topY += ch;
          }

          // Parapet & rooftop mechanical unit
          roofProps.push({
            x: bx + (rand() - 0.5) * bw * 0.25,
            y: topY + 0.11,
            z: bz + (rand() - 0.5) * bd * 0.25,
            sx: 0.26 + rand() * 0.28,
            sy: 0.2,
            sz: 0.24 + rand() * 0.25,
          });
        }
      });
    });

    // Instanced rooftop HVAC / mechanical units
    const hvacMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), hvacMat, roofProps.length);
    roofProps.forEach((rp, idx) => {
      _dummy.position.set(rp.x, rp.y, rp.z);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(rp.sx, rp.sy, rp.sz);
      _dummy.updateMatrix();
      hvacMesh.setMatrixAt(idx, _dummy.matrix);
    });
    hvacMesh.instanceMatrix.needsUpdate = true;
    scene.add(hvacMesh);

    // Instanced sidewalk trees (trunks + layered soft crowns)
    const trunkMesh = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.055, 0.075, 0.48, 7),
      treeTrunkMat,
      treePositions.length,
    );
    const crownMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.32, 0), treeCrownMat, treePositions.length);
    treePositions.forEach(([tx, tz], idx) => {
      _dummy.position.set(tx, 0.36, tz);
      _dummy.rotation.set(0, 0, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      trunkMesh.setMatrixAt(idx, _dummy.matrix);

      const s = 0.85 + (idx % 3) * 0.16;
      _dummy.position.set(tx, 0.72, tz);
      _dummy.rotation.set(0, idx * 1.1, 0);
      _dummy.scale.set(s, s * 0.9, s);
      _dummy.updateMatrix();
      crownMesh.setMatrixAt(idx, _dummy.matrix);
    });
    trunkMesh.instanceMatrix.needsUpdate = true;
    crownMesh.instanceMatrix.needsUpdate = true;
    crownMesh.castShadow = true;
    scene.add(trunkMesh, crownMesh);

    // Instanced streetlights along inner avenues
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.5, metalness: 0.65 });
    const lampBulbMat = new THREE.MeshBasicMaterial({ color: 0xffdf9e });
    const poleMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.028, 0.036, 1.35, 6), poleMat, polePositions.length);
    const bulbMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.18, 0.045, 0.09), lampBulbMat, polePositions.length);
    polePositions.forEach(([px, pz, ry], idx) => {
      _dummy.position.set(px, 0.79, pz);
      _dummy.rotation.set(0, ry, 0);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      poleMesh.setMatrixAt(idx, _dummy.matrix);

      const armDir = ry === 0 ? -0.14 : 0.14;
      _dummy.position.set(px + armDir, 1.46, pz);
      _dummy.scale.set(1, 1, 1);
      _dummy.updateMatrix();
      bulbMesh.setMatrixAt(idx, _dummy.matrix);
    });
    poleMesh.instanceMatrix.needsUpdate = true;
    bulbMesh.instanceMatrix.needsUpdate = true;
    scene.add(poleMesh, bulbMesh);

    // ===== Road-aligned Emergency Routes (Smooth Animated Chevrons, Zero Clipping) =====
    const intelCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-11.4, 0.055, 6.0),
        new THREE.Vector3(-7.0, 0.055, 6.0),
        new THREE.Vector3(-2.6, 0.055, 6.0),
        new THREE.Vector3(-0.35, 0.055, 5.65),
        new THREE.Vector3(0.0, 0.055, 4.1),
        new THREE.Vector3(0.0, 0.055, 1.8),
        new THREE.Vector3(0.35, 0.055, 0.35),
        new THREE.Vector3(1.9, 0.055, 0.0),
        new THREE.Vector3(5.2, 0.055, 0.0),
        new THREE.Vector3(6.65, 0.055, 0.35),
        new THREE.Vector3(7.0, 0.055, 1.8),
        new THREE.Vector3(7.0, 0.055, 3.1),
        new THREE.Vector3(8.15, 0.055, 3.1),
      ],
      false,
      'centripetal',
      0.35,
    );
    const intelTex = createRouteRibbonTexture(pack, '#238bff', 18);
    const intelMat = new THREE.MeshBasicMaterial({
      map: intelTex,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
    });
    const intelRouteMesh = new THREE.Mesh(buildRoadRibbonGeometry(intelCurve, 0.42, 0.052, 160), intelMat);
    scene.add(intelRouteMesh);

    const rerouteCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-11.4, 0.05, 6.0),
        new THREE.Vector3(-7.0, 0.05, 6.0),
        new THREE.Vector3(-1.5, 0.05, 6.0),
        new THREE.Vector3(5.0, 0.05, 6.0),
        new THREE.Vector3(6.65, 0.05, 5.65),
        new THREE.Vector3(7.0, 0.05, 4.1),
        new THREE.Vector3(7.0, 0.05, 0.0),
        new THREE.Vector3(7.0, 0.05, -2.5),
        new THREE.Vector3(7.2, 0.05, -3.1),
        new THREE.Vector3(8.15, 0.05, -3.1),
      ],
      false,
      'centripetal',
      0.35,
    );
    const rerouteTex = createRouteRibbonTexture(pack, '#16a34a', 18);
    const rerouteMat = new THREE.MeshBasicMaterial({
      map: rerouteTex,
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
    });
    const rerouteMesh = new THREE.Mesh(buildRoadRibbonGeometry(rerouteCurve, 0.38, 0.049, 150), rerouteMat);
    scene.add(rerouteMesh);

    const nearestCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-11.4, 0.045, 6.0),
        new THREE.Vector3(-7.35, 0.045, 5.65),
        new THREE.Vector3(-7.0, 0.045, 4.0),
        new THREE.Vector3(-7.0, 0.045, 0.0),
        new THREE.Vector3(-7.0, 0.045, -4.1),
        new THREE.Vector3(-6.65, 0.045, -5.65),
        new THREE.Vector3(-5.0, 0.045, -6.0),
        new THREE.Vector3(0.0, 0.045, -6.0),
        new THREE.Vector3(5.0, 0.045, -6.0),
        new THREE.Vector3(6.65, 0.045, -5.65),
        new THREE.Vector3(7.0, 0.045, -4.0),
        new THREE.Vector3(7.0, 0.045, 0.0),
        new THREE.Vector3(7.0, 0.045, 3.0),
        new THREE.Vector3(8.15, 0.045, 3.1),
      ],
      false,
      'centripetal',
      0.35,
    );
    const nearestTex = createRouteRibbonTexture(pack, '#e52b32', 20);
    const nearestMat = new THREE.MeshBasicMaterial({
      map: nearestTex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const nearestMesh = new THREE.Mesh(buildRoadRibbonGeometry(nearestCurve, 0.34, 0.045, 180), nearestMat);
    scene.add(nearestMesh);

    // ===== Detailed Civilian Traffic Cars (Body + Cabin Greenhouse + Lights) =====
    const TRAFFIC_COUNT = 26;
    const carBodyMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.56, 0.14, 0.28),
      new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.28, metalness: 0.45 }),
      TRAFFIC_COUNT,
    );
    const carCabinMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.3, 0.11, 0.24),
      new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.12, metalness: 0.82 }),
      TRAFFIC_COUNT,
    );
    const carTailMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.03, 0.04, 0.24),
      new THREE.MeshBasicMaterial({ color: 0xff3b3b }),
      TRAFFIC_COUNT,
    );
    const carHeadMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.03, 0.04, 0.22),
      new THREE.MeshBasicMaterial({ color: 0xfff3c4 }),
      TRAFFIC_COUNT,
    );
    carBodyMesh.frustumCulled = false;
    carCabinMesh.frustumCulled = false;
    carTailMesh.frustumCulled = false;
    carHeadMesh.frustumCulled = false;
    const CAR_PALETTE = [0xe2e8f0, 0x94a3b8, 0x334155, 0x1e3a5f, 0x7f1d1d, 0xcbd5e1, 0x475569];
    scene.add(carBodyMesh, carCabinMesh, carTailMesh, carHeadMesh);

    // ===== Layered Holographic Incident Alert Beacons =====
    const incidentMarkers = INCIDENT_SLOTS.map(([x, z], idx) => {
      const grp = new THREE.Group();
      const baseRingGeo = new THREE.RingGeometry(0.45, 0.62, 32);
      baseRingGeo.rotateX(-Math.PI / 2);
      const baseRing = new THREE.Mesh(
        baseRingGeo,
        new THREE.MeshBasicMaterial({ color: 0xe52b32, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
      );
      baseRing.position.y = 0.065;

      const pulseGeo = new THREE.RingGeometry(0.32, 0.42, 32);
      pulseGeo.rotateX(-Math.PI / 2);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: 0xff4d4f,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
      pulseRing.position.y = 0.072;

      const beam = new THREE.Mesh(
        new THREE.CylinderGeometry(0.055, 0.16, 1.85, 16, 1, true),
        new THREE.MeshBasicMaterial({
          color: 0xe52b32,
          transparent: true,
          opacity: 0.42,
          side: THREE.DoubleSide,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      );
      beam.position.y = 0.98;

      const core = new THREE.Mesh(
        new THREE.OctahedronGeometry(0.18, 0),
        new THREE.MeshStandardMaterial({
          color: 0xff3b3b,
          emissive: 0xe52b32,
          emissiveIntensity: 1.15,
          roughness: 0.2,
        }),
      );
      core.position.y = 2.02;

      grp.position.set(x, 0, z);
      grp.add(baseRing, pulseRing, beam, core);
      grp.userData = { pulseRing, pulseMat, core, phase: idx * 1.1 };
      scene.add(grp);
      return grp;
    });

    // ===== Detailed Hospital Campuses =====
    const primaryHospital = buildHospitalCampus(pack, maxAniso, 0x20a36b, 'EMERGENCY');
    primaryHospital.group.position.set(10.6, 0.02, 3.1);
    scene.add(primaryHospital.group);

    const backupHospital = buildHospitalCampus(pack, maxAniso, 0x238bff, 'TRAUMA ER');
    backupHospital.group.position.set(10.6, 0.02, -3.1);
    scene.add(backupHospital.group);

    // ===== Composite Detailed Ambulances =====
    const ambIntel = buildDetailedAmbulance(0x238bff, true);
    const ambNearest = buildDetailedAmbulance(0xf0a52b, false);
    scene.add(ambIntel.group, ambNearest.group);

    // ===== Breakdown Hazard Cone Cluster (North Bypass lane) =====
    const breakdownGroup = new THREE.Group();
    const coneMat = new THREE.MeshStandardMaterial({ color: 0xf97316, roughness: 0.45 });
    const coneStripeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    [
      [-0.3, 0.35],
      [0.15, -0.32],
      [0.45, 0.2],
    ].forEach(([cx, cz]) => {
      const cone = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.4, 10), coneMat);
      cone.position.set(cx, 0.22, cz);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.09, 0.07, 10), coneStripeMat);
      band.position.set(cx, 0.24, cz);
      breakdownGroup.add(cone, band);
    });
    const hazardFlareMat = new THREE.MeshBasicMaterial({ color: 0xf59e0b });
    const flare = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 8), hazardFlareMat);
    flare.position.set(0.05, 0.52, 0);
    breakdownGroup.add(flare);
    breakdownGroup.position.set(-2.2, 0, -6.0);
    scene.add(breakdownGroup);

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
    let lastFrameMs = performance.now();
    let elapsed = 0;
    let lastPreset: TwinCameraPreset = propsRef.current.preset;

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
      const nowMs = performance.now();
      const delta = Math.min(0.05, Math.max(0, (nowMs - lastFrameMs) / 1000));
      lastFrameMs = nowMs;
      const p = propsRef.current;
      if (!prefersReducedMotion && p.playing) elapsed += delta;

      // Reset orbit pause if user clicked a camera preset button
      if (p.preset !== lastPreset) {
        lastPreset = p.preset;
        lastInteractionTime = -999;
      }

      // Sync scenario states without rebuilding WebGL context
      incidentMarkers.forEach((m, idx) => {
        m.visible = idx < p.incidentCount;
        if (m.visible) {
          const ud = m.userData as {
            pulseRing: THREE.Mesh;
            pulseMat: THREE.MeshBasicMaterial;
            core: THREE.Mesh;
            phase: number;
          };
          const pulseT = (elapsed * 0.85 + ud.phase) % 1;
          const sc = 0.75 + pulseT * 2.1;
          ud.pulseRing.scale.set(sc, sc, 1);
          ud.pulseMat.opacity = (1 - pulseT) * 0.8;
          ud.core.rotation.y = elapsed * 1.6 + ud.phase;
          ud.core.position.y = 2.0 + Math.sin(elapsed * 2.6 + ud.phase) * 0.14;
        }
      });

      rerouteMesh.visible = p.hospitalRejection;
      backupHospital.group.visible = true;
      backupHospital.crossMat.emissiveIntensity = p.hospitalRejection ? 1.35 : 0.35;
      primaryHospital.crossMat.color.setHex(p.hospitalRejection ? 0xe52b32 : 0x20a36b);
      primaryHospital.crossMat.emissive.setHex(p.hospitalRejection ? 0xe52b32 : 0x20a36b);
      primaryHospital.beaconMat.color.setHex(Math.sin(elapsed * 3.8) > 0 ? 0xff2b38 : 0x450a0a);
      backupHospital.beaconMat.color.setHex(Math.sin(elapsed * 3.8 + 1.5) > 0 ? 0xff2b38 : 0x450a0a);

      breakdownGroup.visible = p.ambulanceBreakdown;
      hazardFlareMat.color.setHex(Math.sin(elapsed * 9) > 0 ? 0xfbbf24 : 0x78350f);

      // Animate scrolling chevron direction along road corridors
      const ribbonSpeed = p.networkOutage ? 0.12 : 0.42;
      intelTex.offset.x -= delta * ribbonSpeed;
      rerouteTex.offset.x -= delta * ribbonSpeed;
      nearestTex.offset.x -= delta * (ribbonSpeed * 0.72);
      intelMat.opacity = p.networkOutage ? 0.42 : 0.94;
      nearestMat.opacity = p.networkOutage ? 0.42 : 0.82;

      // Alternate emergency red/blue strobe lightbar
      const flash = Math.floor(elapsed * 7) % 2 === 0;
      ambIntel.beaconL.color.setHex(flash ? 0xff2b38 : 0x3b070a);
      ambIntel.beaconR.color.setHex(flash ? 0x0b1d4a : 0x3b82f6);
      if (ambIntel.strobeLight) {
        ambIntel.strobeLight.color.setHex(flash ? 0xff2b38 : 0x238bff);
      }
      ambNearest.beaconL.color.setHex(flash ? 0x451a03 : 0xfbbf24);
      ambNearest.beaconR.color.setHex(flash ? 0xfbbf24 : 0x451a03);

      const speedFactor =
        p.trafficLevel === 'Gridlock' ? 0.045 : p.trafficLevel === 'Heavy' ? 0.075 : p.trafficLevel === 'Moderate' ? 0.115 : 0.165;

      const activeIntelCurve = p.hospitalRejection ? rerouteCurve : intelCurve;
      const tIntel = (elapsed * speedFactor * 1.15 + 0.14) % 1;
      activeIntelCurve.getPointAt(tIntel, _pos);
      activeIntelCurve.getTangentAt(tIntel, _tan);
      ambIntel.group.position.set(_pos.x, 0.025, _pos.z);
      _look.copy(_pos).add(_tan);
      ambIntel.group.lookAt(_look.x, 0.025, _look.z);
      ambIntel.group.rotateY(-Math.PI / 2);

      const tNear = p.ambulanceBreakdown
        ? Math.min(0.42, (elapsed * speedFactor * 0.72 + 0.08) % 1)
        : (elapsed * speedFactor * 0.78 + 0.08) % 1;
      nearestCurve.getPointAt(tNear, _pos);
      nearestCurve.getTangentAt(tNear, _tan);
      ambNearest.group.position.set(_pos.x, 0.025, _pos.z);
      _look.copy(_pos).add(_tan);
      ambNearest.group.lookAt(_look.x, 0.025, _look.z);
      ambNearest.group.rotateY(-Math.PI / 2);

      // Update multi-part civilian congestion traffic in right-hand lanes
      const activeTraffic =
        p.trafficLevel === 'Gridlock' ? 26 : p.trafficLevel === 'Heavy' ? 18 : p.trafficLevel === 'Moderate' ? 12 : 7;
      for (let i = 0; i < TRAFFIC_COUNT; i++) {
        if (i >= activeTraffic) {
          _dummy.scale.set(0, 0, 0);
          _dummy.updateMatrix();
          carBodyMesh.setMatrixAt(i, _dummy.matrix);
          carCabinMesh.setMatrixAt(i, _dummy.matrix);
          carTailMesh.setMatrixAt(i, _dummy.matrix);
          carHeadMesh.setMatrixAt(i, _dummy.matrix);
        } else {
          const curve = i % 2 === 0 ? nearestCurve : intelCurve;
          const u = (elapsed * speedFactor * 0.48 + i / activeTraffic) % 1;
          curve.getPointAt(u, _pos);
          curve.getTangentAt(u, _tan);
          const heading = Math.atan2(_tan.x, _tan.z);
          const nx = Math.cos(heading);
          const nz = -Math.sin(heading);
          const laneOff = i % 2 === 0 ? -0.58 : 0.58;
          const cx = _pos.x + nx * laneOff;
          const cz = _pos.z + nz * laneOff;
          const yaw = -Math.atan2(_tan.z, _tan.x);

          _dummy.rotation.set(0, yaw, 0);
          _dummy.scale.set(1, 1, 1);

          _dummy.position.set(cx, 0.12, cz);
          _dummy.updateMatrix();
          carBodyMesh.setMatrixAt(i, _dummy.matrix);
          _color.setHex(
            p.trafficLevel === 'Gridlock' && i % 4 === 0 ? 0xb91c1c : CAR_PALETTE[i % CAR_PALETTE.length],
          );
          carBodyMesh.setColorAt(i, _color);

          _dummy.position.set(cx - Math.cos(yaw) * 0.04, 0.23, cz + Math.sin(yaw) * 0.04);
          _dummy.updateMatrix();
          carCabinMesh.setMatrixAt(i, _dummy.matrix);

          _dummy.position.set(cx - Math.cos(yaw) * 0.285, 0.13, cz + Math.sin(yaw) * 0.285);
          _dummy.updateMatrix();
          carTailMesh.setMatrixAt(i, _dummy.matrix);

          _dummy.position.set(cx + Math.cos(yaw) * 0.285, 0.12, cz - Math.sin(yaw) * 0.285);
          _dummy.updateMatrix();
          carHeadMesh.setMatrixAt(i, _dummy.matrix);
        }
      }
      carBodyMesh.instanceMatrix.needsUpdate = true;
      carCabinMesh.instanceMatrix.needsUpdate = true;
      carTailMesh.instanceMatrix.needsUpdate = true;
      carHeadMesh.instanceMatrix.needsUpdate = true;
      if (carBodyMesh.instanceColor) carBodyMesh.instanceColor.needsUpdate = true;

      // Damped camera preset transitions (yield cleanly when user orbits with mouse/touch)
      const idleMs = performance.now() - lastInteractionTime;
      if (!userDragging && (p.preset === 'follow' || idleMs > 5500)) {
        if (p.preset === 'follow') {
          _camTargetPos.set(ambIntel.group.position.x - 4.4, 3.8, ambIntel.group.position.z + 6.4);
          _camTargetLook.set(ambIntel.group.position.x + 0.6, 0.4, ambIntel.group.position.z);
        } else if (p.preset === 'corridor') {
          _camTargetPos.set(-1.5, 5.4, 12.8);
          _camTargetLook.set(2.2, 0.6, 0.4);
        } else {
          const angle = 0.92 + Math.sin(elapsed * 0.14) * 0.14;
          _camTargetPos.set(Math.cos(angle) * 18.8 + 0.6, 9.8, Math.sin(angle) * 18.8);
          _camTargetLook.set(0.4, 0.7, 0.0);
        }
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camTargetPos.x, 2.8, delta);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camTargetPos.y, 2.8, delta);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camTargetPos.z, 2.8, delta);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camTargetLook.x, 2.8, delta);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camTargetLook.y, 2.8, delta);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camTargetLook.z, 2.8, delta);
      }
      controls.update();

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
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('end', onControlEnd);
      controls.dispose();
      scene.traverse((obj) => {
        if ((obj as THREE.Mesh).geometry) (obj as THREE.Mesh).geometry.dispose();
        const mat = (obj as THREE.Mesh).material;
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else if (mat) mat.dispose();
      });
      pack.all.forEach((t) => t.dispose());
      if (scene.environment) scene.environment.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) container.removeChild(renderer.domElement);
    };
  }, [showDock]);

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
    <div className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-[#2D3139] bg-[#131d2d]`}>
      <div ref={mountRef} className="w-full h-full cursor-grab active:cursor-grabbing" aria-label="Interactive 3D Digital Twin emergency corridor simulation" />
      <div className="absolute top-3 left-3 px-2.5 py-1 rounded bg-[#101826]/85 backdrop-blur-xs border border-[#334155] text-[10px] font-mono text-[#E5E7EB] pointer-events-none">
        SIMULATED 3D DIGITAL TWIN · {trafficLevel.toUpperCase()} TRAFFIC
        {hospitalRejection ? ' · REROUTE ACTIVE' : ''}
        {ambulanceBreakdown ? ' · FAULT STAGED' : ''}
        {networkOutage ? ' · OFFLINE LINK' : ''}
      </div>

      {showDock && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex flex-col items-center gap-1">
          <button
            onClick={() => setDockOpen((v) => !v)}
            className="px-2.5 py-0.5 rounded bg-[#1F242D]/90 border border-[#374151] text-[10px] font-medium text-[#D1D5DB] hover:text-white cursor-pointer"
          >
            {dockOpen ? 'Hide Camera Bar' : 'Show Camera Bar'}
          </button>
          {dockOpen && (
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#101826]/90 backdrop-blur-xs border border-[#374151]">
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
