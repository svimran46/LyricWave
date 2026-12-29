/**
 * LyricWave visualizers: the list people choose from, and the player that runs the chosen one
 * on the fullscreen reel. The drawings are in song-visuals.js; the two WebGL ones live here.
 * Beat Lights has its own module and canvas (visuals.js).
 */
import { drawLoom, drawConstellation, drawSky, drawGarden, drawLetters, drawActing, drawValley } from './song-visuals.js';

/** lyric: where the app's own lyric line sits ('none' = the picture is made of the words). */
export const VISUALIZERS = [
  { id: 'loom', name: 'The Loom', hint: 'The song weaves its own cloth', lyric: 'top', draw: drawLoom },
  { id: 'constellation', name: 'Constellation', hint: 'Every word lights a star', lyric: 'bottom', draw: drawConstellation },
  { id: 'sky', name: 'Living Sky', hint: 'Weather follows the words', lyric: 'bottom', draw: drawSky },
  { id: 'garden', name: 'Lyric Garden', hint: 'Choruses open the flowers', lyric: 'bottom', draw: drawGarden },
  { id: 'letters', name: 'Jumping Letters', hint: 'Letters leap in as they are sung', lyric: 'none', draw: drawLetters },
  { id: 'acting', name: 'Acting Words', hint: 'Words act out their meaning', lyric: 'none', draw: drawActing },
  { id: 'valley', name: 'Beat Valley', hint: 'Mountains jump with the beat', lyric: 'bottom', draw: drawValley },
  { id: 'liquid', name: 'Liquid Colour', hint: 'Slow, melting colour', lyric: 'bottom', gl: 'liquid' },
  { id: 'dream', name: 'Dreamscape', hint: 'Classic Winamp style, by Butterchurn', lyric: 'bottom', gl: 'dream' },
  { id: 'classic', name: 'Beat Lights', hint: 'Rings and sparks', lyric: 'own' }
];
export const DEFAULT_VISUALIZER = 'loom';
export const findVisualizer = (id) => VISUALIZERS.find((v) => v.id === id) || VISUALIZERS.find((v) => v.id === DEFAULT_VISUALIZER);

// ---------------------------------------------------------------------
// Liquid Colour: layered noise that folds into itself (WebGL 1)
// ---------------------------------------------------------------------
const LIQUID = `precision highp float;uniform vec2 r;uniform float t,b,e;uniform vec3 c1,c2,c3;
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float m(vec2 p){float v=0.,a=.5;for(int i=0;i<4;i++){v+=a*n(p);p=p*2.03+7.1;a*=.5;}return v;}
void main(){vec2 p=(gl_FragCoord.xy-.5*r)/min(r.x,r.y)*(2.1-b*.12);float s=t*.13;
vec2 q=vec2(m(p+s),m(p+vec2(5.2,1.3)-s));vec2 w=vec2(m(p+3.2*q+vec2(1.7,9.2)+s*1.3),m(p+3.2*q+vec2(8.3,2.8)-s));
float v=m(p+(3.4+e)*w);vec3 c=mix(c1,c2,smoothstep(.2,.75,v+q.x*.35));c=mix(c,c3,smoothstep(.45,.95,w.y+v*.35));
c*=.55+.75*v+b*.18;c+=pow(max(0.,v*w.x*2.2-.55),3.)*.8;gl_FragColor=vec4(c,1.);}`;
class Liquid {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl', { antialias: false, powerPreference: 'low-power' });
    if (!gl) throw new Error('WebGL is not available');
    const p = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}'], [gl.FRAGMENT_SHADER, LIQUID]]) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) || 'shader failed'); gl.attachShader(p, s); }
    gl.bindAttribLocation(p, 0, 'a'); gl.linkProgram(p); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.u = Object.fromEntries(['r', 't', 'b', 'e', 'c1', 'c2', 'c3'].map((k) => [k, gl.getUniformLocation(p, k)]));
  }
  scale() { return 0.5; } // soft picture: half resolution looks the same and costs a quarter
  resize(w, h) { this.gl.viewport(0, 0, w, h); this.gl.uniform2f(this.u.r, w, h); }
  render(f, t, song) {
    const { gl, u } = this, vivid = (c) => { const hi = Math.max(...c), lo = Math.min(...c), s = hi - lo < 0.06 ? 0 : 1; return c.map((v) => { const n = v / Math.max(hi, 0.05); return 0.82 * (s ? Math.max(0, n - (1 - n) * 0.7) : n); }); }, hex = (s, d) => { const m = /^#([0-9a-f]{6})$/i.exec(s || ''); if (!m) return d; const n = parseInt(m[1], 16); return vivid([n >> 16, (n >> 8) & 255, n & 255].map((v) => v / 255)); }, c = song?.cover || [];
    gl.uniform1f(u.t, t); gl.uniform1f(u.b, f.beat || 0); gl.uniform1f(u.e, f.energy || 0);
    gl.uniform3fv(u.c1, hex(c[0], [0.05, 0.1, 0.3]).map((v) => v * 0.22)); gl.uniform3fv(u.c2, hex(c[1], [0.95, 0.25, 0.15])); gl.uniform3fv(u.c3, hex(c[2], [1, 0.75, 0.35])); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  destroy() { this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}

// ---------------------------------------------------------------------
// Dreamscape: Butterchurn (MIT, Jordan Berg), fed with the app's beat signal instead of raw sound
// ---------------------------------------------------------------------
const loadScript = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); no(new Error(`${src} did not load`)); }; document.head.append(s); });
let butterchurn = null;
const PRESET_SECONDS = 24;
/** A waveform with the song's beat in the bass, voice in the middle and a little air on top. */
export function fakeWave(out, f, phase) {
  const beat = f.beat || 0, vocal = f.vocal || 0, energy = f.energy || 0;
  for (let i = 0; i < out.length; i++) { const x = i / out.length * Math.PI * 2; out[i] = 128 + 127 * Math.max(-1, Math.min(1, Math.sin(x * 2 + phase) * (0.08 + beat * 0.6) + Math.sin(x * 21 + phase * 3) * (0.03 + vocal * 0.2) + Math.sin(x * 173 + phase * 7) * (0.02 + energy * 0.1 + beat * 0.08))); }
  return out;
}
class Dream {
  static async create(canvas) {
    butterchurn ||= (async () => { if (!window.butterchurn) await loadScript('./butterchurn.min.js'); const { PRESETS } = await import('./butterchurn-presets.js'); return { lib: window.butterchurn.default || window.butterchurn, presets: PRESETS }; })().catch((e) => { butterchurn = null; throw e; });
    const { lib, presets } = await butterchurn;
    if (!document.createElement('canvas').getContext('webgl2')) throw new Error('WebGL 2 is not available');
    const d = new Dream(); d.presets = presets; d.wave = new Uint8Array(1024); d.at = -1;
    d.v = lib.createVisualizer(new OfflineAudioContext(2, 128, 44100), canvas, { width: canvas.width || 640, height: canvas.height || 360, pixelRatio: 1 }); d.canvas = canvas; return d;
  }
  scale() { return 0.75; }
  resize(w, h) { this.v.setRendererSize(w, h); }
  render(f, t, song) {
    const n = (Math.floor(t / PRESET_SECONDS) + (song?.seed || 0)) % this.presets.length;
    if (n !== this.at) { this.v.loadPreset(this.presets[n], this.at < 0 ? 0 : 2.5); this.at = n; }
    fakeWave(this.wave, f, t * 9); this.v.render({ audioLevels: { timeByteArray: this.wave, timeByteArrayL: this.wave, timeByteArrayR: this.wave } });
  }
  destroy() { this.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext(); }
}

/** Runs one visualizer at a time inside `host` (the reel stage). */
export class VisualizerPlayer {
  constructor(host, { onFail = () => {}, onFinale = () => {} } = {}) {
    this.host = host; this.onFail = onFail; this.onFinale = onFinale; this.active = null; this.song = null; this.token = 0;
    this.still = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  }
  setSong(song) { this.song = song; this.lastAt = 0; }
  setCover(colors) { if (this.song) this.song.cover = colors; }
  /** Start a visualizer by id, or stop with null. */
  async start(id) {
    const v = id ? findVisualizer(id) : null; const token = ++this.token; this.stop();
    if (!v || (!v.draw && !v.gl)) return;
    const canvas = document.createElement('canvas'); canvas.className = 'song-visual-canvas'; canvas.setAttribute('aria-hidden', 'true'); this.host.prepend(canvas);
    this.canvas = canvas; this.quality = 1; this.cost = 0; this.lastAt = 0; this.finale = -1; this.active = v;
    if (v.draw) { this.g = canvas.getContext('2d', { alpha: false }); this.resize(); return; }
    try {
      this.resize(0.5); const engine = v.gl === 'liquid' ? new Liquid(canvas) : await Dream.create(canvas);
      if (token !== this.token) { engine.destroy(); return; }
      this.engine = engine; this.resize();
    } catch (err) { console.warn(`Visualizer ${v.id} failed:`, err); if (token === this.token) { this.stop(); this.onFail(v); } }
  }
  stop() {
    try { this.engine?.destroy(); } catch {}
    this.engine = this.g = this.active = null; this.canvas?.remove(); this.canvas = null; if (this.finale > 0) this.onFinale(false); this.finale = -1;
  }
  resize(force) {
    if (!this.canvas) return; const r = this.host.getBoundingClientRect(), d = force || (this.engine ? this.engine.scale() : Math.min(window.devicePixelRatio || 1, 1.5) * this.quality);
    this.w = Math.max(1, r.width); this.h = Math.max(1, r.height); this.d = d; this.canvas.width = Math.round(this.w * d); this.canvas.height = Math.round(this.h * d); this.engine?.resize(this.canvas.width, this.canvas.height); this.lastAt = 0;
  }
  render(frame, ms, now = performance.now()) {
    if (!this.active || !this.song || (!this.g && !this.engine)) return;
    const still = this.still.matches; if (now - this.lastAt < (still ? 500 : 15)) return; this.lastAt = now;
    const f = still ? { beat: 0, energy: 0, vocal: 0 } : frame || {}, t = Math.max(0, ms / 1000), began = performance.now();
    try {
      if (this.engine) { this.engine.render(f, still ? 8 : t, this.song); return; }
      this.g.setTransform(this.d, 0, 0, this.d, 0, 0); const fin = this.active.draw(this.g, this.w, this.h, t, this.song, f) || 0;
      if ((fin > 0) !== (this.finale > 0)) this.onFinale(fin > 0); this.finale = fin;
    } catch (err) { const v = this.active; console.warn(`Visualizer ${v.id} stopped:`, err); this.token++; this.stop(); this.onFail(v); return; }
    // Slow phone: draw fewer pixels rather than fewer frames
    this.cost = this.cost * 0.95 + (performance.now() - began) * 0.05; if (this.cost > 13 && this.quality > 0.5) { this.quality -= 0.25; this.cost = 0; this.resize(); }
  }
}
