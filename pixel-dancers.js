/**
 * LyricWave fullscreen cinematic 32-bit Pixel Dancers Stage
 *
 * Replaces the heavy projectM (WASM + WebGL 2) visualizer with a crisp, zero-dependency
 * 32-bit pixel-art rooftop/club/alley stage rendered in a dedicated floor zone strictly
 * below the lyrics (zero overlap with subtitles).
 *
 * Features
 *  - Auto-choreography (groove / house / hype) driven by live energy, beat, vocal & BPM.
 *  - Realistic 7-heads-tall pixel silhouettes with dual-tone concert rim lighting,
 *    flowing secondary-motion coat hem & hair, and wet floor reflections.
 *  - Bayer 4x4 dithered horizon glow, parallax clouds, sweeping spotlights, animated
 *    DJ booth LED EQ & turntables, and floating bokeh/sparks.
 *  - Venue switcher: 'rooftop' (default), 'club', 'alley'.
 *  - Tap-to-drop pulse (`triggerDrop()`), responsive 3-vs-5 crew, reduced-motion safe,
 *    and automatic theme sync (including Wrapped 2026 palettes & Adaptive CSS colors).
 */

const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

const SKYLINE = [
  { x: 0.00, w: 0.07, h: 0.42 }, { x: 0.06, w: 0.05, h: 0.62 },
  { x: 0.11, w: 0.09, h: 0.34 }, { x: 0.19, w: 0.06, h: 0.56 },
  { x: 0.25, w: 0.08, h: 0.72 }, { x: 0.32, w: 0.07, h: 0.40 },
  { x: 0.39, w: 0.10, h: 0.58 }, { x: 0.48, w: 0.06, h: 0.78 },
  { x: 0.54, w: 0.09, h: 0.46 }, { x: 0.62, w: 0.07, h: 0.66 },
  { x: 0.69, w: 0.08, h: 0.38 }, { x: 0.76, w: 0.06, h: 0.60 },
  { x: 0.82, w: 0.09, h: 0.50 }, { x: 0.90, w: 0.11, h: 0.36 },
];

export const VENUES = ['rooftop', 'club', 'alley'];

export const PALETTES = {
  indigo: {
    city: '#131220', cityLit: '#3E3A6D',
    c1: '#CCEC74', c2: '#A0A0F4', c3: '#F4948C',
    floor: '#0D0C12', floorMid: '#191728',
    skin: ['#5E3A2E', '#9C6850', '#CC967A'],
    suits: [
      { top: '#24223B', shade: '#141224', rimL: '#A0A0F4', rimR: '#CCEC74', pants: '#13121C', shoe: '#CCEC74', hair: '#121018', acc: '#F4948C', s: 0, style: 'hoodie' },
      { top: '#3B252E', shade: '#21141A', rimL: '#F4948C', rimR: '#CCEC74', pants: '#161420', shoe: '#FFFFFF', hair: '#211514', acc: '#A0A0F4', s: 1, style: 'longcoat' },
      { top: '#1E2A21', shade: '#101712', rimL: '#CCEC74', rimR: '#A0A0F4', pants: '#111316', shoe: '#CCEC74', hair: '#0E0D14', acc: '#CCEC74', s: 2, style: 'dj' },
      { top: '#2E2949', shade: '#19162B', rimL: '#A0A0F4', rimR: '#F4948C', pants: '#14131D', shoe: '#F4948C', hair: '#1B1316', acc: '#CCEC74', s: 1, style: 'crop' },
      { top: '#22283A', shade: '#121622', rimL: '#A0A0F4', rimR: '#CCEC74', pants: '#101218', shoe: '#A0A0F4', hair: '#14131A', acc: '#F4948C', s: 0, style: 'bomber' },
    ],
  },
  'coral-prism': {
    city: '#161511', cityLit: '#4E5426',
    c1: '#F8715F', c2: '#CFF6FC', c3: '#989CFB',
    floor: '#0F0E0D', floorMid: '#1F1D18',
    skin: ['#5E392E', '#9C664C', '#CC967A'],
    suits: [
      { top: '#3D2220', shade: '#211211', rimL: '#F8715F', rimR: '#CFF6FC', pants: '#141314', shoe: '#CFF6FC', hair: '#141010', acc: '#989CFB', s: 0, style: 'hoodie' },
      { top: '#232B38', shade: '#131820', rimL: '#CFF6FC', rimR: '#F8715F', pants: '#131418', shoe: '#F8715F', hair: '#211614', acc: '#F8715F', s: 1, style: 'longcoat' },
      { top: '#2C2A45', shade: '#181726', rimL: '#989CFB', rimR: '#F8715F', pants: '#13121A', shoe: '#FFFFFF', hair: '#0F0E12', acc: '#CFF6FC', s: 2, style: 'dj' },
      { top: '#3C361D', shade: '#221E10', rimL: '#F8715F', rimR: '#CFF6FC', pants: '#151412', shoe: '#989CFB', hair: '#1F1512', acc: '#CFF6FC', s: 1, style: 'crop' },
      { top: '#243030', shade: '#131A1A', rimL: '#CFF6FC', rimR: '#989CFB', pants: '#111414', shoe: '#F8715F', hair: '#121112', acc: '#F8715F', s: 0, style: 'bomber' },
    ],
  },
  'neon-contour': {
    city: '#121215', cityLit: '#4C2D2B',
    c1: '#14D66B', c2: '#A4DEF8', c3: '#B16254',
    floor: '#0B0C0E', floorMid: '#181A1F',
    skin: ['#5B372D', '#99644C', '#C99478'],
    suits: [
      { top: '#142E22', shade: '#0A1912', rimL: '#14D66B', rimR: '#A4DEF8', pants: '#101314', shoe: '#14D66B', hair: '#101014', acc: '#A4DEF8', s: 0, style: 'hoodie' },
      { top: '#1D2D3E', shade: '#101924', rimL: '#A4DEF8', rimR: '#14D66B', pants: '#111418', shoe: '#FFFFFF', hair: '#1B1414', acc: '#14D66B', s: 1, style: 'longcoat' },
      { top: '#331F1E', shade: '#1C1110', rimL: '#B16254', rimR: '#14D66B', pants: '#121214', shoe: '#A4DEF8', hair: '#0E0D10', acc: '#14D66B', s: 2, style: 'dj' },
      { top: '#182F2C', shade: '#0D1A18', rimL: '#A4DEF8', rimR: '#B16254', pants: '#111416', shoe: '#B16254', hair: '#1D1412', acc: '#14D66B', s: 1, style: 'crop' },
      { top: '#1E272B', shade: '#101518', rimL: '#14D66B', rimR: '#A4DEF8', pants: '#0E1113', shoe: '#A4DEF8', hair: '#101114', acc: '#B16254', s: 0, style: 'bomber' },
    ],
  },
};

export function resolvePalette(theme, cssVars = null) {
  const base = PALETTES[theme] || PALETTES.indigo;
  if (theme !== 'adaptive' || !cssVars) return base;
  const c1 = cssVars.c1 || base.c1;
  const c2 = cssVars.c2 || base.c2;
  const c3 = cssVars.c3 || base.c3;
  return {
    ...base,
    c1, c2, c3,
    suits: base.suits.map((s, i) => ({
      ...s,
      rimL: i % 2 === 0 ? c2 : c3,
      rimR: c1,
      acc: i % 2 === 0 ? c1 : c2,
      shoe: i === 2 ? c1 : (i % 2 === 0 ? c2 : '#FFFFFF'),
    })),
  };
}

export function pickDancerCount(width, pref = 'auto') {
  if (pref === 3 || pref === '3') return 3;
  if (pref === 5 || pref === '5') return 5;
  return width < 340 ? 3 : 5;
}

export function pickChoreoVibe(energy = 0, bpm = 0, isPlaying = true) {
  if (!isPlaying) return 'idle';
  if (energy > 0.68 || bpm >= 136) return 'hype';
  if (energy > 0.34 || bpm >= 112) return 'house';
  return 'groove';
}

const VIBE_CFG = {
  idle:   { bounce: 0.7, sway: 1.0, armAmp: 0.16, step: 0.4 },
  groove: { bounce: 1.8, sway: 2.2, armAmp: 0.45, step: 1.8 },
  house:  { bounce: 2.6, sway: 3.1, armAmp: 0.85, step: 3.0 },
  hype:   { bounce: 3.8, sway: 3.8, armAmp: 1.25, step: 4.0 },
};

const MAX_SPARKS = 28;
const MAX_MOTES = 18;
const MAX_RAIN = 26;
const DEFAULT_BPM = 116;

function clamp01(v) {
  return v > 1 ? 1 : v > 0 ? v : 0;
}

function defaultNow() {
  try {
    if (typeof performance !== 'undefined' && typeof performance.now === 'function') return performance.now();
  } catch { /* ignore */ }
  return Date.now();
}

function readThemeInfo() {
  try {
    const el = document.documentElement;
    const theme = el?.dataset?.theme || 'indigo';
    if (theme === 'adaptive' && typeof getComputedStyle === 'function') {
      const cs = getComputedStyle(el);
      const c1 = cs.getPropertyValue('--accent').trim() || cs.getPropertyValue('--wave-1').trim();
      const c2 = cs.getPropertyValue('--wave-2').trim();
      const c3 = cs.getPropertyValue('--wave-3').trim();
      return { theme, cssVars: { c1, c2, c3 } };
    }
    return { theme, cssVars: null };
  } catch {
    return { theme: 'indigo', cssVars: null };
  }
}

function prefersReducedMotion() {
  try {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

// Crisp integer pixel primitives (zero blurry AA)
function pxLine(ctx, x0, y0, x1, y1, t, col) {
  x0 = Math.round(x0); y0 = Math.round(y0);
  x1 = Math.round(x1); y1 = Math.round(y1);
  const dx = x1 - x0;
  const dy = y1 - y0;
  const steps = Math.max(1, Math.abs(dx), Math.abs(dy));
  const h = Math.floor(t / 2);
  ctx.fillStyle = col;
  for (let i = 0; i <= steps; i++) {
    ctx.fillRect(Math.round(x0 + (dx * i) / steps) - h, Math.round(y0 + (dy * i) / steps) - h, t, t);
  }
}

function pxPoly(ctx, pts, col) {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  minY = Math.floor(minY);
  maxY = Math.ceil(maxY);
  ctx.fillStyle = col;
  for (let y = minY; y <= maxY; y++) {
    const xs = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) {
        xs.push(a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y));
      }
    }
    xs.sort((u, v) => u - v);
    for (let i = 0; i + 1 < xs.length; i += 2) {
      const s = Math.round(xs[i]);
      const e = Math.round(xs[i + 1]);
      if (e >= s) ctx.fillRect(s, y, e - s + 1, 1);
    }
  }
}

function pxEllipse(ctx, cx, cy, rx, ry, col) {
  cx = Math.round(cx);
  cy = Math.round(cy);
  const iry = Math.ceil(ry);
  ctx.fillStyle = col;
  for (let y = -iry; y <= iry; y++) {
    const ny = y / ry;
    if (ny * ny > 1) continue;
    const hw = Math.round(rx * Math.sqrt(1 - ny * ny));
    if (hw > 0) ctx.fillRect(cx - hw, cy + y, hw * 2, 1);
  }
}

function drawDitherGlow(ctx, w, yTop, yBot, col) {
  ctx.fillStyle = col;
  const h = Math.max(1, yBot - yTop);
  for (let y = yTop; y < yBot; y++) {
    const thresh = ((y - yTop) / h) * 14;
    const row = BAYER4[y & 3];
    for (let x = 0; x < w; x++) {
      if (row[x & 3] < thresh) ctx.fillRect(x, y, 1, 1);
    }
  }
}

export function poseDancer(t, cfg, beat, drop, idx, isDJ = false, vocal = 0) {
  const p = t * Math.PI * 2 + idx * 0.48;
  const g = Math.sin(p);
  const c = Math.cos(p);
  const dbl = Math.sin(p * 2);

  // Subtle pocket dip on every beat + drop lift
  const dip = (0.5 - 0.5 * Math.cos(p * 2)) * (cfg.bounce + beat * 2.2);
  const jump = drop * 11 * (0.8 + 0.2 * Math.cos(idx));
  const hipX = isDJ ? g * 1.4 : g * cfg.sway;
  const hipY = -27 + dip - jump;
  const shX = isDJ ? g * 1.8 : hipX - g * 1.8;
  const shY = hipY - 17 + Math.abs(dbl) * 0.8;
  const headX = shX + (isDJ ? dbl * 1.2 : g * 1.2);
  const headY = shY - 6.8 + dip * 0.7;

  const shW = 5.4;
  const lSh = { x: shX - shW, y: shY + c * 0.9 };
  const rSh = { x: shX + shW, y: shY - c * 0.9 };
  const lHip = { x: hipX - 3.6, y: hipY };
  const rHip = { x: hipX + 3.6, y: hipY };

  let lEl;
  let lWr;
  let rEl;
  let rWr;
  const lift = drop * 1.25 + (vocal > 0.65 ? (vocal - 0.65) * 1.2 : 0);
  if (isDJ) {
    lEl = { x: lSh.x - 4.5, y: lSh.y + 6.5 };
    lWr = { x: lEl.x + 2.5 + g * 1.8, y: lEl.y + 2.0 };
    const rUp = lift + 0.35 + 0.35 * c;
    rEl = { x: rSh.x + 5.2, y: rSh.y + 2 - rUp * 7 };
    rWr = { x: rEl.x + 2.2 + dbl * 1.2, y: rEl.y - 2 - rUp * 6 };
  } else {
    const aL = (idx % 2 === 0 ? 0.55 + c * 0.55 : 0.95 + g * 0.4) * cfg.armAmp + lift;
    const aR = (idx % 2 === 0 ? 0.55 - c * 0.55 : 0.95 - g * 0.4) * cfg.armAmp + lift;
    lEl = { x: lSh.x - Math.cos(0.3 - aL * 0.35) * 7.4, y: lSh.y + Math.sin(0.9 - aL * 0.75) * 7.6 };
    lWr = { x: lEl.x - Math.cos(0.1 - aL * 0.75) * 7.2, y: lEl.y + Math.sin(0.6 - aL * 1.15) * 7.2 };
    rEl = { x: rSh.x + Math.cos(0.3 - aR * 0.35) * 7.4, y: rSh.y + Math.sin(0.9 - aR * 0.75) * 7.6 };
    rWr = { x: rEl.x + Math.cos(0.1 - aR * 0.75) * 7.2, y: rEl.y + Math.sin(0.6 - aR * 1.15) * 7.2 };
  }

  const stL = isDJ ? 0 : Math.max(0, g) * cfg.step;
  const stR = isDJ ? 0 : Math.max(0, -g) * cfg.step;
  const lFoot = { x: lHip.x - 1.8 - stL * 0.55, y: -jump - stL * 0.6 };
  const rFoot = { x: rHip.x + 1.8 + stR * 0.55, y: -jump - stR * 0.6 };
  const lKnee = { x: (lHip.x + lFoot.x) / 2 - 1.0, y: (lHip.y + lFoot.y) / 2 - stL * 0.5 };
  const rKnee = { x: (rHip.x + rFoot.x) / 2 + 1.0, y: (rHip.y + rFoot.y) / 2 - stR * 0.5 };

  return { g, dip, jump, hipX, hipY, shX, shY, headX, headY, lSh, rSh, lHip, rHip, lEl, rEl, lWr, rWr, lKnee, rKnee, lFoot, rFoot };
}

function drawStylishDancer(ctx, sk, cx, floorY, suit, pal, hemLag, isRefl = false) {
  ctx.save();
  ctx.translate(Math.round(cx), Math.round(floorY));
  if (isRefl) {
    ctx.scale(1, -0.34);
    ctx.globalAlpha = 0.24;
  }
  const skin = pal.skin[suit.s];

  // Back arm
  pxLine(ctx, sk.lSh.x, sk.lSh.y, sk.lEl.x, sk.lEl.y, 4, suit.shade);
  pxLine(ctx, sk.lEl.x, sk.lEl.y, sk.lWr.x, sk.lWr.y, 3, suit.shade);
  pxEllipse(ctx, sk.lWr.x, sk.lWr.y, 1.5, 1.4, pal.skin[0]);

  // Legs
  const legW = suit.style === 'hoodie' || suit.style === 'bomber' ? 5 : 4;
  pxLine(ctx, sk.lHip.x, sk.lHip.y, sk.lKnee.x, sk.lKnee.y, legW, suit.pants);
  pxLine(ctx, sk.lKnee.x, sk.lKnee.y, sk.lFoot.x, sk.lFoot.y - 2, 4, suit.pants);
  pxLine(ctx, sk.rHip.x, sk.rHip.y, sk.rKnee.x, sk.rKnee.y, legW, suit.pants);
  pxLine(ctx, sk.rKnee.x, sk.rKnee.y, sk.rFoot.x, sk.rFoot.y - 2, 4, suit.pants);
  if (!isRefl) {
    pxLine(ctx, sk.lHip.x - 2, sk.lHip.y + 1, sk.lKnee.x - 2, sk.lKnee.y, 1, suit.rimL);
    pxLine(ctx, sk.rHip.x + 2, sk.rHip.y + 1, sk.rKnee.x + 2, sk.rKnee.y, 1, suit.rimR);
  }

  // Sneakers with midsole
  ctx.fillStyle = suit.shoe;
  ctx.fillRect(Math.round(sk.lFoot.x - 3), Math.round(sk.lFoot.y - 2), 6, 2);
  ctx.fillRect(Math.round(sk.rFoot.x - 2), Math.round(sk.rFoot.y - 2), 6, 2);
  ctx.fillStyle = '#EAEAF2';
  ctx.fillRect(Math.round(sk.lFoot.x - 3), Math.round(sk.lFoot.y - 1), 6, 1);
  ctx.fillRect(Math.round(sk.rFoot.x - 2), Math.round(sk.rFoot.y - 1), 6, 1);

  // Torso with secondary-motion hem lag
  const hemFlare = suit.style === 'longcoat' ? 9 : (suit.style === 'crop' ? -2 : 2);
  const hemSway = suit.style === 'longcoat' ? hemLag * 2.8 : hemLag * 0.5;
  pxPoly(ctx, [
    { x: sk.lSh.x - 1, y: sk.lSh.y - 1 },
    { x: sk.rSh.x + 1, y: sk.rSh.y - 1 },
    { x: sk.rHip.x + 1 + hemSway, y: sk.rHip.y + hemFlare },
    { x: sk.lHip.x - 1 + hemSway, y: sk.lHip.y + hemFlare },
  ], suit.shade);
  pxPoly(ctx, [
    { x: sk.lSh.x, y: sk.lSh.y },
    { x: sk.shX + 1.5, y: sk.shY },
    { x: sk.hipX + 1 + hemSway * 0.6, y: sk.hipY + hemFlare * 0.7 },
    { x: sk.lHip.x, y: sk.lHip.y },
  ], suit.top);

  if (!isRefl && (suit.style === 'bomber' || suit.style === 'hoodie')) {
    pxLine(ctx, sk.lSh.x + 2, sk.lSh.y + 1, sk.rHip.x - 1, sk.rHip.y - 2, 1, suit.acc);
  }
  if (!isRefl) {
    pxLine(ctx, sk.lSh.x - 1, sk.lSh.y - 1, sk.shX - 2, sk.shY - 1, 1, suit.rimL);
    pxLine(ctx, sk.shX + 2, sk.shY - 1, sk.rSh.x + 1, sk.rSh.y - 1, 1, suit.rimR);
  }

  // Front arm
  pxLine(ctx, sk.rSh.x, sk.rSh.y, sk.rEl.x, sk.rEl.y, 4, suit.top);
  pxLine(ctx, sk.rEl.x, sk.rEl.y, sk.rWr.x, sk.rWr.y, 3, suit.top);
  if (!isRefl) pxLine(ctx, sk.rSh.x + 1, sk.rSh.y - 1, sk.rEl.x + 1, sk.rEl.y - 1, 1, suit.rimR);
  pxEllipse(ctx, sk.rWr.x, sk.rWr.y, 1.5, 1.4, skin);

  // Neck + realistic head
  ctx.fillStyle = pal.skin[0];
  ctx.fillRect(Math.round(sk.shX - 1), Math.round(sk.shY - 3), 3, 3);
  pxEllipse(ctx, sk.headX, sk.headY, 3.1, 3.6, skin);

  if (suit.style === 'dj') {
    pxEllipse(ctx, sk.headX, sk.headY - 1.8, 3.4, 2.0, suit.hair);
    ctx.fillStyle = suit.acc;
    ctx.fillRect(Math.round(sk.headX - 4), Math.round(sk.headY - 2), 1, 3);
    ctx.fillRect(Math.round(sk.headX + 3), Math.round(sk.headY - 2), 1, 3);
    ctx.fillRect(Math.round(sk.headX - 3), Math.round(sk.headY - 4), 6, 1);
  } else if (suit.style === 'longcoat') {
    const hw = hemLag * 2.4;
    pxEllipse(ctx, sk.headX, sk.headY - 1.5, 3.6, 2.4, suit.hair);
    pxPoly(ctx, [
      { x: sk.headX - 3.4, y: sk.headY - 1 }, { x: sk.headX - 1, y: sk.headY },
      { x: sk.headX - 3.2 + hw, y: sk.headY + 8 }, { x: sk.headX - 5.2 + hw, y: sk.headY + 7 },
    ], suit.hair);
  } else {
    pxEllipse(ctx, sk.headX, sk.headY - 1.9, 3.4, 2.0, suit.hair);
    if (suit.style === 'hoodie') {
      ctx.fillStyle = suit.hair;
      ctx.fillRect(Math.round(sk.headX + 1), Math.round(sk.headY - 1), 4, 1);
    }
  }
  if (!isRefl) {
    ctx.fillStyle = suit.rimL;
    ctx.fillRect(Math.round(sk.headX - 3), Math.round(sk.headY - 2), 1, 2);
    ctx.fillStyle = suit.rimR;
    ctx.fillRect(Math.round(sk.headX + 3), Math.round(sk.headY - 2), 1, 2);
  }

  ctx.restore();
}

export class PixelDancers {
  constructor(canvas, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
    this.now = opts.now || defaultNow;
    this.active = false;
    this.countPref = opts.countPref || 'auto';
    this.venue = VENUES.includes(opts.venue) ? opts.venue : 'rooftop';
    this.beatPhase = 0;
    this.lastBeatInt = -1;
    this.dropEnv = 0;
    this.lastFrameAt = -Infinity;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.reducedMotion = false;
    this.hemLag = new Float32Array(5);

    this.pix = typeof document !== 'undefined' ? document.createElement('canvas') : null;
    this.pctx = this.pix && typeof this.pix.getContext === 'function' ? this.pix.getContext('2d') : null;

    this.sparks = Array.from({ length: MAX_SPARKS }, () => ({ active: false, x: 0, y: 0, vx: 0, vy: 0, life: 0, max: 0.8, c: 0 }));
    this.sparkCursor = 0;
    this.motes = Array.from({ length: MAX_MOTES }, (_, i) => ({
      x: (i * 0.173) % 1, y: 0.1 + ((i * 0.29) % 0.65),
      vx: 0.012 + (i % 4) * 0.004, s: i % 3 === 0 ? 2 : 1,
    }));
    this.rain = Array.from({ length: MAX_RAIN }, (_, i) => ({
      x: (i * 0.071) % 1, y: (i * 0.19) % 1, sp: 0.85 + (i % 3) * 0.25,
    }));
  }

  setCountPref(pref) {
    this.countPref = pref === '3' || pref === 3 ? 3 : (pref === '5' || pref === 5 ? 5 : 'auto');
  }

  setVenue(venue) {
    if (VENUES.includes(venue)) this.venue = venue;
  }

  triggerDrop() {
    if (this.reducedMotion) return;
    this.dropEnv = 1;
    for (let i = 0; i < 18; i++) {
      const sp = this.sparks[this.sparkCursor];
      this.sparkCursor = (this.sparkCursor + 1) % MAX_SPARKS;
      sp.active = true;
      sp.x = 0.15 + Math.random() * 0.7;
      sp.y = 0.78;
      sp.vx = (Math.random() - 0.5) * 0.24;
      sp.vy = -(0.35 + Math.random() * 0.45);
      sp.life = 0;
      sp.max = 0.75 + Math.random() * 0.5;
      sp.c = i % 3;
    }
  }

  setActive(active) {
    const next = Boolean(active);
    if (next === this.active) return;
    this.active = next;
    if (next) {
      this.reducedMotion = prefersReducedMotion();
      this.lastFrameAt = this.now();
      this.resize();
    } else {
      this.clear();
    }
  }

  resize() {
    if (!this.canvas || !this.ctx) return;
    const rect = this.canvas.getBoundingClientRect ? this.canvas.getBoundingClientRect() : { width: 0, height: 0 };
    const w = Math.max(1, Math.round(rect.width || this.canvas.clientWidth || 360));
    const h = Math.max(1, Math.round(rect.height || this.canvas.clientHeight || 168));
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    this.width = w;
    this.height = h;
    this.dpr = dpr;
    const bw = Math.round(w * dpr);
    const bh = Math.round(h * dpr);
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
  }

  clear() {
    if (!this.ctx || !this.canvas) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  render(frame = {}, isPlaying = false) {
    if (!this.active || !this.ctx || !this.pctx || !this.pix) return;
    const nowMs = this.now();
    const dt = this.lastFrameAt === -Infinity ? 0.016 : Math.max(0.001, Math.min(0.05, (nowMs - this.lastFrameAt) / 1000));
    this.lastFrameAt = nowMs;

    if (!this.width || !this.height) this.resize();
    const cw = this.width;
    const ch = this.height;
    const { theme, cssVars } = readThemeInfo();
    const pal = resolvePalette(theme, cssVars);

    const beat = clamp01(frame.beat);
    const energy = clamp01(frame.energy);
    const vocal = clamp01(frame.vocal);
    const bpm = frame.bpm >= 55 && frame.bpm <= 220 ? frame.bpm : DEFAULT_BPM;

    if (!this.reducedMotion) {
      this.beatPhase += dt * (isPlaying ? (bpm / 60) : 0.35);
      const bi = Math.floor(this.beatPhase);
      if (bi !== this.lastBeatInt) {
        this.lastBeatInt = bi;
      }
      this.dropEnv = Math.max(0, this.dropEnv - dt * 1.4);
    }

    const vibeName = this.reducedMotion ? 'idle' : pickChoreoVibe(energy, isPlaying ? bpm : 0, isPlaying);
    const cfg = VIBE_CFG[vibeName];

    // Integer-snapped crisp pixel buffer
    const pixelScale = ch >= 150 ? 2 : Math.max(1, ch / 82);
    const stageHpx = 86;
    const stageWpx = Math.max(140, Math.round(cw / pixelScale));
    if (this.pix.width !== stageWpx || this.pix.height !== stageHpx) {
      this.pix.width = stageWpx;
      this.pix.height = stageHpx;
    }

    const pctx = this.pctx;
    pctx.clearRect(0, 0, stageWpx, stageHpx);
    const floorY = stageHpx - 18;

    // 1) Bayer-dithered horizon glow
    pctx.globalAlpha = this.venue === 'club' ? (0.34 + beat * 0.16) : (0.26 + beat * 0.14);
    drawDitherGlow(pctx, stageWpx, 14, floorY, this.venue === 'alley' ? pal.c3 : pal.c2);
    pctx.globalAlpha = 1;

    // 2) Venue backdrop
    if (this.venue === 'rooftop') {
      // Subtle slow parallax pixel clouds
      pctx.fillStyle = pal.cityLit;
      pctx.globalAlpha = 0.25;
      for (let i = 0; i < 4; i++) {
        const cx = Math.round((((i * 0.29 + this.beatPhase * 0.004) % 1.2) - 0.1) * stageWpx);
        const cy = 12 + (i % 2) * 8;
        pctx.fillRect(cx, cy, 22 + (i % 3) * 6, 3);
        pctx.fillRect(cx + 4, cy - 2, 12, 2);
      }
      pctx.globalAlpha = 1;

      SKYLINE.forEach((b, i) => {
        const bx = Math.round(b.x * stageWpx);
        const bw = Math.round(b.w * stageWpx);
        const bh = Math.round(b.h * (floorY - 12));
        const by = floorY - bh;
        pctx.fillStyle = pal.city;
        pctx.fillRect(bx, by, bw, bh);
        if (b.h > 0.6) {
          pctx.fillStyle = (Math.floor(this.beatPhase * 2) + i) % 2 === 0 ? pal.c3 : pal.cityLit;
          pctx.fillRect(bx + Math.floor(bw / 2), by - 2, 1, 2);
        }
        for (let wy = by + 4; wy < floorY - 6; wy += 5) {
          for (let wx = bx + 3; wx < bx + bw - 3; wx += 4) {
            if (((wx * 7 + wy * 13 + i * 3) % 11) < 3) {
              pctx.fillStyle = (wx + wy) % 5 === 0 ? pal.c1 : pal.cityLit;
              pctx.fillRect(wx, wy, 2, 1);
            }
          }
        }
      });
    } else if (this.venue === 'club') {
      // Sweeping diagonal laser beams
      if (!this.reducedMotion) {
        for (let i = 0; i < 4; i++) {
          const sx = Math.round(stageWpx * (0.15 + i * 0.23));
          const sweep = Math.sin(this.beatPhase * 0.7 + i * 1.4) * 34;
          pctx.globalAlpha = 0.2 + beat * 0.25;
          pxLine(pctx, sx, 0, sx + sweep, floorY, 2, i % 2 === 0 ? pal.c1 : pal.c2);
        }
        pctx.globalAlpha = 1;
      }
      // Subtle club truss bar
      pctx.fillStyle = pal.city;
      pctx.fillRect(0, 4, stageWpx, 3);
      for (let x = 8; x < stageWpx; x += 22) {
        pctx.fillStyle = (x + Math.floor(this.beatPhase * 4)) % 2 === 0 ? pal.c1 : pal.c3;
        pctx.fillRect(x, 7, 3, 2);
      }
    } else {
      // Neon Alley: vertical glowing signage strips + subtle pixel rain
      for (let i = 0; i < 6; i++) {
        const bx = Math.round(stageWpx * (0.04 + i * 0.17));
        pctx.fillStyle = pal.city;
        pctx.fillRect(bx, 6, 18, floorY - 6);
        pctx.fillStyle = i % 2 === 0 ? pal.c1 : pal.c2;
        pctx.globalAlpha = 0.5 + beat * 0.3;
        pctx.fillRect(bx + 3, 12 + (i % 2) * 8, 2, 18);
        pctx.globalAlpha = 1;
      }
      if (!this.reducedMotion) {
        pctx.fillStyle = pal.c2;
        pctx.globalAlpha = 0.28;
        for (const r of this.rain) {
          r.y = (r.y + r.sp * dt) % 1;
          const rx = Math.round(r.x * stageWpx);
          const ry = Math.round(r.y * floorY);
          pctx.fillRect(rx, ry, 1, 4);
        }
        pctx.globalAlpha = 1;
      }
    }

    // 3) Wet dark stage floor
    pctx.fillStyle = pal.floor;
    pctx.fillRect(0, floorY, stageWpx, stageHpx - floorY);
    pctx.fillStyle = pal.floorMid;
    pctx.fillRect(0, floorY, stageWpx, 2);

    // 4) Crew layout (3 on narrow screens or explicit override, else 5)
    const sweepW = Math.min(stageWpx - 16, 290);
    const left = Math.round((stageWpx - sweepW) / 2);
    const count = pickDancerCount(cw, this.countPref);
    const indices = count === 3 ? [1, 2, 3] : [0, 1, 2, 3, 4];
    const spacing = sweepW / indices.length;

    indices.forEach((suitIdx, pos) => {
      const cx = left + spacing * pos + spacing / 2;
      const suit = pal.suits[suitIdx];
      const isDJ = suitIdx === 2;
      const sk = poseDancer(this.beatPhase * 0.5, cfg, beat, this.dropEnv, suitIdx, isDJ, vocal);

      // Smooth secondary spring lag on coat hem & hair
      const targetLag = -sk.g;
      this.hemLag[suitIdx] += (targetLag - this.hemLag[suitIdx]) * Math.min(1, dt * 8);

      pctx.fillStyle = 'rgba(0,0,0,0.5)';
      pctx.fillRect(Math.round(cx - 7), floorY - 1, 14, 2);

      drawStylishDancer(pctx, sk, cx, floorY, suit, pal, this.hemLag[suitIdx], true);
      drawStylishDancer(pctx, sk, cx, floorY, suit, pal, this.hemLag[suitIdx], false);
    });

    // 5) Glowing center DJ booth + spinning platters + live LED EQ
    const djX = Math.round(stageWpx / 2);
    pctx.fillStyle = '#0A0A0F';
    pctx.fillRect(djX - 18, floorY - 18, 36, 18);
    pctx.fillStyle = pal.c1;
    pctx.globalAlpha = 0.65 + beat * 0.35;
    pctx.fillRect(djX - 18, floorY - 18, 36, 1);
    // Spinning turntable dot cues
    const spin = Math.floor(this.beatPhase * 8) % 6;
    pctx.fillStyle = pal.c2;
    pctx.fillRect(djX - 14 + spin, floorY - 20, 2, 1);
    pctx.fillRect(djX + 8 + ((spin + 3) % 6), floorY - 20, 2, 1);
    for (let i = 0; i < 9; i++) {
      const hLed = Math.max(1, Math.round((0.18 + beat * 0.72 + energy * 0.25) * (0.4 + 0.6 * Math.abs(Math.sin(this.beatPhase * 2 + i * 0.8))) * 8));
      pctx.fillStyle = i % 3 === 0 ? pal.c1 : (i % 3 === 1 ? pal.c2 : pal.c3);
      pctx.fillRect(djX - 15 + i * 3 + 1, floorY - 3 - hLed, 2, hLed);
    }
    pctx.globalAlpha = 1;

    // 6) Floating ambient dust / bokeh motes
    if (!this.reducedMotion) {
      for (const m of this.motes) {
        m.x = (m.x + m.vx * dt) % 1;
        pctx.globalAlpha = 0.16 + beat * 0.18;
        pctx.fillStyle = m.s === 2 ? pal.c1 : pal.c2;
        pctx.fillRect(Math.round(m.x * stageWpx), Math.round(m.y * floorY), m.s, m.s);
      }
      pctx.globalAlpha = 1;
    }

    // 7) Drop sparks
    for (let i = 0; i < MAX_SPARKS; i++) {
      const sp = this.sparks[i];
      if (!sp.active) continue;
      sp.life += dt;
      if (sp.life >= sp.max) { sp.active = false; continue; }
      sp.vy += 0.9 * dt;
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      pctx.globalAlpha = Math.max(0, 1 - sp.life / sp.max);
      pctx.fillStyle = sp.c === 0 ? pal.c1 : (sp.c === 1 ? pal.c2 : pal.c3);
      pctx.fillRect(Math.round(sp.x * stageWpx), Math.round(sp.y * stageHpx), 2, 2);
    }
    pctx.globalAlpha = 1;

    // 8) Glowing stage floor edge
    const fg = pctx.createLinearGradient(left, 0, left + sweepW, 0);
    fg.addColorStop(0, 'transparent');
    fg.addColorStop(0.25, pal.c2);
    fg.addColorStop(0.5, pal.c1);
    fg.addColorStop(0.75, pal.c3);
    fg.addColorStop(1, 'transparent');
    pctx.globalAlpha = 0.55 + beat * 0.35;
    pctx.fillStyle = fg;
    pctx.fillRect(left, floorY, sweepW, 1);
    pctx.globalAlpha = 1;

    // Blit crisp nearest-neighbor pixel stage with micro camera shake on drop
    const shakeY = !this.reducedMotion && this.dropEnv > 0.1
      ? Math.sin(nowMs * 0.055) * this.dropEnv * 2.5
      : 0;
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, cw, ch);
    ctx.drawImage(this.pix, 0, shakeY, cw, ch);
  }
}
