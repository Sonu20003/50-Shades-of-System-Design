// Home page: hero network, Scale Ladder scroll-story, parts grid, deep dives.
import { $, $$, esc, clamp, lerp, prefersReduced, isDark, rgba, reveal, haptic, rafThrottle } from './util.js';

// --------------------------------------------------------------------------
// Canvas loop helper (DPR aware, pauses offscreen / in background tabs)
// --------------------------------------------------------------------------
export function canvasLoop(canvas, draw, { onResize, maxDpr = 2 } = {}) {
  const ctx = canvas.getContext('2d');
  const st = { w: 0, h: 0, raf: 0, running: false, visible: true, last: 0, time: 0 };
  const resize = () => {
    const r = canvas.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const dpr = Math.min(maxDpr, window.devicePixelRatio || 1);
    st.w = r.width; st.h = r.height;
    canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    onResize?.(st.w, st.h);
    if (!st.running) draw(ctx, st.w, st.h, 0, st.time);
  };
  const frame = (t) => {
    st.raf = 0;
    const dt = Math.max(0, Math.min(0.05, (t - st.last) / 1000));
    st.last = t; st.time += dt;
    draw(ctx, st.w, st.h, dt, st.time);
    if (st.running) st.raf = requestAnimationFrame(frame);
  };
  const start = () => {
    if (st.running || !st.visible || document.hidden) return;
    st.running = true; st.last = performance.now(); st.raf = requestAnimationFrame(frame);
  };
  const stop = () => { st.running = false; if (st.raf) cancelAnimationFrame(st.raf); st.raf = 0; };
  const ro = new ResizeObserver(resize); ro.observe(canvas);
  const io = new IntersectionObserver(([e]) => { st.visible = e.isIntersecting; st.visible ? start() : stop(); }); io.observe(canvas);
  const vis = () => (document.hidden ? stop() : start());
  document.addEventListener('visibilitychange', vis);
  resize();
  if (prefersReduced()) {
    // a short settle, then freeze — calm but not empty
    for (let i = 0; i < 90; i++) { st.time += 1 / 60; draw(ctx, st.w, st.h, 1 / 60, st.time); }
  } else start();
  return { st, stop: () => { stop(); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', vis); } };
}

// --------------------------------------------------------------------------
// HERO — a living network of services with requests hopping between them
// --------------------------------------------------------------------------
function heroNetwork(canvas) {
  const PAL = ['#a78bfa', '#818cf8', '#22d3ee', '#2dd4bf', '#34d399', '#f472b6'];
  let nodes = [], packets = [], rings = [];
  const ptr = { x: -9999, y: -9999, on: false };
  let spawnAcc = 0, ringAcc = 0;
  const init = (w, h) => {
    const n = Math.round(clamp((w * h) / 12500, 34, 120));
    nodes = Array.from({ length: n }, () => {
      const z = 0.3 + Math.random() * 0.7;
      const x = Math.random() * w;
      const ci = clamp(Math.floor((x / w) * 4 + Math.random() * 1.6), 0, PAL.length - 1);
      return { x, y: Math.random() * h, z, vx: (Math.random() - 0.5) * 14 * z, vy: (Math.random() - 0.5) * 14 * z, r: 1 + z * 2.4, c: PAL[ci], pulse: 0 };
    });
    packets = []; rings = [];
  };
  const move = (e) => { const r = canvas.getBoundingClientRect(); ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top; ptr.on = true; };
  const leave = () => { ptr.on = false; ptr.x = ptr.y = -9999; };
  const host = canvas.parentElement;
  host.addEventListener('pointermove', move, { passive: true });
  host.addEventListener('pointerleave', leave);

  const loop = canvasLoop(canvas, (ctx, w, h, dt) => {
    const dark = isDark();
    ctx.clearRect(0, 0, w, h);
    // core glow
    const g = ctx.createRadialGradient(w / 2, h * 0.42, 0, w / 2, h * 0.42, Math.max(w, h) * 0.55);
    g.addColorStop(0, dark ? 'rgba(124,58,237,0.20)' : 'rgba(124,58,237,0.10)');
    g.addColorStop(0.45, dark ? 'rgba(8,145,178,0.08)' : 'rgba(8,145,178,0.05)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

    const D = clamp(Math.min(w, h) * 0.2, 90, 170);
    const D2 = D * D;
    for (const n of nodes) {
      n.x += n.vx * dt; n.y += n.vy * dt;
      if (ptr.on) {
        const dx = n.x - ptr.x, dy = n.y - ptr.y, d2 = dx * dx + dy * dy;
        if (d2 < 22000 && d2 > 1) { const f = (1 - d2 / 22000) * 60 * dt * n.z; const d = Math.sqrt(d2); n.x += (dx / d) * f; n.y += (dy / d) * f; }
      }
      if (n.x < -20) n.x = w + 20; else if (n.x > w + 20) n.x = -20;
      if (n.y < -20) n.y = h + 20; else if (n.y > h + 20) n.y = -20;
      n.pulse = Math.max(0, n.pulse - dt * 1.6);
    }
    // links
    const adj = nodes.map(() => []);
    const edges = [];
    ctx.lineWidth = 1;
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        const dx = a.x - b.x, dy = a.y - b.y, d2 = dx * dx + dy * dy;
        if (d2 > D2) continue;
        const k = 1 - Math.sqrt(d2) / D;
        const al = k * (dark ? 0.32 : 0.22) * Math.min(a.z, b.z);
        ctx.strokeStyle = dark ? `rgba(165,180,252,${al})` : `rgba(67,56,202,${al})`;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        adj[i].push(j); adj[j].push(i); edges.push([i, j]);
      }
      if (ptr.on) {
        const dx = a.x - ptr.x, dy = a.y - ptr.y, d2 = dx * dx + dy * dy;
        if (d2 < 32000) { ctx.strokeStyle = dark ? `rgba(34,211,238,${(1 - d2 / 32000) * 0.5})` : `rgba(8,145,178,${(1 - d2 / 32000) * 0.4})`; ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(ptr.x, ptr.y); ctx.stroke(); }
      }
    }
    // spawn request packets
    spawnAcc += dt * clamp(nodes.length / 9, 4, 12);
    while (spawnAcc > 1 && edges.length) {
      spawnAcc -= 1;
      if (packets.length > 60) break;
      const [i, j] = edges[(Math.random() * edges.length) | 0];
      const [a, b] = Math.random() < 0.5 ? [i, j] : [j, i];
      packets.push({ a, b, t: 0, s: 1.1 + Math.random() * 1.3, c: nodes[a].c, hops: (Math.random() * 4) | 0 });
    }
    ringAcc += dt;
    if (ringAcc > 2.2 && nodes.length) { ringAcc = 0; const n = nodes[(Math.random() * nodes.length) | 0]; rings.push({ x: n.x, y: n.y, r: 0, c: n.c }); n.pulse = 1; }
    // rings
    for (let i = rings.length - 1; i >= 0; i--) {
      const r = rings[i]; r.r += dt * 70;
      const al = Math.max(0, 1 - r.r / 110);
      if (al <= 0) { rings.splice(i, 1); continue; }
      ctx.strokeStyle = rgba(r.c, al * (dark ? 0.6 : 0.45)); ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, Math.PI * 2); ctx.stroke();
    }
    // packets
    if (dark) ctx.globalCompositeOperation = 'lighter';
    for (let i = packets.length - 1; i >= 0; i--) {
      const p = packets[i];
      p.t += dt * p.s;
      const A = nodes[p.a], B = nodes[p.b];
      if (p.t >= 1) {
        B.pulse = Math.min(1, B.pulse + 0.7);
        const nb = adj[p.b];
        if (p.hops > 0 && nb.length) { p.a = p.b; p.b = nb[(Math.random() * nb.length) | 0]; p.t = 0; p.hops--; }
        else { packets.splice(i, 1); }
        continue;
      }
      const x = lerp(A.x, B.x, p.t), y = lerp(A.y, B.y, p.t);
      const tx = lerp(A.x, B.x, Math.max(0, p.t - 0.22)), ty = lerp(A.y, B.y, Math.max(0, p.t - 0.22));
      const grd = ctx.createLinearGradient(tx, ty, x, y);
      grd.addColorStop(0, rgba(p.c, 0)); grd.addColorStop(1, rgba(p.c, 0.9));
      ctx.strokeStyle = grd; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = dark ? '#fff' : p.c;
      ctx.beginPath(); ctx.arc(x, y, 1.8, 0, Math.PI * 2); ctx.fill();
    }
    // nodes
    for (const n of nodes) {
      const rr = n.r * (1 + n.pulse * 0.9);
      if (n.pulse > 0.05) {
        const gg = ctx.createRadialGradient(n.x, n.y, 0, n.x, n.y, rr * 6);
        gg.addColorStop(0, rgba(n.c, 0.45 * n.pulse)); gg.addColorStop(1, rgba(n.c, 0));
        ctx.fillStyle = gg; ctx.beginPath(); ctx.arc(n.x, n.y, rr * 6, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = rgba(n.c, 0.35 + n.z * 0.6);
      ctx.beginPath(); ctx.arc(n.x, n.y, rr, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }, { onResize: init });
  return () => { loop.stop(); host.removeEventListener('pointermove', move); host.removeEventListener('pointerleave', leave); };
}

// --------------------------------------------------------------------------
// STORY — the Scale Ladder, one architecture morphing as you scroll
// --------------------------------------------------------------------------
const T = {
  users: { c: '#a78bfa', w: 0, h: 0 },
  lb: { c: '#3b82f6', w: 64, h: 34, label: 'LB' },
  app: { c: '#22d3ee', w: 62, h: 30 },
  mono: { c: '#22d3ee', w: 120, h: 70 },
  cache: { c: '#f59e0b', w: 64, h: 30 },
  db: { c: '#10b981', w: 70, h: 36, cyl: true },
  replica: { c: '#34d399', w: 66, h: 34, cyl: true },
  queue: { c: '#ec4899', w: 68, h: 30 },
  worker: { c: '#f472b6', w: 62, h: 30 },
  edge: { c: '#06b6d4', w: 68, h: 34 },
  cell: { c: '#ef4444', w: 150, h: 92 },
  global: { c: '#10b981', w: 96, h: 50, cyl: true },
};
const apps = (n, u, lbl = 'App') => Array.from({ length: n }, (_, i) => [`app${i + 1}`, 'app', u, n === 1 ? 0.5 : 0.08 + (0.84 * i) / (n - 1), lbl]);
const STAGES = [
  {
    key: 'hobby', name: 'Hobby', color: '#22c55e', qps: 50, rate: 2.2,
    nodes: [['users', 'users', 0.05, 0.5, 'Users'], ['app1', 'mono', 0.55, 0.5, 'App + DB']],
    edges: [['users', 'app1']],
    routes: [['users', 'app1']],
  },
  {
    key: 'growth', name: 'Growth', color: '#eab308', qps: 2000, rate: 6,
    nodes: [['users', 'users', 0.03, 0.5, 'Users'], ['lb', 'lb', 0.2, 0.5, 'LB'], ...apps(3, 0.42),
      ['cache', 'cache', 0.68, 0.13, 'Cache'], ['db', 'db', 0.68, 0.5, 'Primary'], ['rep1', 'replica', 0.92, 0.5, 'Replica'],
      ['queue', 'queue', 0.68, 0.87, 'Queue'], ['worker', 'worker', 0.92, 0.87, 'Worker']],
    edges: [['users', 'lb'], ['lb', 'app1'], ['lb', 'app2'], ['lb', 'app3'], ['app1', 'cache'], ['app2', 'cache'], ['app1', 'db'], ['app2', 'db'], ['app3', 'db'], ['db', 'rep1'], ['app3', 'queue'], ['queue', 'worker']],
    routes: [['users', 'lb', '@app', 'cache'], ['users', 'lb', '@app', 'cache'], ['users', 'lb', '@app', 'db'], ['db', 'rep1'], ['users', 'lb', 'app3', 'queue', 'worker']],
    pick: { '@app': ['app1', 'app2', 'app3'] },
  },
  {
    key: 'scale', name: 'Scale', color: '#f97316', qps: 60000, rate: 11,
    nodes: [['users', 'users', 0.02, 0.5, 'Users'], ['cdn', 'edge', 0.15, 0.5, 'CDN'], ['lb', 'lb', 0.29, 0.5, 'LB'], ...apps(6, 0.46),
      ['cache', 'cache', 0.67, 0.1, 'Redis'], ['cache2', 'cache', 0.67, 0.27, 'Redis'],
      ['db', 'db', 0.9, 0.12, 'Shard 1'], ['shard2', 'db', 0.9, 0.33, 'Shard 2'], ['shard3', 'db', 0.9, 0.54, 'Shard 3'],
      ['queue', 'queue', 0.67, 0.78, 'Kafka'], ['worker', 'worker', 0.9, 0.85, 'Streams']],
    edges: [['users', 'cdn'], ['cdn', 'lb'], ...[1, 2, 3, 4, 5, 6].map((i) => ['lb', `app${i}`]),
      ['app1', 'cache'], ['app2', 'cache'], ['app3', 'cache2'], ['app4', 'cache2'],
      ['app2', 'db'], ['app3', 'shard2'], ['app4', 'shard3'], ['app5', 'shard3'], ['app1', 'db'],
      ['app5', 'queue'], ['app6', 'queue'], ['queue', 'worker']],
    routes: [['users', 'cdn'], ['users', 'cdn'], ['users', 'cdn', 'lb', '@a12', 'cache'], ['users', 'cdn', 'lb', '@a34', 'cache2'],
      ['users', 'cdn', 'lb', 'app2', 'db'], ['users', 'cdn', 'lb', 'app3', 'shard2'], ['users', 'cdn', 'lb', '@a45', 'shard3'], ['users', 'cdn', 'lb', '@a56', 'queue', 'worker']],
    pick: { '@a12': ['app1', 'app2'], '@a34': ['app3', 'app4'], '@a45': ['app4', 'app5'], '@a56': ['app5', 'app6'] },
  },
  {
    key: 'hyper', name: 'Hyperscale', color: '#ef4444', qps: 3000000, rate: 16,
    nodes: [['users', 'users', 0.02, 0.5, 'Users'], ['users2', 'users', 0.02, 0.12, 'EU users'], ['users3', 'users', 0.02, 0.88, 'APAC users'],
      ['cdn', 'edge', 0.17, 0.5, 'Anycast'],
      ['cellA', 'cell', 0.5, 0.16, 'us-east'], ['cellB', 'cell', 0.5, 0.5, 'eu-west'], ['cellC', 'cell', 0.5, 0.84, 'ap-south'],
      ['db', 'global', 0.88, 0.5, 'Global DB'], ['queue', 'queue', 0.88, 0.14, 'Event log'], ['worker', 'worker', 0.88, 0.86, 'ML / Analytics']],
    edges: [['users', 'cdn'], ['users2', 'cdn'], ['users3', 'cdn'], ['cdn', 'cellA'], ['cdn', 'cellB'], ['cdn', 'cellC'],
      ['cellA', 'db'], ['cellB', 'db'], ['cellC', 'db'], ['cellA', 'queue'], ['cellB', 'queue'], ['cellC', 'worker'], ['cellA', 'cellB', 'arc'], ['cellB', 'cellC', 'arc']],
    routes: [['@u', 'cdn', '@cell'], ['@u', 'cdn', '@cell'], ['@u', 'cdn', '@cell', 'db'], ['cellA', 'cellB'], ['cellB', 'cellC'], ['cellC', 'cellB'], ['cellA', 'queue'], ['cellC', 'worker']],
    pick: { '@u': ['users', 'users2', 'users3'], '@cell': ['cellA', 'cellB', 'cellC'] },
  },
];
const stageNodes = STAGES.map((s) => new Map(s.nodes.map(([id, type, u, v, label]) => [id, { id, type, u, v, label }])));
const ALL_IDS = [...new Set(STAGES.flatMap((s) => s.nodes.map((n) => n[0])))];

function storyScene(canvas, getStage) {
  let packets = [];
  let acc = 0;
  let rect = { x: 0, y: 0, w: 1, h: 1, portrait: false, S: 1 };
  const layout = (w, h) => {
    const portrait = w < 900;
    if (portrait) rect = { x: w * 0.08, y: h * 0.14, w: w * 0.84, h: h * 0.36, portrait };
    else rect = { x: w * 0.42, y: h * 0.15, w: w * 0.54, h: h * 0.74, portrait };
    rect.S = clamp(Math.min(rect.w / (portrait ? 420 : 640), rect.h / (portrait ? 520 : 420)), 0.52, 1.25);
    packets = [];
  };
  const pos = (n) => (rect.portrait ? [rect.x + n.v * rect.w, rect.y + n.u * rect.h] : [rect.x + n.u * rect.w, rect.y + n.v * rect.h]);
  const ease = (t) => t * t * (3 - 2 * t);
  const pulses = new Map();

  function nodeState(id, s) {
    const i = Math.floor(s), t = ease(s - i);
    const A = stageNodes[i].get(id), B = stageNodes[Math.min(3, i + 1)].get(id);
    if (A && B) {
      const [ax, ay] = pos(A), [bx, by] = pos(B);
      return { x: lerp(ax, bx, t), y: lerp(ay, by, t), a: 1, type: t < 0.5 ? A.type : B.type, label: t < 0.5 ? A.label : B.label, mix: A.type !== B.type ? t : -1, ta: A.type, tb: B.type };
    }
    if (A) { const [x, y] = pos(A); return { x, y, a: 1 - t, type: A.type, label: A.label }; }
    if (B) { const [x, y] = pos(B); return { x, y, a: t, type: B.type, label: B.label }; }
    return null;
  }

  function drawUsers(ctx, x, y, a, S, t, dark) {
    const c = T.users.c;
    for (let k = 0; k < 7; k++) {
      const ang = (k / 7) * Math.PI * 2 + t * 0.4;
      const r = 14 * S;
      const px = x + Math.cos(ang) * r, py = y + Math.sin(ang) * r * 0.8;
      ctx.fillStyle = rgba(c, a * (0.55 + 0.45 * Math.sin(t * 2 + k)));
      ctx.beginPath(); ctx.arc(px, py - 3 * S, 3.2 * S, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(px, py + 3 * S, 4.6 * S, 3 * S, 0, Math.PI, 0); ctx.fill();
    }
    ctx.fillStyle = rgba(dark ? '#ffffff' : '#1f1f2b', a * 0.75);
    ctx.font = `600 ${Math.round(10.5 * S + 2)}px Inter, sans-serif`; ctx.textAlign = 'center';
    ctx.fillText('', x, y);
  }
  function rr(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, w, h, r) : ctx.rect(x, y, w, h); }
  function drawBox(ctx, st, S, t, dark, id) {
    const ty = T[st.type];
    const pulse = pulses.get(id) || 0;
    const w = ty.w * S, h = ty.h * S;
    const x = st.x - w / 2, y = st.y - h / 2;
    const c = ty.c;
    ctx.save();
    ctx.globalAlpha = st.a;
    const sc = 0.6 + 0.4 * st.a + pulse * 0.08;
    ctx.translate(st.x, st.y); ctx.scale(sc, sc); ctx.translate(-st.x, -st.y);
    if (pulse > 0.02) { ctx.shadowColor = c; ctx.shadowBlur = 24 * pulse; }
    ctx.fillStyle = dark ? '#12121f' : '#ffffff';
    if (st.type === 'cell') {
      rr(ctx, x, y, w, h, 14 * S); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.setLineDash([5, 4]); ctx.strokeStyle = rgba(c, 0.8); ctx.lineWidth = 1.5; ctx.stroke(); ctx.setLineDash([]);
      // inner mini services
      for (let k = 0; k < 3; k++) {
        const bx = x + 12 * S + k * (w - 24 * S) / 3 + 2 * S, by = y + 30 * S, bw = (w - 24 * S) / 3 - 6 * S, bh = 18 * S;
        ctx.fillStyle = rgba('#22d3ee', 0.2 + 0.15 * Math.sin(t * 3 + k)); rr(ctx, bx, by, bw, bh, 4 * S); ctx.fill();
      }
      ctx.fillStyle = rgba('#10b981', 0.35); rr(ctx, x + 12 * S, y + 56 * S, w - 24 * S, 22 * S, 5 * S); ctx.fill();
      ctx.fillStyle = dark ? '#fff' : '#111';
      ctx.font = `700 ${Math.round(11 * S + 1)}px "JetBrains Mono", monospace`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
      ctx.fillText(st.label, x + 12 * S, y + 15 * S);
      ctx.fillStyle = rgba(c, 1); ctx.beginPath(); ctx.arc(x + w - 14 * S, y + 15 * S, 3.5 * S, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
      return;
    }
    if (ty.cyl) {
      const ry = 6 * S;
      ctx.beginPath();
      ctx.ellipse(st.x, y + ry, w / 2, ry, 0, Math.PI, 0);
      ctx.lineTo(x + w, y + h - ry);
      ctx.ellipse(st.x, y + h - ry, w / 2, ry, 0, 0, Math.PI);
      ctx.closePath(); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = c; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.beginPath(); ctx.ellipse(st.x, y + ry, w / 2, ry, 0, 0, Math.PI); ctx.stroke();
      ctx.fillStyle = rgba(c, 0.14); ctx.beginPath(); ctx.ellipse(st.x, y + ry, w / 2, ry, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      rr(ctx, x, y, w, h, 8 * S); ctx.fill();
      ctx.shadowBlur = 0;
      ctx.strokeStyle = c; ctx.lineWidth = 1.6; ctx.stroke();
      ctx.fillStyle = rgba(c, 0.13); rr(ctx, x, y, w, h, 8 * S); ctx.fill();
      // activity LEDs
      for (let k = 0; k < 3; k++) { ctx.fillStyle = rgba(c, 0.35 + 0.65 * Math.max(0, Math.sin(t * 6 + k * 1.7 + st.x))); ctx.beginPath(); ctx.arc(x + 7 * S + k * 5 * S, y + 6.5 * S, 1.4 * S, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.fillStyle = dark ? '#f1f1f7' : '#15151f';
    ctx.font = `600 ${Math.round((st.type === 'mono' ? 13 : 10.5) * S + 1.5)}px Inter, sans-serif`;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(st.label, st.x, st.y + (ty.cyl ? 3 * S : 1.5 * S));
    if (st.type === 'mono') {
      // CPU meter inside the single box
      const load = 0.35 + 0.25 * Math.sin(t * 1.3);
      ctx.fillStyle = rgba(c, 0.2); rr(ctx, x + 12 * S, y + h - 16 * S, w - 24 * S, 6 * S, 3 * S); ctx.fill();
      ctx.fillStyle = c; rr(ctx, x + 12 * S, y + h - 16 * S, (w - 24 * S) * load, 6 * S, 3 * S); ctx.fill();
    }
    ctx.restore();
  }
  function edgePath(ctx, a, b, arc) {
    ctx.beginPath(); ctx.moveTo(a.x, a.y);
    if (arc) { const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2; const off = rect.portrait ? 0 : 0; const k = 0.35; const dx = b.x - a.x, dy = b.y - a.y; ctx.quadraticCurveTo(mx - dy * k + off, my + dx * k, b.x, b.y); return; }
    if (rect.portrait) { const my = (a.y + b.y) / 2; ctx.bezierCurveTo(a.x, my, b.x, my, b.x, b.y); }
    else { const mx = (a.x + b.x) / 2; ctx.bezierCurveTo(mx, a.y, mx, b.y, b.x, b.y); }
  }
  function pointOn(a, b, t, arc) {
    if (arc) { const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2, k = 0.35, dx = b.x - a.x, dy = b.y - a.y; const cx = mx - dy * k, cy = my + dx * k; const u = 1 - t; return [u * u * a.x + 2 * u * t * cx + t * t * b.x, u * u * a.y + 2 * u * t * cy + t * t * b.y]; }
    const u = 1 - t;
    if (rect.portrait) { const my = (a.y + b.y) / 2; const p0 = [a.x, a.y], p1 = [a.x, my], p2 = [b.x, my], p3 = [b.x, b.y]; return [0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]); }
    const mx = (a.x + b.x) / 2; const p0 = [a.x, a.y], p1 = [mx, a.y], p2 = [mx, b.y], p3 = [b.x, b.y];
    return [0, 1].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]);
  }

  const loop = canvasLoop(canvas, (ctx, w, h, dt, time) => {
    const dark = isDark();
    const s = clamp(getStage(dt), 0, 3);
    const i = Math.floor(Math.min(s, 2.9999)), t = ease(s - i);
    ctx.clearRect(0, 0, w, h);
    // backdrop glow tinted by rung color
    const ci = STAGES[Math.round(s)].color;
    const g = ctx.createRadialGradient(rect.x + rect.w / 2, rect.y + rect.h / 2, 0, rect.x + rect.w / 2, rect.y + rect.h / 2, Math.max(rect.w, rect.h) * 0.8);
    g.addColorStop(0, rgba(ci, dark ? 0.13 : 0.08)); g.addColorStop(1, rgba(ci, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);

    const S = rect.S;
    const states = new Map();
    for (const id of ALL_IDS) { const st = nodeState(id, i + t); if (st && st.a > 0.01) states.set(id, st); }
    // edges (both stages, cross-faded)
    const drawEdges = (stage, alpha) => {
      if (alpha <= 0.01) return;
      for (const [a, b, kind] of stage.edges) {
        const A = states.get(a), B = states.get(b);
        if (!A || !B) continue;
        const al = alpha * Math.min(A.a, B.a);
        ctx.strokeStyle = dark ? `rgba(160,170,220,${0.28 * al})` : `rgba(60,60,110,${0.25 * al})`;
        ctx.lineWidth = kind === 'arc' ? 1.6 : 1.2;
        if (kind === 'arc') ctx.setLineDash([4, 5]);
        edgePath(ctx, A, B, kind === 'arc'); ctx.stroke();
        ctx.setLineDash([]);
      }
    };
    drawEdges(STAGES[i], 1 - t);
    drawEdges(STAGES[Math.min(3, i + 1)], t);

    // packets
    const cur = STAGES[Math.round(s)];
    acc += dt * cur.rate * (rect.portrait ? 0.8 : 1);
    while (acc > 1) {
      acc -= 1;
      if (packets.length > 90) break;
      const route = cur.routes[(Math.random() * cur.routes.length) | 0].map((id) => (cur.pick && cur.pick[id] ? cur.pick[id][(Math.random() * cur.pick[id].length) | 0] : id));
      const arcs = new Set(cur.edges.filter((e) => e[2] === 'arc').map((e) => e[0] + '>' + e[1]));
      packets.push({ route, seg: 0, t: 0, sp: 1.6 + Math.random() * 0.8, c: STAGES[Math.round(s)].color, arcs });
    }
    if (dark) ctx.globalCompositeOperation = 'lighter';
    for (let k = packets.length - 1; k >= 0; k--) {
      const p = packets[k];
      const a = states.get(p.route[p.seg]), b = states.get(p.route[p.seg + 1]);
      if (!a || !b) { packets.splice(k, 1); continue; }
      p.t += dt * p.sp;
      if (p.t >= 1) {
        pulses.set(p.route[p.seg + 1], 1);
        p.seg++; p.t = 0;
        if (p.seg >= p.route.length - 1) { packets.splice(k, 1); }
        continue;
      }
      const arc = p.arcs.has(p.route[p.seg] + '>' + p.route[p.seg + 1]) || p.arcs.has(p.route[p.seg + 1] + '>' + p.route[p.seg]);
      const reverse = arc && !p.arcs.has(p.route[p.seg] + '>' + p.route[p.seg + 1]);
      const [x, y] = reverse ? pointOn(b, a, 1 - p.t, true) : pointOn(a, b, p.t, arc);
      const [tx, ty] = reverse ? pointOn(b, a, Math.min(1, 1 - p.t + 0.12), true) : pointOn(a, b, Math.max(0, p.t - 0.12), arc);
      const al = Math.min(a.a, b.a);
      const grd = ctx.createLinearGradient(tx, ty, x, y);
      grd.addColorStop(0, rgba(p.c, 0)); grd.addColorStop(1, rgba(p.c, 0.95 * al));
      ctx.strokeStyle = grd; ctx.lineWidth = 2.6 * S;
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = dark ? rgba('#ffffff', al) : rgba(p.c, al);
      ctx.beginPath(); ctx.arc(x, y, 2.4 * S, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    // nodes
    for (const [id, st] of states) {
      if (st.type === 'users') { drawUsers(ctx, st.x, st.y, st.a, S, time, dark); continue; }
      drawBox(ctx, st, S, time, dark, id);
    }
    for (const [id, v] of pulses) { const nv = v - dt * 2.5; if (nv <= 0) pulses.delete(id); else pulses.set(id, nv); }
  }, { onResize: layout });
  return () => loop.stop();
}

// --------------------------------------------------------------------------
// Case-study card backgrounds — tiny themed animations
// --------------------------------------------------------------------------
const CASE_THEME = {
  reddit: { bg: ['#2a0d02', '#ff4500'], kind: 'votes' },
  'twitter-x': { bg: ['#020a12', '#1d9bf0'], kind: 'fanout' },
  instagram: { bg: ['#2b0a3d', '#dd2a7b'], kind: 'grid' },
  youtube: { bg: ['#1a0004', '#ff0033'], kind: 'video' },
};
function caseAnim(canvas, slug) {
  const th = CASE_THEME[slug] || CASE_THEME.reddit;
  const [b0, b1] = th.bg;
  let items = [];
  let acc = 0;
  const loop = canvasLoop(canvas, (ctx, w, h, dt, t) => {
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, b0); g.addColorStop(1, rgba(b1, 0.55));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    if (th.kind === 'votes') {
      acc += dt * 5;
      while (acc > 1) { acc--; items.push({ x: Math.random() * w, y: h + 10, v: 30 + Math.random() * 50, s: 6 + Math.random() * 10, up: Math.random() < 0.82 }); }
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]; it.y -= it.v * dt * (it.up ? 1 : -0.3) + (it.up ? 0 : it.v * dt);
        if (it.y < -20 || it.y > h + 20) { items.splice(i, 1); continue; }
        ctx.fillStyle = it.up ? 'rgba(255,140,80,0.75)' : 'rgba(120,140,255,0.6)';
        ctx.save(); ctx.translate(it.x, it.y); if (!it.up) ctx.rotate(Math.PI);
        ctx.beginPath(); ctx.moveTo(0, -it.s); ctx.lineTo(it.s, 0); ctx.lineTo(it.s * 0.4, 0); ctx.lineTo(it.s * 0.4, it.s); ctx.lineTo(-it.s * 0.4, it.s); ctx.lineTo(-it.s * 0.4, 0); ctx.lineTo(-it.s, 0); ctx.closePath(); ctx.fill(); ctx.restore();
      }
      // comment tree
      ctx.strokeStyle = 'rgba(255,255,255,0.18)'; ctx.lineWidth = 2;
      for (let k = 0; k < 6; k++) { const d = [0, 1, 2, 2, 1, 0][k]; const y = 30 + k * 22; ctx.beginPath(); ctx.moveTo(w - 150 + d * 18, y); ctx.lineTo(w - 40 - (k % 3) * 14, y); ctx.stroke(); }
    } else if (th.kind === 'fanout') {
      const cx = w * 0.72, cy = h * 0.32;
      acc += dt;
      if (acc > 1.8 || !items.length) { acc = 0; items = Array.from({ length: 46 }, (_, k) => ({ a: (k / 46) * Math.PI * 2 + Math.random() * 0.1, r: 0, d: 50 + Math.random() * Math.max(w, h) * 0.6 })); }
      for (const it of items) {
        it.r = Math.min(it.d, it.r + dt * 160);
        const x = cx + Math.cos(it.a) * it.r, y = cy + Math.sin(it.a) * it.r;
        ctx.strokeStyle = `rgba(29,155,240,${0.35 * (1 - it.r / it.d) + 0.08})`; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
        ctx.fillStyle = it.r >= it.d ? 'rgba(255,255,255,0.7)' : 'rgba(29,155,240,0.9)';
        ctx.beginPath(); ctx.arc(x, y, it.r >= it.d ? 2.5 : 1.8, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#fff'; ctx.shadowColor = '#1d9bf0'; ctx.shadowBlur = 20;
      ctx.beginPath(); ctx.arc(cx, cy, 7 + Math.sin(t * 4) * 1.5, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
    } else if (th.kind === 'grid') {
      const cols = 7, size = w / cols, rows = Math.ceil(h / size);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
        const ph = Math.sin(t * 1.6 - (c + r) * 0.45);
        const hue = (300 + c * 12 + r * 8 + t * 20) % 360;
        ctx.fillStyle = `hsla(${hue}, 80%, ${50 + ph * 12}%, ${0.18 + 0.22 * Math.max(0, ph)})`;
        const pad = 3 + (1 - Math.max(0, ph)) * 4;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(c * size + pad, r * size + pad, size - pad * 2, size - pad * 2, 6) : ctx.rect(c * size + pad, r * size + pad, size - pad * 2, size - pad * 2); ctx.fill();
      }
    } else if (th.kind === 'video') {
      acc += dt * 4;
      while (acc > 1) { acc--; items.push({ x: -30, lane: (Math.random() * 4) | 0, v: 60 + Math.random() * 30 }); }
      const lanes = [0.2, 0.34, 0.48, 0.62].map((f) => f * h);
      const split = w * 0.42;
      for (let i = items.length - 1; i >= 0; i--) {
        const it = items[i]; it.x += it.v * dt;
        if (it.x > w + 30) { items.splice(i, 1); continue; }
        const y = it.x < split ? h * 0.41 : lanes[it.lane];
        const yy = it.x < split ? y : lerp(h * 0.41, y, clamp((it.x - split) / 60, 0, 1));
        const bw = it.x < split ? 22 : 22 - it.lane * 4;
        ctx.fillStyle = it.x < split ? 'rgba(255,255,255,0.55)' : ['rgba(255,60,90,0.9)', 'rgba(255,120,120,0.8)', 'rgba(255,170,160,0.7)', 'rgba(255,210,200,0.6)'][it.lane];
        ctx.fillRect(it.x - bw / 2, yy - 5, bw, 10);
      }
      ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.setLineDash([3, 4]);
      ctx.beginPath(); ctx.moveTo(split, h * 0.1); ctx.lineTo(split, h * 0.72); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(255,255,255,0.5)'; ctx.font = '600 10px "JetBrains Mono", monospace';
      ['1080p', '720p', '480p', '240p'].forEach((l, k) => ctx.fillText(l, w - 44, lanes[k] + 4));
    }
  }, { maxDpr: 1.5 });
  return () => loop.stop();
}

// --------------------------------------------------------------------------
// Render
// --------------------------------------------------------------------------
const STORY = [
  { name: 'Hobby', color: '#22c55e', title: 'One box. Ship it.', traffic: '< 100 req/s · one server', text: 'One server running your app and its database is the right answer for far longer than you’d think. Don’t over-engineer. Learn where a single box actually starts to hurt.', ch: [6, 3, 15, 5] },
  { name: 'Growth', color: '#eab308', title: 'The first cracks', traffic: '100s – 1,000s req/s', text: 'Make the app stateless and put a load balancer in front. Add a cache for hot reads, a replica for read scaling and failover, and a queue so slow work stops blocking requests.', ch: [7, 8, 23, 26, 37] },
  { name: 'Scale', color: '#f97316', title: 'Shard, partition, decouple', traffic: '10k+ req/s · multi-AZ', text: 'Push static traffic to the CDN edge. Shard the database by key, run Redis as a cluster, and turn the queue into a durable log that feeds stream processors. Now observability is not optional.', ch: [12, 27, 25, 38, 48] },
  { name: 'Hyperscale', color: '#ef4444', title: 'Cells, regions, ruthless trade-offs', traffic: 'global · millions of QPS', text: 'Anycast routes every user to the nearest region. Each region is an isolated cell. A global, consensus-backed data layer pays for consistency in latency. Failure is constant, so it has to be designed in.', ch: [11, 32, 33, 44, 49] },
];
const PATHS = [
  { id: 'all', label: 'Everything', parts: null, note: '' },
  { id: 'new', label: '🌱 Newcomer', parts: [1, 2, 3, 4, 5], note: 'Parts I → V in order: the 80/20 of everyday backend work.' },
  { id: 'interview', label: '🎯 Interview prep', parts: [1, 2, 4, 6], extra: ['a-numbers-to-know', 'b-interview-playbook', 'cases'], note: 'Parts I, II, IV and VI, plus Appendix A and B, then the four deep dives.' },
  { id: 'dist', label: '🧠 Distributed depth', parts: [6, 7, 8], note: 'Parts VI → VIII: replication, sharding, consensus, clocks and the log.' },
  { id: 'sre', label: '🚨 On-call / SRE', parts: [9, 11], note: 'Parts IX and XI: resilience, observability, reliability and security.' },
];

export function renderHome(view, { M, docMap, store, docColors, partOf, openSearch }) {
  const offs = [];
  const chapters = M.docs.filter((d) => d.type === 'chapter');
  const cases = M.docs.filter((d) => d.type === 'case-study');
  const apx = M.docs.filter((d) => d.type === 'appendix');
  const ch = (n) => chapters.find((d) => d.num === n);
  const last = store.data.last && docMap.get(store.data.last);
  const lastR = last ? store.get(last.slug) : null;
  const firstUnread = M.order.map((s) => docMap.get(s)).find((d) => !store.get(d.slug).done) || chapters[0];
  const startDoc = last && !lastR.done ? last : firstUnread;
  const started = Object.keys(store.data.read).length > 0;

  const titleWords = (txt, base) => txt.split(' ').map((w, i) => `<span class="word" style="animation-delay:${base + i * 0.09}s">${w}</span>`).join(' ');

  const partCard = (p) => {
    const ds = p.docs.map((s) => docMap.get(s));
    const done = ds.filter((d) => store.get(d.slug).done).length;
    return `<article class="part-card" id="part-${p.id}" data-part="${p.id}" style="--c:${p.color}" data-reveal>
      <div class="pc-top">
        <div class="pc-ico"><svg><use href="#p-${p.icon}"/></svg></div>
        <div style="flex:1;min-width:0"><div class="pc-roman">Part ${p.roman}</div><h3 class="pc-name">${esc(p.name)}</h3></div>
        <span class="pc-prog">${done}/${ds.length}</span>
      </div>
      <p class="pc-tag">${esc(p.tagline)}</p>
      <ul class="pc-list">${ds.map((d) => {
        const r = store.get(d.slug);
        return `<li data-slug="${d.slug}"><a href="#/read/${d.slug}" title="${esc(d.blurb)}"><span class="n">${String(d.num).padStart(2, '0')}</span><span class="t">${esc(d.short)}</span>${r.done ? '<svg class="ok"><use href="#i-check"/></svg>' : `<span class="dots" title="Difficulty ${d.difficulty}/5">${[1, 2, 3, 4, 5].map((k) => `<i class="${k <= d.difficulty ? 'on' : ''}"></i>`).join('')}</span>`}</a></li>`;
      }).join('')}</ul>
    </article>`;
  };

  view.innerHTML = `
  <div class="home">
    <section class="hero">
      <canvas id="hero-canvas" aria-hidden="true"></canvas>
      <div class="hero-inner">
        <div class="hero-eyebrow"><span class="pill">FIELD GUIDE</span>From one server to hyperscale</div>
        <h1><span class="l1">${titleWords('Fifty', 0.15)} <span class="word shades" style="animation-delay:.24s">Shades</span></span><span class="l2">${titleWords('of System Design', 0.33)}</span></h1>
        <p class="hero-sub">${esc(M.book.subtitle)}. Every chapter shows <b>when</b> a technique starts to matter, <b>what breaks</b> if you skip it, and <b>what it costs</b>.</p>
        <div class="hero-cta">
          <a class="btn btn-primary" href="#/read/${startDoc.slug}">${started ? 'Continue reading' : 'Start reading'}<svg><use href="#i-arrow-r"/></svg></a>
          <button class="btn" type="button" id="hero-search"><svg style="transform:none"><use href="#i-search"/></svg>Search the book</button>
        </div>
        <div class="hero-stats">
          <div class="hero-stat"><b data-count="${M.book.chapters}">0</b><span>Chapters</span></div>
          <div class="hero-stat"><b data-count="${M.book.cases}">0</b><span>Deep dives</span></div>
          <div class="hero-stat"><b data-count="${M.book.diagrams}">0</b><span>Diagrams</span></div>
          <div class="hero-stat"><b data-count="${Math.round(M.book.words / 1000)}" data-suffix="k">0</b><span>Words</span></div>
          <div class="hero-stat"><b data-count="${M.book.chapters + M.book.cases + M.book.appendices}">0</b><span>Animations</span></div>
        </div>
      </div>
      <div class="scroll-cue"><i></i>Scroll</div>
    </section>

    ${last && lastR && !lastR.done && lastR.p > 0.02 ? `<div class="continue"><a class="continue-card" href="#/read/${last.slug}" style="--c:${docColors(last)[0]}">
      <svg viewBox="0 0 44 44" class="ring"><circle class="ring-bg" cx="22" cy="22" r="18"/><circle class="ring-fg" cx="22" cy="22" r="18" style="stroke-dashoffset:${113.1 * (1 - lastR.p)}"/></svg>
      <div class="cc-txt"><small>Pick up where you left off · ${Math.round(lastR.p * 100)}%</small><b>${esc(last.type === 'chapter' ? `${last.num}. ` : '')}${esc(last.short || last.title)}</b><span>${last.minutes} min read</span></div>
      <svg><use href="#i-arrow-r"/></svg></a></div>` : ''}

    <section class="story" id="story" style="--pc:#22c55e">
      <div class="story-sticky">
        <canvas id="story-canvas" aria-hidden="true"></canvas>
        <div class="story-hud">${STORY.map((s, i) => `<span data-i="${i}" style="--c:${s.color}">${s.name}</span>`).join('')}</div>
        <div class="story-meter"><b id="story-qps">50</b>requests / second</div>
      </div>
      <div class="story-steps">
        ${STORY.map((s, i) => `<div class="story-step" data-i="${i}"><div class="story-card" style="--c:${s.color}">
          <span class="rung"><i></i>Rung ${i + 1} · ${s.name}</span>
          <h3>${esc(s.title)}</h3><div class="traffic">${esc(s.traffic)}</div>
          <p>${esc(s.text)}</p>
          <div class="chips">${s.ch.map((n) => { const d = ch(n); return d ? `<a class="chip" style="--c:${s.color}" href="#/read/${d.slug}">Ch ${n} · ${esc(d.short)}</a>` : ''; }).join('')}</div>
        </div></div>`).join('')}
      </div>
    </section>

    <section class="section" id="book">
      <div class="section-head" data-reveal>
        <span class="kicker" style="--pc:#a78bfa">The book</span>
        <h2>Eleven parts. <span class="grad-text" style="--pc:#a78bfa;--pc-2:#22d3ee">Fifty chapters.</span></h2>
        <p>Each chapter climbs the same four-rung Scale Ladder and opens with a live, interactive animation of its core idea.</p>
      </div>
      <div class="paths" data-reveal>${PATHS.map((p, i) => `<button type="button" class="path-btn${i === 0 ? ' on' : ''}" data-path="${p.id}">${p.label}</button>`).join('')}</div>
      <p class="path-note" id="path-note"></p>
      <div class="parts-grid">${M.parts.map(partCard).join('')}</div>
    </section>

    <section class="section" id="cases">
      <div class="section-head" data-reveal>
        <span class="kicker" style="--pc:#fb7185">Part XII</span>
        <h2>Architecture <span class="grad-text" style="--pc:#f43f5e;--pc-2:#f59e0b">deep dives</span></h2>
        <p>The whole book applied to four systems you use every day, each built around its signature challenge.</p>
      </div>
      <div class="cases-grid">${cases.map((d, i) => `<a class="case-card" data-case="${d.slug}" href="#/read/${d.slug}" style="--c:${CASE_THEME[d.slug]?.bg[1] || '#f43f5e'};--d:${i * 0.08}s" data-reveal>
        <canvas aria-hidden="true"></canvas>
        <span class="cs-emoji">${d.emoji}</span>
        <h3>${esc(d.short)}</h3>
        <p>${esc(d.blurb)}</p>
        <span class="go">Read the deep dive<svg><use href="#i-arrow-r"/></svg></span>
      </a>`).join('')}</div>
    </section>

    <section class="section" id="appendices">
      <div class="section-head" data-reveal>
        <span class="kicker" style="--pc:#38bdf8">Reference</span>
        <h2>Appendices</h2>
        <p>Look things up: latency numbers, the interview script, cost engineering, a glossary of ${'every'} term and the canon of papers.</p>
      </div>
      <div class="apx-grid">${apx.map((d, i) => `<a class="apx-card" href="#/read/${d.slug}" style="--d:${i * 0.06}s" data-reveal><span class="letter">${d.num}</span><b>${esc(d.short)}</b><span>${esc(d.blurb)}</span></a>`).join('')}</div>
    </section>

    <footer class="home-foot">
      <blockquote>“Make it work, make it right, make it fast — in that order, and only climb the ladder when the pain is real.”</blockquote>
      <small>${M.book.words.toLocaleString()} words · ${M.book.mermaid} rendered diagrams · served from your own machine</small>
    </footer>
  </div>`;

  // Hero
  offs.push(heroNetwork($('#hero-canvas')));
  $('#hero-search').addEventListener('click', () => openSearch());

  // Count-up stats
  const counters = $$('[data-count]', view);
  const countUp = (el) => {
    const target = +el.dataset.count, suf = el.dataset.suffix || '';
    if (prefersReduced()) { el.textContent = target + suf; return; }
    const t0 = performance.now(), dur = 1600;
    const tick = (t) => { const k = clamp((t - t0) / dur, 0, 1); const e = 1 - Math.pow(2, -10 * k); el.textContent = Math.round(target * e).toLocaleString() + suf; if (k < 1) requestAnimationFrame(tick); };
    setTimeout(() => requestAnimationFrame(tick), 900);
  };
  counters.forEach(countUp);

  // Story
  const story = $('#story');
  const steps = $$('.story-step', story);
  const hud = $$('.story-hud span', story);
  const qpsEl = $('#story-qps');
  let stage = 0;
  const computeStage = () => {
    const mid = (document.documentElement.clientHeight || innerHeight) * 0.55;
    const centers = steps.map((s) => { const r = s.getBoundingClientRect(); return r.top + r.height / 2; });
    if (mid <= centers[0]) return 0;
    for (let k = 0; k < centers.length - 1; k++) if (mid < centers[k + 1]) return k + (mid - centers[k]) / (centers[k + 1] - centers[k]);
    return centers.length - 1;
  };
  let activeStep = -1;
  const onScroll = rafThrottle(() => {
    stage = clamp(computeStage(), 0, 3);
    const idx = Math.round(stage);
    if (idx !== activeStep) {
      activeStep = idx;
      steps.forEach((s, k) => s.classList.toggle('active', k === idx));
      hud.forEach((s, k) => s.classList.toggle('on', k === idx));
      story.style.setProperty('--pc', STORY[idx].color);
    }
    const lo = Math.floor(stage), hi = Math.min(3, lo + 1), f = stage - lo;
    const q = Math.exp(lerp(Math.log(STAGES[lo].qps), Math.log(STAGES[hi].qps), f));
    qpsEl.textContent = q >= 1e6 ? (q / 1e6).toFixed(1) + 'M' : q >= 1e3 ? Math.round(q / 1e3).toLocaleString() + 'k' : Math.round(q).toString();
  });
  addEventListener('scroll', onScroll, { passive: true });
  offs.push(() => removeEventListener('scroll', onScroll));
  onScroll();
  let smooth = stage;
  offs.push(storyScene($('#story-canvas'), (dt) => { smooth += (stage - smooth) * (1 - Math.exp(-dt * 7)); if (Math.abs(stage - smooth) < 0.001) smooth = stage; return smooth; }));

  // Reveal
  offs.push(reveal($$('[data-reveal]', view)));

  // Part cards: pointer glow + gentle tilt (desktop)
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  $$('.part-card', view).forEach((card) => {
    const mv = (e) => {
      const r = card.getBoundingClientRect();
      const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
      card.style.setProperty('--mx', x * 100 + '%'); card.style.setProperty('--my', y * 100 + '%');
      if (fine && !prefersReduced()) card.style.transform = `perspective(900px) rotateX(${(0.5 - y) * 4}deg) rotateY(${(x - 0.5) * 5}deg) translateY(-3px)`;
    };
    const lv = () => { card.style.transform = ''; };
    card.addEventListener('pointermove', mv); card.addEventListener('pointerleave', lv);
  });

  // Reading paths
  const note = $('#path-note');
  $('.paths', view).addEventListener('click', (e) => {
    const b = e.target.closest('.path-btn'); if (!b) return;
    $$('.path-btn', view).forEach((x) => x.classList.toggle('on', x === b));
    const p = PATHS.find((x) => x.id === b.dataset.path);
    note.textContent = p.note;
    $$('.part-card', view).forEach((c) => {
      const inPath = !p.parts || p.parts.includes(+c.dataset.part);
      c.classList.toggle('dim', !inPath);
      c.classList.toggle('hl', !!p.parts && inPath);
    });
    $$('.case-card', view).forEach((c) => c.classList.toggle('dim', !!p.parts && !(p.extra || []).includes('cases')));
    $$('.apx-card', view).forEach((c) => { const slug = c.getAttribute('href').split('/').pop(); c.style.opacity = p.parts && !(p.extra || []).includes(slug) ? 0.3 : ''; });
    haptic(8);
  });

  // Case-study canvases
  $$('.case-card', view).forEach((c) => offs.push(caseAnim($('canvas', c), c.dataset.case)));

  return () => offs.forEach((f) => f());
}
