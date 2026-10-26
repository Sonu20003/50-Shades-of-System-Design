// ==========================================================================
//  Viz engine — tiny canvas framework behind every chapter's live animation
//
//  A viz definition looks like:
//    export default {
//      'ch08-load-balancing': {
//        title: 'Round-robin vs least-connections vs P2C',
//        aspect: [0.52, 1.05],            // height/width for [landscape, portrait]
//        setup(s) {                        // called on start + every restart
//          s.seg('algo', [['rr','Round robin'], ...], () => s.restart());
//          const nodes = ...;
//          return {
//            layout() { ... },             // place things using s.W / s.H / s.u
//            update(dt, t) { ... },
//            draw(ctx, t) { ... },
//            tap(x, y) { ... },            // optional
//          };
//        },
//      },
//    };
// ==========================================================================
import { esc, clamp, lerp, isDark, cssVar, rgba, prefersReduced, onTheme, haptic } from '../util.js';

const GROUP = (doc) => {
  if (doc.type === 'chapter') return 'p' + String(doc.part).padStart(2, '0');
  if (doc.type === 'case-study') return 'cases';
  if (doc.type === 'appendix') return 'apx';
  return null;
};

export async function mountViz(doc, slot) {
  const g = GROUP(doc);
  if (!g) return null;
  let mod;
  try { mod = await import(`./${g}.js`); } catch (e) { console.warn('viz module', g, e); return null; }
  const def = mod.default?.[doc.slug];
  if (!def || !slot.isConnected) return null;
  return createViz(slot, def);
}

// ---------------------------------------------------------------------------
export const ease = {
  io: (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2),
  out: (t) => 1 - Math.pow(1 - t, 3),
  in: (t) => t * t * t,
  smooth: (t) => t * t * (3 - 2 * t),
  back: (t) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
};

function palette() {
  const dark = isDark();
  return {
    dark,
    pc: cssVar('--pc') || '#8b5cf6',
    pc2: cssVar('--pc-2') || '#22d3ee',
    panel: dark ? '#13131f' : '#ffffff',
    panel2: dark ? '#1a1a2a' : '#f4f3ee',
    text: dark ? '#ececf4' : '#1d1d28',
    text2: dark ? '#a7a7bd' : '#55556a',
    text3: dark ? '#6c6c84' : '#8a8a9c',
    line: dark ? 'rgba(160,170,220,0.32)' : 'rgba(50,50,100,0.28)',
    faint: dark ? 'rgba(255,255,255,0.05)' : 'rgba(20,20,50,0.05)',
    grid: dark ? 'rgba(255,255,255,0.035)' : 'rgba(20,20,50,0.05)',
    ok: '#22c55e', warn: '#f59e0b', bad: '#ef4444', info: '#3b82f6',
    violet: '#8b5cf6', cyan: '#06b6d4', pink: '#ec4899', teal: '#14b8a6', orange: '#f97316', lime: '#84cc16', amber: '#f59e0b', blue: '#3b82f6', green: '#10b981', red: '#ef4444', indigo: '#6366f1', rose: '#f43f5e', sky: '#0ea5e9', yellow: '#eab308',
  };
}

// ---------------------------------------------------------------------------
export function createViz(slot, def) {
  const root = document.createElement('section');
  root.className = 'viz';
  root.setAttribute('aria-label', `Interactive animation: ${def.title}`);
  root.innerHTML = `
    <div class="viz-head">
      <span class="viz-live"><i></i>Live</span>
      <div class="viz-title">${esc(def.title)}</div>
      <div class="viz-btns">
        <button type="button" class="icon-btn" data-a="play" aria-label="Pause"><svg><use href="#i-pause"/></svg></button>
        <button type="button" class="icon-btn" data-a="reset" aria-label="Restart"><svg><use href="#i-refresh"/></svg></button>
        <button type="button" class="icon-btn" data-a="fs" aria-label="Full screen"><svg><use href="#i-expand"/></svg></button>
      </div>
    </div>
    <div class="viz-stage"><canvas></canvas></div>
    <div class="viz-controls" hidden></div>
    <div class="viz-legend" hidden></div>
    <div class="viz-caption"></div>`;
  slot.appendChild(root);

  const stage = root.querySelector('.viz-stage');
  const canvas = root.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  const controlsEl = root.querySelector('.viz-controls');
  const legendEl = root.querySelector('.viz-legend');
  const captionEl = root.querySelector('.viz-caption');
  const playBtn = root.querySelector('[data-a="play"]');

  let inst = null;
  let timers = [];
  let running = false, visible = false, userPaused = prefersReduced(), raf = 0, last = 0;
  let moversDrawn = false;
  let fs = false;

  // ---------------- the sandbox handed to each viz ----------------
  const s = {
    W: 0, H: 0, u: 1, fz: 1, portrait: false, t: 0,
    ctx, C: palette(), state: {}, movers: [],
    ease, lerp, clamp, rgba,
    rand: (a = 0, b = 1) => a + Math.random() * (b - a),
    randi: (a, b) => Math.floor(a + Math.random() * (b - a + 1)),
    pick: (arr) => arr[(Math.random() * arr.length) | 0],
    fs: (n) => n * s.fz,

    restart() { setup(); },
    haptic,

    // ----- controls -----
    seg(key, options, onChange, { label } = {}) {
      if (s.state[key] === undefined) s.state[key] = options[0][0];
      const wrap = document.createElement('div');
      wrap.className = 'seg'; wrap.setAttribute('role', 'tablist');
      if (label) wrap.setAttribute('aria-label', label);
      wrap.innerHTML = options.map(([v, l]) => `<button type="button" data-v="${esc(v)}" class="${String(s.state[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('');
      wrap.addEventListener('click', (e) => {
        const b = e.target.closest('button'); if (!b) return;
        const opt = options.find(([v]) => String(v) === b.dataset.v);
        s.state[key] = opt[0];
        wrap.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
        haptic(6);
        onChange?.(opt[0]);
      });
      controlsEl.appendChild(wrap); controlsEl.hidden = false;
      wrap.set = (v) => { s.state[key] = v; wrap.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.v === String(v))); };
      return wrap;
    },
    button(label, onClick, { cls = '', key } = {}) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = `vbtn ${cls}`; b.innerHTML = label;
      b.addEventListener('click', () => { haptic(10); onClick(b); if (!running && !userPaused) start(); });
      controlsEl.appendChild(b); controlsEl.hidden = false;
      if (key) s[key] = b;
      return b;
    },
    slider(key, { label, min, max, step = 1, value, fmt = (v) => v }, onInput) {
      if (s.state[key] === undefined) s.state[key] = value ?? min;
      const w = document.createElement('label');
      w.className = 'vslider';
      w.innerHTML = `<span>${label}</span><input type="range" min="${min}" max="${max}" step="${step}" value="${s.state[key]}"><output>${fmt(s.state[key])}</output>`;
      const inp = w.querySelector('input'), out = w.querySelector('output');
      const paint = () => inp.style.setProperty('--v', ((inp.value - min) / (max - min)) * 100 + '%');
      paint();
      inp.addEventListener('input', () => { s.state[key] = +inp.value; out.textContent = fmt(+inp.value); paint(); onInput?.(+inp.value); });
      controlsEl.appendChild(w); controlsEl.hidden = false;
      return w;
    },
    caption(html) { if (captionEl.innerHTML !== html) captionEl.innerHTML = html; },
    legend(items) {
      legendEl.innerHTML = items.map(([c, l]) => `<span><i style="background:${c}"></i>${l}</span>`).join('');
      legendEl.hidden = !items.length;
    },

    // ----- time -----
    after(sec, fn) { const h = { t: sec, fn }; timers.push(h); return h; },
    every(sec, fn, { jitter = 0, now = false } = {}) {
      const h = { t: now ? 0 : sec, fn: null, rep: sec, jitter, alive: true };
      h.fn = () => { if (!h.alive) return; fn(); h.t = sec + (jitter ? (Math.random() - 0.5) * 2 * jitter : 0); timers.push(h); };
      timers.push(h);
      return { cancel() { h.alive = false; } };
    },
    cancel(h) { if (h) { h.alive = false; timers = timers.filter((x) => x !== h); } },

    // ----- movers (packets) -----
    spawn(o) {
      const m = { t: 0, dur: 1, r: 4, trail: 0.18, arc: 0, delay: 0, alpha: 1, ...o };
      m.color = m.color || s.C.pc;
      s.movers.push(m);
      return m;
    },
    moverPos(m, t = m.t) {
      const a = pt(typeof m.from === 'function' ? m.from() : m.from);
      const b = pt(typeof m.to === 'function' ? m.to() : m.to);
      const e = m.ease ? m.ease(clamp(t, 0, 1)) : clamp(t, 0, 1);
      if (m.path) return m.path(e, a, b);
      let x = lerp(a[0], b[0], e), y = lerp(a[1], b[1], e);
      if (m.arc) { const dx = b[0] - a[0], dy = b[1] - a[1]; const k = Math.sin(e * Math.PI) * m.arc; x += -dy * k; y += dx * k; }
      return [x, y];
    },
    drawMovers() {
      moversDrawn = true;
      const c = s.ctx;
      if (s.C.dark) c.globalCompositeOperation = 'lighter';
      for (const m of s.movers) {
        if (m.delay > 0 || m.hidden) continue;
        const [x, y] = s.moverPos(m);
        c.globalAlpha = m.alpha;
        if (m.trail > 0) {
          const [tx, ty] = s.moverPos(m, Math.max(0, m.t - m.trail));
          const g = c.createLinearGradient(tx, ty, x, y);
          g.addColorStop(0, rgba(m.color, 0)); g.addColorStop(1, rgba(m.color, 0.85));
          c.strokeStyle = g; c.lineWidth = m.r * 1.1; c.lineCap = 'round';
          c.beginPath(); c.moveTo(tx, ty); c.lineTo(x, y); c.stroke();
        }
        if (m.draw) { m.draw(c, x, y, m); continue; }
        c.fillStyle = m.color;
        c.beginPath(); c.arc(x, y, m.r, 0, Math.PI * 2); c.fill();
        if (m.label) { c.globalCompositeOperation = 'source-over'; s.text(m.label, x, y - m.r - s.fs(7), { size: 9.5, color: s.C.text, weight: 700, mono: true }); if (s.C.dark) c.globalCompositeOperation = 'lighter'; }
      }
      c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    },

    // ----- drawing helpers -----
    rr(x, y, w, h, r) { const c = s.ctx; c.beginPath(); if (c.roundRect) c.roundRect(x, y, w, h, Math.max(0, Math.min(r, w / 2, h / 2))); else c.rect(x, y, w, h); },
    text(str, x, y, o = {}) {
      const c = s.ctx;
      c.save();
      c.globalAlpha *= o.alpha ?? 1;
      c.fillStyle = o.color || s.C.text;
      c.font = `${o.weight || 500} ${Math.round(s.fs(o.size || 12) * 10) / 10}px ${o.mono ? '"JetBrains Mono", ui-monospace, monospace' : o.display ? '"Space Grotesk", Inter, sans-serif' : 'Inter, ui-sans-serif, sans-serif'}`;
      c.textAlign = o.align || 'center'; c.textBaseline = o.baseline || 'middle';
      if (o.maxW) { let t = String(str); while (t.length > 2 && c.measureText(t).width > o.maxW) t = t.slice(0, -2) + '…'; str = t; }
      c.fillText(str, x, y);
      c.restore();
    },
    box(x, y, w, h, o = {}) {
      const c = s.ctx, col = o.color || s.C.pc;
      c.save();
      c.globalAlpha *= o.alpha ?? 1;
      if (o.scale && o.scale !== 1) { c.translate(x, y); c.scale(o.scale, o.scale); c.translate(-x, -y); }
      s.rr(x - w / 2, y - h / 2, w, h, o.r ?? 9 * s.u);
      if (o.glow) { c.shadowColor = col; c.shadowBlur = o.glow; }
      c.fillStyle = o.fill || s.C.panel; c.fill();
      c.shadowBlur = 0;
      if (o.tint !== 0) { c.fillStyle = rgba(col, o.tint ?? 0.12); c.fill(); }
      if (o.progress != null) {
        c.save(); s.rr(x - w / 2, y - h / 2, w, h, o.r ?? 9 * s.u); c.clip();
        c.fillStyle = rgba(o.progressColor || col, 0.35); c.fillRect(x - w / 2, y + h / 2 - h * clamp(o.progress, 0, 1), w, h * clamp(o.progress, 0, 1));
        c.restore();
      }
      c.lineWidth = o.lw || 1.5; c.strokeStyle = o.stroke || col;
      if (o.dash) c.setLineDash(o.dash);
      if (o.lw !== 0) c.stroke();
      c.setLineDash([]);
      if (o.label != null) s.text(o.label, x, y + (o.sub ? -s.fs(6.5) : 0), { size: o.size || 12, weight: o.weight || 650, color: o.textColor || s.C.text, maxW: w - 8, mono: o.mono });
      if (o.sub != null) s.text(o.sub, x, y + s.fs(8), { size: o.subSize || 9.5, color: o.subColor || s.C.text2, mono: true, maxW: w - 6 });
      c.restore();
    },
    cyl(x, y, w, h, o = {}) {
      const c = s.ctx, col = o.color || s.C.green, ry = Math.min(h * 0.18, 8 * s.u);
      c.save();
      c.globalAlpha *= o.alpha ?? 1;
      if (o.glow) { c.shadowColor = col; c.shadowBlur = o.glow; }
      c.beginPath();
      c.ellipse(x, y - h / 2 + ry, w / 2, ry, 0, Math.PI, 0);
      c.lineTo(x + w / 2, y + h / 2 - ry);
      c.ellipse(x, y + h / 2 - ry, w / 2, ry, 0, 0, Math.PI);
      c.closePath();
      c.fillStyle = o.fill || s.C.panel; c.fill(); c.shadowBlur = 0;
      c.fillStyle = rgba(col, o.tint ?? 0.12); c.fill();
      if (o.level != null) {
        c.save(); c.clip();
        c.fillStyle = rgba(o.levelColor || col, 0.35);
        const lh = (h - ry) * clamp(o.level, 0, 1);
        c.fillRect(x - w / 2, y + h / 2 - lh, w, lh);
        c.restore();
      }
      c.lineWidth = o.lw || 1.5; c.strokeStyle = col; c.stroke();
      c.beginPath(); c.ellipse(x, y - h / 2 + ry, w / 2, ry, 0, 0, Math.PI); c.stroke();
      if (o.label != null) s.text(o.label, x, y + ry * 0.5 + (o.sub ? -s.fs(5) : 0), { size: o.size || 11.5, weight: 650, color: o.textColor || s.C.text, maxW: w - 6 });
      if (o.sub != null) s.text(o.sub, x, y + ry * 0.5 + s.fs(8), { size: 9.5, color: s.C.text2, mono: true, maxW: w - 6 });
      c.restore();
    },
    circle(x, y, r, o = {}) {
      const c = s.ctx, col = o.color || s.C.pc;
      c.save(); c.globalAlpha *= o.alpha ?? 1;
      if (o.glow) { c.shadowColor = col; c.shadowBlur = o.glow; }
      c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
      if (o.fill !== false) { c.fillStyle = o.fill || rgba(col, o.tint ?? 0.2); c.fill(); }
      c.shadowBlur = 0;
      if (o.stroke !== false) { c.lineWidth = o.lw || 1.5; c.strokeStyle = o.stroke || col; if (o.dash) c.setLineDash(o.dash); c.stroke(); c.setLineDash([]); }
      if (o.label != null) s.text(o.label, x, y + (o.sub ? -s.fs(5) : 0), { size: o.size || 11, weight: 700, color: o.textColor || s.C.text, mono: o.mono });
      if (o.sub != null) s.text(o.sub, x, y + s.fs(8), { size: 9, color: s.C.text2, mono: true });
      c.restore();
    },
    line(x1, y1, x2, y2, o = {}) {
      const c = s.ctx;
      c.save(); c.globalAlpha *= o.alpha ?? 1;
      c.strokeStyle = o.color || s.C.line; c.lineWidth = o.width || 1.4; c.lineCap = 'round';
      if (o.dash) { c.setLineDash(o.dash); if (o.flow) c.lineDashOffset = -s.t * o.flow; }
      c.beginPath(); c.moveTo(x1, y1);
      if (o.curve) { const mx = (x1 + x2) / 2; if (o.curve === 'v') { const my = (y1 + y2) / 2; c.bezierCurveTo(x1, my, x2, my, x2, y2); } else c.bezierCurveTo(mx, y1, mx, y2, x2, y2); }
      else c.lineTo(x2, y2);
      c.stroke();
      c.setLineDash([]);
      if (o.arrow) s.arrowHead(x1, y1, x2, y2, o);
      c.restore();
    },
    arrowHead(x1, y1, x2, y2, o = {}) {
      const c = s.ctx, a = Math.atan2(y2 - y1, x2 - x1), L = (o.head || 8) * s.u;
      const bx = x2 - Math.cos(a) * (o.inset || 0), by = y2 - Math.sin(a) * (o.inset || 0);
      c.fillStyle = o.color || s.C.line;
      c.beginPath(); c.moveTo(bx, by); c.lineTo(bx - L * Math.cos(a - 0.45), by - L * Math.sin(a - 0.45)); c.lineTo(bx - L * Math.cos(a + 0.45), by - L * Math.sin(a + 0.45)); c.closePath(); c.fill();
    },
    bar(x, y, w, h, frac, o = {}) {
      const c = s.ctx, col = o.color || s.C.pc;
      c.save(); c.globalAlpha *= o.alpha ?? 1;
      s.rr(x, y, w, h, o.r ?? h / 2); c.fillStyle = o.bg || s.C.faint; c.fill();
      const f = clamp(frac, 0, 1);
      if (o.vertical) { s.rr(x, y + h * (1 - f), w, h * f, o.r ?? w / 2); } else s.rr(x, y, w * f, h, o.r ?? h / 2);
      c.fillStyle = col; if (f > 0.001) c.fill();
      c.restore();
    },
    pill(str, x, y, o = {}) {
      const c = s.ctx, col = o.color || s.C.pc;
      c.save();
      c.font = `700 ${s.fs(o.size || 10)}px "JetBrains Mono", monospace`;
      const w = c.measureText(str).width + s.fs(14), h = s.fs((o.size || 10) + 8);
      c.globalAlpha *= o.alpha ?? 1;
      s.rr(x - (o.align === 'left' ? 0 : w / 2), y - h / 2, w, h, h / 2);
      c.fillStyle = o.solid ? col : rgba(col, 0.16); c.fill();
      if (!o.solid) { c.strokeStyle = rgba(col, 0.5); c.lineWidth = 1; c.stroke(); }
      c.fillStyle = o.solid ? '#fff' : (o.textColor || col);
      c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillText(str, x + (o.align === 'left' ? w / 2 : 0), y + 0.5);
      c.restore();
      return w;
    },
    user(x, y, o = {}) {
      const c = s.ctx, col = o.color || s.C.violet, k = (o.size || 1) * s.u;
      c.save(); c.globalAlpha *= o.alpha ?? 1; c.fillStyle = col;
      c.beginPath(); c.arc(x, y - 5 * k, 4.2 * k, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.ellipse(x, y + 6 * k, 7 * k, 5.5 * k, 0, Math.PI, 0); c.fill();
      c.restore();
    },
    grid(step = 28) {
      const c = s.ctx; c.save(); c.strokeStyle = s.C.grid; c.lineWidth = 1;
      for (let x = (s.W % step) / 2; x < s.W; x += step) { c.beginPath(); c.moveTo(x, 0); c.lineTo(x, s.H); c.stroke(); }
      for (let y = (s.H % step) / 2; y < s.H; y += step) { c.beginPath(); c.moveTo(0, y); c.lineTo(s.W, y); c.stroke(); }
      c.restore();
    },
    burst(x, y, color, n = 10) { // little particle pop
      for (let i = 0; i < n; i++) {
        const a = Math.random() * Math.PI * 2, d = s.rand(14, 34) * s.u;
        s.spawn({ from: [x, y], to: [x + Math.cos(a) * d, y + Math.sin(a) * d], dur: s.rand(0.35, 0.6), r: s.rand(1.2, 2.4), color, trail: 0.4, ease: ease.out });
      }
    },
    inBox(px, py, n, pad = 6) { return Math.abs(px - n.x) <= (n.w || 40) / 2 + pad && Math.abs(py - n.y) <= (n.h || 30) / 2 + pad; },
    near(px, py, n, r = 26) { return Math.hypot(px - n.x, py - n.y) <= r * s.u; },
    fmt(n, d = 0) { return n >= 1e9 ? (n / 1e9).toFixed(d || 1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(d || 1) + 'M' : n >= 1e4 ? (n / 1e3).toFixed(d) + 'k' : n.toFixed(d); },
  };
  const pt = (p) => (Array.isArray(p) ? p : [p.x, p.y]);

  // ---------------- sizing ----------------
  const aspect = def.aspect || [0.54, 1.05];
  function resize() {
    const r = stage.getBoundingClientRect();
    const W = r.width;
    if (!W) return;
    s.portrait = W < 560;
    let H;
    if (fs) H = stage.clientHeight || innerHeight * 0.7;
    else { H = clamp(Math.round(W * (s.portrait ? aspect[1] : aspect[0])), 240, s.portrait ? 560 : 500); stage.style.height = H + 'px'; }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    canvas.style.height = H + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    s.W = W; s.H = H;
    s.u = s.portrait ? clamp(W / 500, 0.62, 1.1) : clamp(Math.min(W / 720, H / 390), 0.62, 1.3);
    s.fz = clamp(W / 700, 0.84, 1.12);
    inst?.layout?.();
    if (!running) frame(performance.now(), true);
  }

  function setup() {
    timers = [];
    s.movers = [];
    s.t = 0;
    controlsEl.innerHTML = ''; controlsEl.hidden = true;
    legendEl.innerHTML = ''; legendEl.hidden = true;
    s.C = palette();
    inst = def.setup(s) || {};
    if (def.caption && !captionEl.innerHTML) s.caption(def.caption);
    inst.layout?.();
    if (!running) frame(performance.now(), true);
  }

  function frame(now, still) {
    raf = 0;
    if (!inst) { if (running) raf = requestAnimationFrame(frame); return; }
    const dt = still ? 0 : Math.max(0, Math.min(0.05, (now - last) / 1000));
    last = now;
    if (!still) {
      s.t += dt;
      // timers
      if (timers.length) {
        const due = [];
        for (const h of timers) { h.t -= dt; if (h.t <= 0) due.push(h); }
        if (due.length) { timers = timers.filter((h) => h.t > 0); for (const h of due) if (h.alive !== false) h.fn(); }
      }
      // movers
      for (let i = s.movers.length - 1; i >= 0; i--) {
        const m = s.movers[i];
        if (m.delay > 0) { m.delay -= dt; continue; }
        m.t += dt / m.dur;
        if (m.t >= 1) { s.movers.splice(i, 1); m.t = 1; m.onDone?.(m); }
      }
      try { inst.update?.(dt, s.t); } catch (e) { report(e); }
    }
    ctx.clearRect(0, 0, s.W, s.H);
    moversDrawn = false;
    try {
      ctx.save();
      inst.draw?.(ctx, s.t);
      ctx.restore();
      if (!moversDrawn) s.drawMovers();
      inst.overlay?.(ctx, s.t);
    } catch (e) { report(e); ctx.restore(); }
    if (running) raf = requestAnimationFrame(frame);
  }

  let reported = false;
  function report(e) { if (!reported) { reported = true; console.error('[viz] ' + def.title, e); } }

  function start() {
    if (running || userPaused || !visible || document.hidden) return;
    running = true; last = performance.now();
    raf = requestAnimationFrame(frame);
    root.classList.remove('paused');
  }
  function stop() { running = false; if (raf) cancelAnimationFrame(raf); raf = 0; root.classList.add('paused'); }
  function setPlayIcon() {
    playBtn.innerHTML = `<svg><use href="#${userPaused ? 'i-play' : 'i-pause'}"/></svg>`;
    playBtn.setAttribute('aria-label', userPaused ? 'Play' : 'Pause');
  }

  // ---------------- wiring ----------------
  root.querySelector('.viz-btns').addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    haptic(8);
    if (b.dataset.a === 'play') { userPaused = !userPaused; setPlayIcon(); userPaused ? stop() : start(); }
    else if (b.dataset.a === 'reset') { setup(); if (userPaused) { userPaused = false; setPlayIcon(); } start(); }
    else if (b.dataset.a === 'fs') toggleFs();
  });
  function toggleFs(force) {
    fs = force ?? !fs;
    document.body.classList.toggle('viz-fs-on', fs);
    stage.style.height = fs ? '' : stage.style.height;
    if (fs) { stage.style.height = ''; history.pushState?.({ vizfs: 1 }, ''); }
    requestAnimationFrame(resize);
  }
  const onPop = () => { if (fs) toggleFs(false); };
  addEventListener('popstate', onPop);
  const onKey = (e) => { if (e.key === 'Escape' && fs) toggleFs(false); };
  addEventListener('keydown', onKey);

  canvas.addEventListener('pointerdown', (e) => {
    if (!inst?.tap) return;
    const r = canvas.getBoundingClientRect();
    inst.tap(e.clientX - r.left, e.clientY - r.top);
    if (!running && !userPaused) start();
    if (!running) frame(performance.now(), true);
  });

  const ro = new ResizeObserver(() => resize());
  ro.observe(stage);
  const io = new IntersectionObserver(([en]) => { visible = en.isIntersecting; visible ? start() : stop(); }, { threshold: 0.05 });
  io.observe(root);
  const onVis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', onVis);
  const offTheme = onTheme(() => { s.C = palette(); if (!running) frame(performance.now(), true); });
  // part colour is set on the page before mount; refresh once it settles
  requestAnimationFrame(() => { s.C = palette(); });

  setPlayIcon();
  resize();
  setup();
  if (userPaused) stop();

  return () => {
    stop(); ro.disconnect(); io.disconnect(); offTheme();
    document.removeEventListener('visibilitychange', onVis);
    removeEventListener('popstate', onPop); removeEventListener('keydown', onKey);
    if (fs) document.body.classList.remove('viz-fs-on');
    root.remove();
  };
}
