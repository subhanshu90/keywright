import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Environment, Lightformer } from '@react-three/drei';
import { EffectComposer, Bloom } from '@react-three/postprocessing';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import * as THREE from 'three';
import type { Layout, PhysicalKey } from '../core/layouts';
import { softRoundRect } from './softShape';
import { LightEngine, gridOf, type LightState, type Rgb } from './effects';
import { stage } from '../ui/frame';
import { useTheme } from '../ui/theme';
import { usePrefs } from '../state/prefs';
import { MM_PER_U, type CaseModel } from '../boards/types';

export type View = 'hero' | 'top' | 'angled' | 'low';

export type LegendIcon = 'sun' | 'sunUp' | 'sunDown' | 'lock' | 'radio' | 'reset' | 'fx' | 'faster' | 'slower' | 'colour';

/**
 * What is printed on a keycap: the main legend, an optional shifted symbol beside it, and the Fn-layer
 * legend underneath (text and/or a small icon), like the real Hydra 10 caps.
 */
/** `ink`: always readable, whatever the key's light: dark legends on white caps, light ones on black caps,
 *  tinted with the key's colour (the key tester uses it on every key). */
export interface Legend { main: string; shift?: string; sub?: string; icon?: LegendIcon; tone?: 'normal' | 'accent' | 'muted' | 'changed' | 'ink' }

export type Finish = 'white' | 'black';

export interface Keyboard3DProps {
  layout: Layout;
  legend: (key: PhysicalKey) => Legend;
  light: LightState;
  finish?: Finish;
  /** real case and keycap measurements from the board profile */
  model?: CaseModel;
  view?: View;
  selected?: number | null;
  changed?: Set<number>;
  pressed?: Set<string>;
  /** Override a key's light (return true when `out` was filled). */
  tint?: (key: PhysicalKey, out: Rgb) => boolean;
  onSelect?: (index: number) => void;
  /** pointer released over a key (used for drag-and-drop assignment) */
  onDrop?: (index: number) => void;
  /** pointer pressed on a key, or dragged across it with the button held (per-key painting) */
  onStroke?: (index: number) => void;
  interactive?: boolean;
  tilt?: boolean;
  /** slow showcase orbit (connect screen) */
  orbit?: boolean;
  className?: string;
}

const KEY_GAP = 0.1;
/** Height of the case rim and the plate; everything else is measured from the board profile. */
const RIM = 0.06;
const U = (mm: number) => mm / MM_PER_U;

/** Case and keycap sizes in key units, from the profile's millimetre measurements. */
export interface Dims { capH: number; capBase: number; caseW: number; caseD: number; caseH: number; cx: number; cz: number; radius: number; bottom: number; top: number }
const DEFAULT_MODEL: CaseModel = { bezel: { top: 5, right: 5, bottom: 5, left: 5 }, height: 18, radius: 5, capHeight: 9.5, capLift: 2, colourways: ['black'] };
export function dimsFor(layout: Layout, model: CaseModel = DEFAULT_MODEL): Dims {
  const b = model.bezel;
  const caseH = U(model.height);
  const capH = U(model.capHeight);
  const capBase = RIM + U(model.capLift) + 0.03;
  return {
    capH, capBase, caseH,
    caseW: layout.width + U(b.left + b.right),
    caseD: layout.height + U(b.top + b.bottom),
    cx: U(b.right - b.left) / 2,
    cz: U(b.bottom - b.top) / 2,
    radius: Math.min(U(model.radius), caseH / 2 - 0.02),
    bottom: RIM - caseH,
    top: capBase + capH,
  };
}

/** The cap narrows towards its top face by this much on each side, and the top leans back slightly. */
const TAPER = 0.075;
const LEAN = 0.035;
const topW = (w: number) => w - KEY_GAP - 2 * TAPER - 0.06;
const TOP_D = 1 - KEY_GAP - 2 * TAPER - 0.06;
// Each view is a direction from the look-at point; the distance is solved so the board fits the page's frame.
const CAMERAS: Record<View, { dir: [number, number, number]; look: [number, number, number]; fov: number }> = {
  hero: { dir: [0, 8.4, 10.4], look: [0, -0.35, 0.35], fov: 28 },
  top: { dir: [0, 15.5, 2.3], look: [0, 0, 0.1], fov: 26 },
  angled: { dir: [-4.6, 6.4, 9.8], look: [0, -0.3, 0.2], fov: 28 },
  low: { dir: [-5.2, 3.4, 10.6], look: [0, -0.15, 0.1], fov: 26 },
};

// Materials for the two colourways the Hydra 10 is sold in.
const FINISH = {
  black: {
    cap: { color: '#19191c', roughness: 0.62, metalness: 0.05, clearcoat: 0.25, clearcoatRoughness: 0.55, sheen: 0.4, sheenRoughness: 0.8, sheenColor: '#3a3a40' },
    // same plastic shell as the white model, in black
    case: { color: '#1a1a1d', roughness: 0.42, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.35 },
    plate: '#0a0a0c', legendBase: 0.52, legendGain: 1.7, emissive: 0.075, bloomThreshold: 0.34, switchGlow: 1.8,
  },
  white: {
    cap: { color: '#ecebe6', roughness: 0.48, metalness: 0, clearcoat: 0.15, clearcoatRoughness: 0.6, sheen: 0, sheenRoughness: 1, sheenColor: '#ffffff' },
    case: { color: '#f1f0ec', roughness: 0.42, metalness: 0, clearcoat: 0.45, clearcoatRoughness: 0.35 },
    plate: '#f4f3ef', legendBase: 0.07, legendGain: 0.5, emissive: 0.1, bloomThreshold: 0.92, switchGlow: 1.05,
  },
} as const;

const geoCache = new Map<string, THREE.BufferGeometry>();
function capGeometry(w: number, CAP_H: number) {
  const k = `${Math.round(w * 100)}|${Math.round(CAP_H * 1000)}`;
  let g = geoCache.get(k);
  if (!g) {
    g = new RoundedBoxGeometry(w - KEY_GAP, CAP_H, 1 - KEY_GAP, 4, 0.11);
    // taper towards the top face and lean it back a touch, like a sculpted keycap
    const pos = g.attributes.position;
    const hw = (w - KEY_GAP) / 2, hd = (1 - KEY_GAP) / 2;
    for (let i = 0; i < pos.count; i++) {
      const t = (pos.getY(i) + CAP_H / 2) / CAP_H;
      pos.setX(i, pos.getX(i) * (hw - TAPER * t) / hw);
      pos.setZ(i, pos.getZ(i) * (hd - TAPER * t) / hd - LEAN * t);
    }
    g.computeVertexNormals();
    geoCache.set(k, g);
  }
  return g;
}

/** Small printed icons, drawn as strokes so they stay crisp. */
function drawIcon(g: CanvasRenderingContext2D, icon: LegendIcon, x: number, y: number, s: number) {
  g.save();
  g.translate(x, y);
  g.lineWidth = 1.7;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  const sun = (ox: number, r: number) => {
    g.beginPath(); g.arc(ox, 0, r, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.beginPath(); g.moveTo(ox + Math.cos(a) * r * 1.6, Math.sin(a) * r * 1.6); g.lineTo(ox + Math.cos(a) * r * 2.25, Math.sin(a) * r * 2.25); g.stroke();
    }
  };
  switch (icon) {
    case 'sun': sun(0, s * 0.2); break;
    case 'sunUp':
    case 'sunDown':
      sun(-s * 0.22, s * 0.17);
      g.beginPath(); g.moveTo(s * 0.3, 0); g.lineTo(s * 0.62, 0);
      if (icon === 'sunUp') { g.moveTo(s * 0.46, -s * 0.16); g.lineTo(s * 0.46, s * 0.16); }
      g.stroke();
      break;
    case 'lock':
      g.beginPath(); g.arc(0, -s * 0.08, s * 0.2, Math.PI, 0); g.stroke();
      g.beginPath(); g.roundRect(-s * 0.3, -s * 0.08, s * 0.6, s * 0.42, 2.5); g.stroke();
      break;
    case 'radio':
      for (let i = 1; i <= 3; i++) { g.beginPath(); g.arc(-s * 0.25, s * 0.18, s * 0.16 * i, -Math.PI * 0.5, 0); g.stroke(); }
      g.beginPath(); g.arc(-s * 0.25, s * 0.18, 1.4, 0, Math.PI * 2); g.fill();
      break;
    case 'reset':
      g.beginPath(); g.arc(0, 0, s * 0.28, -Math.PI * 0.35, Math.PI * 1.45); g.stroke();
      g.beginPath(); g.moveTo(s * 0.14, -s * 0.36); g.lineTo(s * 0.26, -s * 0.2); g.lineTo(s * 0.06, -s * 0.14); g.stroke();
      break;
    case 'fx':
      g.beginPath();
      g.moveTo(0, -s * 0.34); g.quadraticCurveTo(0, 0, s * 0.34, 0); g.quadraticCurveTo(0, 0, 0, s * 0.34);
      g.quadraticCurveTo(0, 0, -s * 0.34, 0); g.quadraticCurveTo(0, 0, 0, -s * 0.34); g.fill();
      break;
    case 'faster':
    case 'slower': {
      const d = icon === 'faster' ? 1 : -1;
      for (const o of [-0.14, 0.14]) { g.beginPath(); g.moveTo((o - 0.1 * d) * s, -s * 0.2); g.lineTo((o + 0.1 * d) * s, 0); g.lineTo((o - 0.1 * d) * s, s * 0.2); g.stroke(); }
      break;
    }
    case 'colour':
      g.beginPath(); g.arc(0, 0, s * 0.26, 0, Math.PI * 2); g.stroke();
      g.beginPath(); g.arc(0, 0, s * 0.26, Math.PI * 0.5, Math.PI * 1.5); g.fill();
      break;
  }
  g.restore();
}

function legendTexture(w: number, lg: Legend) {
  const px = 160;
  const cw = Math.round(px * topW(w));
  const ch = Math.round(px * TOP_D);
  const c = document.createElement('canvas');
  c.width = cw * 2; c.height = ch * 2;
  const g = c.getContext('2d')!;
  g.scale(2, 2);
  // glyphs are drawn white; the material colour tints them with the key's LED
  g.fillStyle = g.strokeStyle = '#ffffff';
  const alpha = lg.tone === 'muted' ? 0.32 : 1;
  g.globalAlpha = alpha;
  g.textBaseline = 'middle';
  const font = (size: number, weight = 500) => `${weight} ${size}px "Inter Variable", system-ui, sans-serif`;
  const lower = !!(lg.sub || lg.icon);
  const main = lg.main;
  const size = main.length <= 1 ? 30 : main.length <= 3 ? 22 : main.length <= 5 ? 18 : 14;
  // printed like the real caps: main legend top-left, the Fn legend underneath it
  const pad = 13;
  const my = ch * 0.33;
  if (main) {
    g.textAlign = 'left';
    g.font = font(size);
    g.fillText(main, pad, my);
    if (lg.shift) {
      const mw = g.measureText(main).width;
      g.globalAlpha = alpha * 0.8;
      g.font = font(Math.round(size * 0.62));
      g.fillText(lg.shift, pad + mw + size * 0.28, my - size * 0.06);
      g.globalAlpha = alpha;
    }
  }
  if (lower) {
    g.globalAlpha = alpha * 0.8;
    g.textAlign = 'left';
    const ly = main ? ch * 0.73 : ch / 2;
    let x = pad;
    if (lg.icon) { drawIcon(g, lg.icon, x + 10, ly, 24); x += 22; }
    if (lg.sub) {
      g.font = font(lg.sub.length > 4 ? 11.5 : 13);
      g.fillText(lg.sub, x, ly + 1);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

interface KeyProps {
  k: PhysicalKey;
  cx: number;
  cz: number;
  lg: Legend;
  finish: Finish;
  dims: Dims;
  colourRef: React.MutableRefObject<Float32Array>;
  slot: number;
  fontEpoch: number;
  selected: boolean;
  changed: boolean;
  pressed: boolean;
  interactive: boolean;
  onSelect?: (index: number) => void;
  onDrop?: (index: number) => void;
  onStroke?: (index: number) => void;
}

const WHITE = new THREE.Color('#ffffff');
const INK = new THREE.Color('#141416');
const AMBER = new THREE.Color('#f2c14e');
const AMBER_DEEP = new THREE.Color('#c07a10');
const MINT = new THREE.Color('#7ee2a8');

function Key({ k, cx, cz, lg, finish, dims, colourRef, slot, fontEpoch, selected, changed, pressed, interactive, onSelect, onDrop, onStroke }: KeyProps) {
  const group = useRef<THREE.Group>(null!);
  const glow = useRef<THREE.MeshBasicMaterial>(null!);
  const legendMat = useRef<THREE.MeshBasicMaterial>(null!);
  const halo = useRef<THREE.MeshBasicMaterial>(null!);
  const capMat = useRef<THREE.MeshPhysicalMaterial>(null!);
  const switchMat = useRef<THREE.MeshStandardMaterial>(null!);
  const [hover, setHover] = useState(false);
  const f = FINISH[finish];
  const white = finish === 'white';
  // the texture only changes with the text and whether it is dimmed; tones are applied as a colour each frame,
  // so switching pages (which changes tones) never redraws and re-uploads every legend
  const dim = lg.tone === 'muted';
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tex = useMemo(() => legendTexture(k.w, lg), [k.w, lg.main, lg.shift, lg.sub, lg.icon, dim, fontEpoch]);
  useEffect(() => () => tex.dispose(), [tex]);
  const geo = capGeometry(k.w, dims.capH);
  const { capH, capBase } = dims;
  const switchH = capBase - RIM + 0.03;

  useFrame((_, dt) => {
    const target = pressed ? -0.11 : hover && interactive ? 0.13 : selected ? 0.1 : 0;
    group.current.position.y = THREE.MathUtils.damp(group.current.position.y, target, pressed ? 30 : 14, dt);
    const c = colourRef.current;
    const r = c[slot * 3], gg = c[slot * 3 + 1], b = c[slot * 3 + 2];
    const peak = Math.max(r, gg, b);
    if (white) {
      // light spilling onto a white plate tints it rather than adding to it
      const n = peak > 0.001 ? 1 / peak : 0;
      glow.current.color.setRGB(r * n, gg * n, b * n);
      glow.current.opacity = Math.min(0.5, peak * 0.6);
    } else {
      glow.current.color.setRGB(r * 2.4, gg * 2.4, b * 2.4);
    }
    // shine-through legends: lit by the key's LED
    if (lg.tone === 'changed') legendMat.current.color.copy(white ? AMBER_DEEP : AMBER).multiplyScalar(white ? 1 : 1.3);
    else if (lg.tone === 'accent' && !peak) legendMat.current.color.copy(white ? INK : MINT);
    // printed ink on a white cap: a dark shade of the key's light, so it reads whether the key is lit or not
    else if (lg.tone === 'ink' && white) legendMat.current.color.setRGB(0.018 + r * 0.13, 0.018 + gg * 0.13, 0.02 + b * 0.13);
    else legendMat.current.color.setRGB(f.legendBase + r * f.legendGain, f.legendBase + gg * f.legendGain, f.legendBase * 0.97 + b * f.legendGain);
    capMat.current.emissive.setRGB(r * f.emissive, gg * f.emissive, b * f.emissive);
    // the switch housing under each floating cap glows with its LED
    switchMat.current.emissive.setRGB(r * f.switchGlow, gg * f.switchGlow, b * f.switchGlow);
    const want = selected ? 0.9 : changed ? 0.55 : hover && interactive ? 0.25 : 0;
    halo.current.opacity = THREE.MathUtils.damp(halo.current.opacity, want, 10, dt);
    halo.current.color.copy(changed && !selected ? (white ? AMBER_DEEP : AMBER) : white ? INK : WHITE);
  });

  const handlers = onStroke ? {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'crosshair'; if (e.buttons & 1) onStroke(k.index); },
    onPointerOut: () => { setHover(false); document.body.style.cursor = ''; },
    onPointerDown: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onStroke(k.index); },
  } : interactive ? {
    onPointerOver: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); setHover(true); document.body.style.cursor = 'pointer'; },
    onPointerOut: () => { setHover(false); document.body.style.cursor = ''; },
    onClick: (e: ThreeEvent<MouseEvent>) => { e.stopPropagation(); onSelect?.(k.index); },
    onPointerUp: (e: ThreeEvent<PointerEvent>) => { e.stopPropagation(); onDrop?.(k.index); },
  } : {};

  const blending = white ? THREE.NormalBlending : THREE.AdditiveBlending;
  return (
    <group position={[cx, 0, cz]}>
      {/* LED light between the keys, just above the plate */}
      <mesh rotation-x={-Math.PI / 2} position={[0, RIM + 0.008, 0]}>
        <planeGeometry args={[k.w - KEY_GAP + 0.22, 1 - KEY_GAP + 0.22]} />
        <meshBasicMaterial ref={glow} toneMapped={false} transparent opacity={white ? 0 : 0.6} blending={blending} depthWrite={false} />
      </mesh>
      {/* selection halo */}
      <mesh rotation-x={-Math.PI / 2} position={[0, RIM + 0.012, 0]}>
        <planeGeometry args={[k.w - KEY_GAP + 0.2, 1 - KEY_GAP + 0.2]} />
        <meshBasicMaterial ref={halo} toneMapped={false} transparent opacity={0} blending={blending} depthWrite={false} />
      </mesh>
      {/* switch housing */}
      <mesh position={[0, RIM + switchH / 2, 0]}>
        <boxGeometry args={[0.6, switchH, 0.6]} />
        <meshStandardMaterial ref={switchMat} color={white ? '#f2f1ec' : '#26262a'} roughness={0.5} toneMapped={false} />
      </mesh>
      <group ref={group}>
        <mesh geometry={geo} position={[0, capBase + capH / 2, 0]} castShadow {...handlers}>
          <meshPhysicalMaterial ref={capMat} {...f.cap} />
        </mesh>
        <mesh rotation-x={-Math.PI / 2} position={[0, capBase + capH + 0.004, -LEAN]}>
          <planeGeometry args={[topW(k.w), TOP_D]} />
          <meshBasicMaterial ref={legendMat} map={tex} transparent toneMapped={false} depthWrite={false} />
        </mesh>
      </group>
    </group>
  );
}

/**
 * Drag the board to tilt it a little; it springs back on release. Like drei's PresentationControls
 * (polar -0.08..0.16, azimuth ±0.3, snap), but it can be switched off without changing the scene tree.
 */
function Tilt({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const ref = useRef<THREE.Group>(null!);
  const size = useThree((s) => s.size);
  const drag = useRef({ on: false, x: 0, y: 0, rx: 0, ry: 0 });
  useFrame((_, dt) => {
    const d = drag.current;
    const tx = enabled && d.on ? d.rx : 0, ty = enabled && d.on ? d.ry : 0;
    ref.current.rotation.x = THREE.MathUtils.damp(ref.current.rotation.x, tx, 7, dt);
    ref.current.rotation.y = THREE.MathUtils.damp(ref.current.rotation.y, ty, 7, dt);
  });
  useEffect(() => {
    if (!enabled) drag.current.on = false;
  }, [enabled]);
  const onPointerDown = (e: ThreeEvent<PointerEvent>) => {
    if (e.button !== 0) return;
    const d = drag.current;
    Object.assign(d, { on: true, x: e.clientX, y: e.clientY, rx: 0, ry: 0 });
    const speed = 1.1;
    const move = (ev: PointerEvent) => {
      d.ry = THREE.MathUtils.clamp(((ev.clientX - d.x) / size.width) * Math.PI * speed, -0.3, 0.3);
      d.rx = THREE.MathUtils.clamp(((ev.clientY - d.y) / size.height) * Math.PI * speed, -0.08, 0.16);
    };
    const up = () => { d.on = false; window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', up); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };
  return <group ref={ref} onPointerDown={enabled ? onPointerDown : undefined}>{children}</group>;
}

const _cam = new THREE.PerspectiveCamera();
const _p = new THREE.Vector3();
/** Smallest distance (along the view direction) at which every corner of the board sits inside ±limX/±limY in NDC. */
function fitDistance(view: View, aspect: number, width: number, depth: number, limX: number, limY: number, yMin = -0.45, yMax = 0.8) {
  const c = CAMERAS[view];
  _cam.fov = c.fov; _cam.aspect = aspect; _cam.near = 0.1; _cam.far = 300; _cam.clearViewOffset(); _cam.updateProjectionMatrix();
  const look = new THREE.Vector3(...c.look);
  const dir = new THREE.Vector3(...c.dir).normalize();
  const corners: THREE.Vector3[] = [];
  for (const x of [-width / 2, width / 2]) for (const y of [yMin, yMax]) for (const z of [-depth / 2, depth / 2]) corners.push(new THREE.Vector3(x, y, z));
  let lo = 3, hi = 140;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    _cam.position.copy(dir).multiplyScalar(mid).add(look);
    _cam.lookAt(look);
    _cam.updateMatrixWorld();
    const fits = corners.every((k) => { _p.copy(k).project(_cam); return Math.abs(_p.x) < limX && Math.abs(_p.y) < limY; });
    if (fits) hi = mid; else lo = mid;
  }
  return hi;
}

/** Follows the page's frame: fits the board inside it and shifts the projection so the board is centred there. */
function CameraRig({ view, width, depth, yMin, yMax, orbit }: { view: View; width: number; depth: number; yMin: number; yMax: number; orbit?: boolean }) {
  const { camera, pointer, size } = useThree();
  const st = useRef({ ready: false, cx: 0, cy: 0, dist: 20, fx: 0.5, fy: 0.42 });
  const fit = useRef({ key: '', dist: 20 });
  const look = useRef(new THREE.Vector3(...CAMERAS[view].look));
  const target = useMemo(() => new THREE.Vector3(), []);
  const want = useMemo(() => new THREE.Vector3(), []);
  const dir = useMemo(() => new THREE.Vector3(), []);
  const reduced = useMemo(() => matchMedia('(prefers-reduced-motion: reduce)').matches, []);

  useFrame(({ clock }, rawDt) => {
    const dt = Math.min(rawDt, 0.05);
    const W = size.width, H = size.height;
    let tx = W / 2, ty = H * 0.45, tw = W * 0.8, th = H * 0.55;
    const el = stage.frame;
    if (el?.isConnected) {
      const r = el.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) { tx = r.left + r.width / 2; ty = r.top + r.height / 2; tw = r.width; th = r.height; }
    }
    const key = `${view}|${Math.round(tw)}|${Math.round(th)}|${W}|${H}|${width}|${depth}`;
    if (fit.current.key !== key) fit.current = { key, dist: fitDistance(view, W / H, width, depth, (tw / W) * 0.9, (th / H) * 0.9, yMin, yMax + 0.15) };

    const s = st.current;
    const damp = THREE.MathUtils.damp;
    if (!s.ready) { s.ready = true; s.cx = tx; s.cy = ty; s.dist = fit.current.dist * 1.25; }
    s.cx = damp(s.cx, tx, 3.6, dt);
    s.cy = damp(s.cy, ty, 3.6, dt);
    s.dist = damp(s.dist, fit.current.dist, 3, dt);

    const c = CAMERAS[view];
    target.set(...c.look);
    dir.set(...c.dir).normalize();
    if (orbit && !reduced) dir.applyAxisAngle(THREE.Object3D.DEFAULT_UP, Math.sin(clock.getElapsedTime() * 0.16) * 0.42);
    want.copy(dir).multiplyScalar(s.dist).add(target);
    if ((view === 'hero' || orbit) && !reduced) {
      want.x += THREE.MathUtils.clamp(pointer.x, -1, 1) * 0.8;
      want.y += THREE.MathUtils.clamp(pointer.y, -1, 1) * 0.4;
    }
    const k = 1 - Math.exp(-3.2 * dt);
    camera.position.lerp(want, k);
    look.current.lerp(target, k);
    camera.lookAt(look.current);
    const pc = camera as THREE.PerspectiveCamera;
    pc.fov = damp(pc.fov, c.fov, 3.2, dt);
    pc.setViewOffset(W, H, W / 2 - s.cx, H / 2 - s.cy, W, H);
    pc.updateProjectionMatrix();

    // the studio light follows the keyboard
    const fx = (s.cx / W) * 100, fy = (s.cy / H) * 100;
    if (stage.backdrop && (Math.abs(fx - s.fx) > 0.05 || Math.abs(fy - s.fy) > 0.05)) {
      s.fx = fx; s.fy = fy;
      stage.backdrop.style.setProperty('--fx', `${fx.toFixed(2)}%`);
      stage.backdrop.style.setProperty('--fy', `${fy.toFixed(2)}%`);
    }
  });
  return null;
}

function Board(props: Keyboard3DProps) {
  const { layout, legend, light, selected, changed, pressed, tint, onSelect, onDrop, onStroke, interactive = true, finish = 'white', model } = props;
  const dims = useMemo(() => dimsFor(layout, model), [layout, model]);
  const f = FINISH[finish];
  const colourRef = useRef(new Float32Array(layout.keys.length * 3));
  const scratch = useMemo<Rgb>(() => [0, 0, 0], []);
  // a replica of the keyboard's own lighting engine drives the LEDs
  const engine = useMemo(() => new LightEngine(), []);
  const grid = useMemo(() => layout.keys.map((k) => gridOf(k)), [layout]);
  useEffect(() => { engine.setCells(grid.filter((_, i) => layout.keys[i].code)); }, [engine, grid, layout]);
  useEffect(() => { engine.setLight(light); }, [engine, light]);

  // physical key presses feed the reactive effects
  const lastPressed = useRef<Set<string>>(new Set());
  useEffect(() => {
    const now = new Set(pressed);
    layout.keys.forEach((k, i) => {
      if (!k.code) return;
      const was = lastPressed.current.has(k.code), is = now.has(k.code);
      if (was !== is) engine.input(grid[i].x, grid[i].y, is);
    });
    lastPressed.current = now;
  }, [pressed, layout, grid, engine]);

  useFrame((_, dt) => {
    engine.advance(dt);
    layout.keys.forEach((k, i) => {
      if (!tint?.(k, scratch)) engine.read(grid[i].x, grid[i].y, scratch);
      colourRef.current.set(scratch, i * 3);
    });
  });

  const halfW = layout.width / 2;
  const halfH = layout.height / 2;
  const caseGeo = useMemo(() => new RoundedBoxGeometry(dims.caseW, dims.caseH, dims.caseD, 8, dims.radius), [dims]);
  const badge = model?.badge;
  const [fontEpoch, setFontEpoch] = useState(0);
  useEffect(() => { document.fonts?.ready.then(() => setFontEpoch(1)); }, []);
  return (
    <group>
      {/* case */}
      <mesh position={[dims.cx, RIM - dims.caseH / 2, dims.cz]} geometry={caseGeo} receiveShadow castShadow>
        <meshPhysicalMaterial {...f.case} />
      </mesh>
      {/* coloured tab on the front edge */}
      {badge && (
        <mesh position={[dims.cx + dims.caseW / 2 - U(badge.fromRight + badge.width / 2), RIM - dims.caseH * 0.45, dims.cz + dims.caseD / 2 + 0.006]}>
          <boxGeometry args={[U(badge.width), U(badge.height), 0.02]} />
          <meshStandardMaterial color={badge.colour} roughness={0.45} />
        </mesh>
      )}
      {/* plate */}
      <mesh position={[0, RIM + 0.002, 0]} rotation-x={-Math.PI / 2}>
        <planeGeometry args={[layout.width + 0.12, layout.height + 0.12]} />
        <meshStandardMaterial color={f.plate} roughness={finish === 'white' ? 0.8 : 0.95} />
      </mesh>
      {layout.keys.map((k, i) => (
        <Key
          key={k.id}
          k={k}
          slot={i}
          fontEpoch={fontEpoch}
          cx={k.x + k.w / 2 - halfW}
          cz={k.y + 0.5 - halfH}
          lg={legend(k)}
          finish={finish}
          dims={dims}
          colourRef={colourRef}
          selected={selected === k.index}
          changed={!!changed?.has(k.index)}
          pressed={!!(k.code && pressed?.has(k.code))}
          interactive={interactive}
          onSelect={onSelect}
          onDrop={onDrop}
          onStroke={onStroke}
        />
      ))}
    </group>
  );
}

/** A blurred rounded rectangle, drawn once, used as a soft studio shadow under the case. */
function shadowTexture(blur: number) {
  const W = 512, H = 256, inset = Math.round(blur * 2.5);
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d')!;
  const img = g.createImageData(W, H);
  softRoundRect(W, H, inset, 36, blur).forEach((a, i) => { img.data[i * 4 + 3] = a; });
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c);
  return { t, fx: (W - inset * 2) / W, fy: (H - inset * 2) / H };
}

function SoftShadow({ width, depth, y }: { width: number; depth: number; y: number }) {
  const light = useTheme((s) => s.theme) === 'light';
  const tight = useMemo(() => shadowTexture(9), []);
  const wide = useMemo(() => shadowTexture(34), []);
  useEffect(() => () => { tight.t.dispose(); wide.t.dispose(); }, [tight, wide]);
  return (
    <group position={[0, y - 0.005, 0]} rotation-x={-Math.PI / 2}>
      <mesh position={[0, 0.25, -0.002]} renderOrder={-2}>
        <planeGeometry args={[(width + 2.4) / wide.fx, (depth + 2.2) / wide.fy]} />
        <meshBasicMaterial map={wide.t} transparent depthWrite={false} opacity={light ? 0.3 : 0.6} toneMapped={false} />
      </mesh>
      <mesh renderOrder={-1}>
        <planeGeometry args={[(width + 0.2) / tight.fx, (depth + 0.2) / tight.fy]} />
        <meshBasicMaterial map={tight.t} transparent depthWrite={false} opacity={light ? 0.55 : 0.9} toneMapped={false} />
      </mesh>
    </group>
  );
}

export default function Keyboard3D(props: Keyboard3DProps) {
  const view = props.view ?? 'hero';
  const finish = props.finish ?? 'white';
  const dims = useMemo(() => dimsFor(props.layout, props.model), [props.layout, props.model]);
  // 3D quality from Settings: low drops the glow and shadow maps for slower graphics chips
  const perf = usePrefs((p) => p.performance);
  const dpr: [number, number] = perf === 'low' ? [1, 1] : perf === 'high' ? [1, 2] : [1, 1.6];
  return (
    <div className={props.className}>
      <Canvas key={perf} shadows={perf !== 'low'} dpr={dpr} camera={{ position: [0, 14, 22], fov: CAMERAS[view].fov }} gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }}>
        <Suspense fallback={null}>
          <ambientLight intensity={0.22} />
          <directionalLight position={[3, 11, 7]} intensity={1.25} castShadow shadow-mapSize={[1024, 1024]} />
          <Environment resolution={perf === 'low' ? 64 : 256}>
            {/* overhead softbox, a long rim strip behind and a dim fill: a neutral product studio */}
            <Lightformer intensity={2.6} position={[0, 7, 2]} rotation-x={Math.PI / 2} scale={[10, 6, 1]} color="#ffffff" />
            <Lightformer intensity={3.2} position={[0, 3, -8]} scale={[18, 1.2, 1]} color="#f4efe6" />
            <Lightformer intensity={0.7} position={[-8, 2, 3]} rotation-y={Math.PI / 2} scale={[6, 4, 1]} color="#dfe3ea" />
            <Lightformer intensity={0.5} position={[8, 1.5, 4]} rotation-y={-Math.PI / 2} scale={[5, 3, 1]} color="#ffffff" />
          </Environment>
          <CameraRig view={view} width={dims.caseW} depth={dims.caseD} yMin={dims.bottom} yMax={dims.top} orbit={props.orbit} />
          {/* always the same tree: toggling tilt between pages must not remount the board (every key, legend
              texture and the lighting engine would be rebuilt on each page switch) */}
          <Tilt enabled={!!props.tilt}>
            <Board key={finish} {...props} />
          </Tilt>
          <SoftShadow width={dims.caseW} depth={dims.caseD} y={dims.bottom} />
          {perf !== 'low' && (
            <EffectComposer>
              <Bloom mipmapBlur intensity={finish === 'white' ? 0.7 : 0.95} luminanceThreshold={FINISH[finish].bloomThreshold} luminanceSmoothing={0.22} radius={0.72} />
            </EffectComposer>
          )}
        </Suspense>
      </Canvas>
    </div>
  );
}
