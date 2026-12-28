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
    const v = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    const doc = win.document;
    doc.title = 'LyricWave';
    const style = doc.createElement('style');
    style.textContent = `
      *{box-sizing:border-box}
      html,body{height:100%;margin:0}
      body{display:flex;flex-direction:column;background:${v('--bg', '#111')};color:${v('--text', '#fff')};
        font-family:${v('--font-ui', 'system-ui, sans-serif')};padding:12px 16px}
      main{flex:1;min-height:0;display:flex;flex-direction:column;justify-content:center;gap:8px;text-align:center;overflow:hidden}
      .dim{color:${v('--text-muted', '#aaa')};font-size:14px;line-height:1.3;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-height:18px}
      .line{font-size:clamp(20px,6.4vw,44px);font-weight:700;line-height:1.2;overflow-wrap:anywhere}
      footer{display:flex;align-items:center;gap:10px;font-size:13px}
      footer span{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:${v('--text-muted', '#aaa')}}
      button{border:0;border-radius:999px;padding:8px 14px;font:600 13px inherit;cursor:pointer;
        background:${v('--accent', '#fff')};color:${v('--accent-contrast', '#000')}}`;
    doc.head.append(style);
    const el = (tag, cls) => { const n = doc.createElement(tag); if (cls) n.className = cls; return n; };
    const main = el('main');
    this.els = { prev: el('div', 'dim'), line: el('div', 'line'), sub: el('div', 'dim'), next: el('div', 'dim'), song: el('span'), btn: el('button') };
    main.append(this.els.prev, this.els.line, this.els.sub, this.els.next);
    const footer = el('footer');
    this.els.btn.type = 'button';
    this.els.btn.addEventListener('click', () => this.onToggle());
    footer.append(this.els.song, this.els.btn);
    doc.body.append(main, footer);
    win.addEventListener('pagehide', () => { this.win = null; this.els = null; this.onClose(); });
    this.paint();
  }

  close() { if (this.isOpen) this.win.close(); }

  update(patch) {
    Object.assign(this.state, patch);
    this.paint();
  }

  paint() {
    if (!this.isOpen || !this.els) return;
    const s = this.state;
    this.els.prev.textContent = s.prev;
    this.els.line.textContent = s.line || '♪';
    this.els.sub.textContent = s.sub;
    this.els.sub.style.display = s.sub ? '' : 'none';
    this.els.next.textContent = s.next;
    this.els.song.textContent = [s.title, s.artist].filter(Boolean).join(' · ');
    this.els.btn.textContent = s.playing ? 'Pause' : 'Play';
  }
}
