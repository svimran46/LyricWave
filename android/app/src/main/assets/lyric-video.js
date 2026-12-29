/**
 * LyricWave lyric video: turns a few lyric lines into a short silent MP4 clip, in the same styles
 * and with the same quote limits as the lyrics card. Everything happens on the device.
 */

import {
  CARD_FORMATS, CARD_STYLES, DEFAULT_CARD_FORMAT, DEFAULT_CARD_STYLE, DEFAULT_QUOTE_LIMITS,
  clampQuote, drawBackground, drawCover, ellipsize, fitLyricLayout, font, measurerFor, roundRectPath
} from './card.js';
import { buildMp4 } from './mp4.js';

const LEAD_MS = 400;
const TAIL_MS = 1200;
const MIN_LINE_MS = 1400;
const MAX_LINE_MS = 6000;
const FPS = 30;

const BITRATE = 8_000_000;
// H.264 profiles from best to most widely supported, on the graphics chip and then in software
const CODECS = ['avc1.640028', 'avc1.4d0028', 'avc1.42e028'].flatMap((codec) => [
  { codec, hardwareAcceleration: 'no-preference' }, { codec, hardwareAcceleration: 'prefer-software' }
]);

/** True when this browser can encode video frame by frame (Chrome, Edge, Safari 16.4+, Firefox on most systems). */
export function videoSupport() {
  return typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
}

/**
 * When each line shows. Synced lyrics keep the song's own timing (within reason, so an
 * instrumental break doesn't leave a still picture); plain lyrics get a reading pace.
 * @param {{text: string, timeMs: number|null}[]} lines
 * @param {number|null} nextTimeMs start of the line after the selection
 * @returns {{ items: {text: string, startMs: number, endMs: number}[], durationMs: number }}
 */
export function planClip(lines, nextTimeMs = null) {
  let t = LEAD_MS;
  const items = lines.map((line, i) => {
    const next = i + 1 < lines.length ? lines[i + 1].timeMs : nextTimeMs;
    const own = line.timeMs != null && next != null && next > line.timeMs ? next - line.timeMs : 0;
    const pace = 900 + line.text.split(/\s+/).length * 330;
    const length = Math.max(MIN_LINE_MS, Math.min(MAX_LINE_MS, own || pace));
    const item = { text: line.text, startMs: t, endMs: t + length };
    t += length;
    return item;
  });
  return { items, durationMs: t + TAIL_MS };
}

const clamp01 = (p) => Math.max(0, Math.min(1, p));
const ease = (p) => 1 - (1 - Math.max(0, Math.min(1, p))) ** 3;

/** Draws the clip at time `ms`. `scene` comes from buildScene(). */
function drawFrame(ctx, scene, ms) {
  const { w, h, style, plan, background, footer } = scene;
  // Slow push-in keeps the background alive between lines
  const zoom = 1 + 0.06 * (ms / plan.durationMs);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(zoom, zoom);
  ctx.drawImage(background, -w / 2, -h / 2);
  ctx.restore();

  const index = Math.max(0, plan.items.findLastIndex((it) => ms >= it.startMs));
  const item = plan.items[index];
  const layout = scene.layouts[index];
  const since = ms - item.startMs;
  const leaving = index < plan.items.length - 1 ? Math.max(0, (ms - (item.endMs - 220)) / 220) : 0;
  const size = layout.fontSize;
  const rowH = size * scene.lineHeight;
  const words = item.text.split(/\s+/).filter(Boolean).length;
  const reveal = Math.min((item.endMs - item.startMs) * 0.7, words * 330) / words;

  if (style.tint) { // the scene is only as bright as the words that are lit
    const lit = clamp01(since / (words * reveal + 260)) * (1 - leaving);
    ctx.fillStyle = `rgba(4,3,2,${(0.86 * (1 - lit)).toFixed(3)})`;
    ctx.fillRect(0, 0, w, h);
  }

  ctx.save();
  ctx.globalAlpha = 1 - leaving;
  ctx.font = font(800, size, style.family);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let y = scene.top + (scene.boxH - layout.height) / 2 - leaving * 30;
  let word = 0;
  for (const row of layout.blocks[0]) {
    let x = scene.pad;
    const mid = y + rowH / 2;
    if (style.bar) {
      const p = ease((since - word * reveal) / 320);
      ctx.fillStyle = style.bar;
      ctx.fillRect(x, y + rowH * 0.06, (ctx.measureText(row).width + 44) * p, rowH * 0.88);
      x += 22;
    }
    for (const w2 of row.split(' ')) {
      const p = ease((since - word * reveal) / 260);
      if (p > 0) {
        ctx.save();
        ctx.globalAlpha *= p;
        ctx.fillStyle = style.text;
        if (style.glowText) { ctx.shadowColor = style.glowText; ctx.shadowBlur = size * 0.4; }
        ctx.fillText(w2, x, mid + (style.tint ? 0 : (1 - p) * 26));
        if (style.tint) { ctx.shadowBlur = size * 0.12; ctx.fillText(w2, x, mid); }
        ctx.restore();
      }
      x += ctx.measureText(`${w2} `).width;
      word++;
    }
    y += rowH;
  }
  ctx.restore();
  ctx.drawImage(footer, 0, 0);
}

function canvasOf(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

/** Everything that stays the same between frames, drawn once. */
function buildScene(ctx, opts) {
  const style = CARD_STYLES[opts.style] || CARD_STYLES[DEFAULT_CARD_STYLE];
  const { width: w, height: h } = CARD_FORMATS[opts.format] || CARD_FORMATS[DEFAULT_CARD_FORMAT];
  const pad = 96;
  const allowed = clampQuote(opts.lines.map((l) => l.text), opts.limits || DEFAULT_QUOTE_LIMITS).map((t) => (style.lower ? t.toLowerCase() : t));
  const plan = planClip(allowed.map((text, i) => ({ text, timeMs: opts.lines[i]?.timeMs ?? null })), opts.nextTimeMs);

  const background = canvasOf(w, h);
  drawBackground(background.getContext('2d'), style, w, h, opts.art || null, canvasOf);

  const footer = canvasOf(w, h);
  const f = footer.getContext('2d');
  const thumb = opts.art ? 120 : 0;
  const footY = h - pad - 120;
  let x = pad;
  if (opts.art) {
    f.save();
    roundRectPath(f, pad, footY, thumb, thumb, 16);
    f.clip();
    drawCover(f, opts.art, pad, footY, thumb, thumb);
    f.restore();
    x += thumb + 32;
  }
  f.textBaseline = 'alphabetic';
  f.font = font(700, 30);
  const brandW = f.measureText('LyricWave').width;
  const max = w - pad - x - brandW - 40;
  const measure = (s) => f.measureText(s).width;
  f.fillStyle = style.meta;
  f.font = font(700, 40);
  f.fillText(ellipsize(opts.title || 'Unknown song', max, measure), x, footY + 54);
  f.fillStyle = style.metaMuted;
  f.font = font(500, 32);
  f.fillText(ellipsize(opts.artist || 'Unknown artist', max, measure), x, footY + 98);
  f.font = font(700, 30);
  f.textAlign = 'right';
  f.fillText('LyricWave', w - pad, footY + 98);
  if (opts.credit) {
    f.textAlign = 'left';
    f.font = font(500, 24);
    f.fillText(ellipsize(String(opts.credit), w - pad * 2, measure), pad, h - pad / 2);
  }

  const top = pad;
  const boxH = footY - pad - top;
  const lineHeight = style.bar ? 1.38 : 1.2;
  const box = { maxWidth: w - pad * 2 - (style.bar ? 44 : 0), maxHeight: boxH, maxSize: h > w ? 128 : 112, minSize: 44, lineHeight, gap: 0 };
  const layouts = plan.items.map((it) => fitLyricLayout([it.text], box, measurerFor(ctx, 800, style.family)));
  return { w, h, pad, style, plan, background, footer, top, boxH, lineHeight, layouts };
}

const pause = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Makes the clip. Frames are encoded one by one instead of being recorded off the screen, so a slow
 * or busy computer takes longer but never drops frames.
 * Rejects with an AbortError when `signal` fires.
 * @returns {Promise<{ blob: Blob, ext: 'mp4', durationMs: number }>}
 */
export async function recordLyricVideo(opts) {
  if (!videoSupport()) throw new Error('This browser cannot make videos.');
  if (document.fonts?.load) {
    await Promise.all([800, 700, 500].map((weight) => document.fonts.load(font(weight, 64))).concat(document.fonts.load(font(800, 64, CARD_STYLES[opts.style]?.family)))).catch(() => {});
  }
  const probe = canvasOf(1, 1).getContext('2d');
  const scene = buildScene(probe, opts);
  let failure = null;
  for (const choice of CODECS) {
    const config = { ...choice, width: scene.w, height: scene.h, bitrate: BITRATE, framerate: FPS, avc: { format: 'avc' } };
    const known = await VideoEncoder.isConfigSupported(config).catch(() => null);
    if (!known?.supported) continue;
    try {
      const blob = await encodeScene(scene, config, opts);
      return { blob, ext: 'mp4', durationMs: scene.plan.durationMs };
    } catch (err) {
      if (err?.name === 'AbortError') throw err;
      failure = err; // some encoders accept the settings and then fail: try the next one
    }
  }
  throw failure || new Error('No H.264 encoder on this device.');
}

async function encodeScene(scene, config, { signal, onProgress = () => {} }) {
  const canvas = canvasOf(scene.w, scene.h);
  const ctx = canvas.getContext('2d', { alpha: false });
  const total = Math.ceil((scene.plan.durationMs / 1000) * FPS);
  const frames = [];
  let avcC = null;
  let failure = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      frames.push({ data, key: chunk.type === 'key', index: Math.round((chunk.timestamp * FPS) / 1e6) });
      const d = meta?.decoderConfig?.description;
      if (d && !avcC) avcC = ArrayBuffer.isView(d) ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(d).slice();
    },
    error: (err) => { failure = err; }
  });
  try {
    encoder.configure(config);
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
      if (failure) throw failure;
      drawFrame(ctx, scene, (i * 1000) / FPS);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      // Let the page breathe, and don't pile up frames faster than they can be encoded
      if (i % 5 === 0) { onProgress(i / total); await pause(); }
      for (let waited = 0; encoder.encodeQueueSize > 8; waited++) {
        if (failure) throw failure;
        if (waited > 1500) throw new Error('The encoder stopped responding.');
        await pause(10);
      }
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (!avcC || frames.length < total * 0.9) throw new Error('The encoder returned an incomplete video.');
  onProgress(1);
  return new Blob(buildMp4({ width: scene.w, height: scene.h, fps: FPS, avcC, frames }), { type: 'video/mp4' });
}
