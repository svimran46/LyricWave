/**
 * LyricWave floating lyrics: a small always-on-top window with the current line, using the
 * Document Picture-in-Picture API (Chrome and Edge on desktop). Hidden where it isn't supported.
 */

export class MiniLyricsWindow {
  /** @param {{ onToggle: () => void, onClose?: () => void }} opts */
  constructor({ onToggle, onClose = () => {} }) {
    this.onToggle = onToggle;
    this.onClose = onClose;
    this.win = null;
    this.state = { title: '', artist: '', prev: '', line: '', next: '', sub: '', playing: false };
  }

  static isSupported() {
    return typeof window !== 'undefined' && 'documentPictureInPicture' in window;
  }

  get isOpen() { return Boolean(this.win && !this.win.closed); }

  /** Must run inside a click. */
  async open() {
    if (this.isOpen) return;
    const win = await window.documentPictureInPicture.requestWindow({ width: 460, height: 230 });
    this.win = win;
    const css = getComputedStyle(document.documentElement);
    const doc = win.document;
    doc.title = 'LyricWave';
    // The small window has its own document: hand it the current theme
    for (const name of ['--bg', '--text', '--text-muted', '--accent', '--accent-contrast', '--font-ui']) {
      doc.documentElement.style.setProperty(name, css.getPropertyValue(name));
    }
    doc.documentElement.style.height = '100%';
    doc.body.style.cssText = 'height:100%;margin:0;display:flex;background:var(--bg)';
    this.mount(doc.body);
    win.addEventListener('pagehide', () => { this.win = null; this.els = null; this.onClose(); });
    this.paint();
  }

  /** Builds the view inside `root` (a small window's body, or an element of this page). */
  mount(root) {
    const doc = root.ownerDocument;
    const style = doc.createElement('style');
    style.textContent = `
      .lwm{flex:1;min-width:0;display:flex;flex-direction:column;box-sizing:border-box;padding:10px 16px 12px;
        color:var(--text);font-family:var(--font-ui,system-ui,sans-serif)}
      .lwm-main{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:6px;text-align:center;overflow:hidden}
      .lwm-dim{flex:none;color:var(--text-muted);font-size:14px;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:19px}
      .lwm-line{font-size:clamp(20px,6.2vw,44px);font-weight:700;line-height:1.2;overflow-wrap:anywhere}
      .lwm-foot{flex:none;display:flex;align-items:center;gap:10px;font-size:13px}
      .lwm-song{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:var(--text-muted)}
      .lwm-btn{border:0;border-radius:999px;padding:8px 14px;font:inherit;font-weight:600;cursor:pointer;background:var(--accent);color:var(--accent-contrast)}
      @media (max-height:210px){.lwm-prev{display:none}.lwm-line{font-size:clamp(18px,5vw,30px)}}`;
    const el = (tag, cls) => { const n = doc.createElement(tag); n.className = cls; return n; };
    const box = el('div', 'lwm');
    const main = el('div', 'lwm-main');
    this.els = {
      prev: el('div', 'lwm-dim lwm-prev'), line: el('div', 'lwm-line'), sub: el('div', 'lwm-dim'), next: el('div', 'lwm-dim'),
      song: el('span', 'lwm-song'), btn: el('button', 'lwm-btn')
    };
    main.append(this.els.prev, this.els.line, this.els.sub, this.els.next);
    const foot = el('div', 'lwm-foot');
    this.els.btn.type = 'button';
    this.els.btn.addEventListener('click', () => this.onToggle());
    foot.append(this.els.song, this.els.btn);
    box.append(main, foot);
    root.append(style, box);
    this.paint();
  }

  close() { if (this.isOpen) this.win.close(); }

  update(patch) {
    Object.assign(this.state, patch);
    this.paint();
  }

  paint() {
    if (!this.els) return;
    const s = this.state;
    this.els.prev.textContent = s.prev;
    this.els.line.textContent = s.line || (s.title ? '♪' : 'No song playing');
    this.els.sub.textContent = s.sub;
    this.els.sub.style.display = s.sub ? '' : 'none';
    this.els.next.textContent = s.next;
    this.els.song.textContent = [s.title, s.artist].filter(Boolean).join(' · ');
    this.els.btn.style.display = s.title ? '' : 'none';
    this.els.btn.textContent = s.playing ? 'Pause' : 'Play';
  }
}
