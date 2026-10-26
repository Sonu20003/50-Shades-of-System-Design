// Part I — Foundations & Mental Models
const TAU = Math.PI * 2;

export default {
  // ------------------------------------------------------------------------
  'ch01-discipline-of-system-design': {
    title: 'No free lunch — every architecture is a different shape',
    aspect: [0.56, 1.12],
    setup(s) {
      const AX = ['Latency', 'Consistency', 'Availability', 'Low cost', 'Simplicity', 'Scalability'];
      const P = {
        box: { name: 'Single box', c: '#22c55e', v: [0.8, 1, 0.3, 0.95, 1, 0.15], cap: '<b>One box</b> is simple, cheap and perfectly consistent. It is also one failure away from a total outage and one traffic spike away from melting.' },
        rep: { name: 'Cache + replicas', c: '#eab308', v: [0.92, 0.6, 0.62, 0.7, 0.6, 0.5], cap: '<b>Caches and read replicas</b> make reads fast and survive a node loss. The bill: stale reads, replica lag and invalidation bugs.' },
        geo: { name: 'Multi-region', c: '#ef4444', v: [0.88, 0.38, 0.97, 0.28, 0.22, 0.85], cap: '<b>Multi-region</b> survives a whole region going dark and serves users locally. You pay in consistency, money and operational complexity.' },
        ms: { name: 'Microservices', c: '#3b82f6', v: [0.55, 0.45, 0.72, 0.45, 0.18, 0.95], cap: '<b>Microservices</b> let teams and components scale independently. Every network hop adds latency, a failure mode and something to monitor.' },
      };
      const keys = Object.keys(P);
      if (s.state.auto === undefined) s.state.auto = true;
      let cur = s.state.preset || 'box';
      const vals = P[cur].v.slice();
      let col = P[cur].c;
      const seg = s.seg('preset', keys.map((k) => [k, P[k].name]), (k) => { s.state.auto = false; autoBtn.textContent = '▶ Auto tour'; go(k); });
      const autoBtn = s.button(s.state.auto ? '⏸ Auto tour' : '▶ Auto tour', (b) => { s.state.auto = !s.state.auto; b.textContent = s.state.auto ? '⏸ Auto tour' : '▶ Auto tour'; });
      function go(k) { cur = k; s.state.preset = k; seg.set(k); s.caption(P[k].cap + ' <span class="k">Trade-offs are the job.</span>'); }
      go(cur);
      s.every(4.2, () => { if (s.state.auto) go(keys[(keys.indexOf(cur) + 1) % keys.length]); });
      let cx, cy, R, barsX;
      return {
        layout() {
          if (s.portrait) { cx = s.W / 2; cy = s.H * 0.5; R = Math.min(s.W * 0.33, s.H * 0.34); barsX = null; }
          else { cx = s.W * 0.33; cy = s.H * 0.52; R = Math.min(s.W * 0.2, s.H * 0.35); barsX = s.W * 0.67; }
        },
        update(dt) {
          const k = 1 - Math.exp(-dt * 4.5);
          P[cur].v.forEach((v, i) => { vals[i] += (v - vals[i]) * k; });
          col = P[cur].c;
        },
        draw(c, t) {
          const n = AX.length;
          const ang = (i) => -Math.PI / 2 + (i / n) * TAU;
          // radar sweep
          if (c.createConicGradient) {
            const g = c.createConicGradient(t * 0.9, cx, cy);
            g.addColorStop(0, s.rgba(col, 0.22)); g.addColorStop(0.08, s.rgba(col, 0)); g.addColorStop(1, s.rgba(col, 0));
            c.fillStyle = g; c.beginPath(); c.arc(cx, cy, R * 1.05, 0, TAU); c.fill();
          }
          // rings
          for (let r = 1; r <= 4; r++) {
            c.beginPath();
            for (let i = 0; i <= n; i++) { const a = ang(i % n), rr = (R * r) / 4; const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr; i ? c.lineTo(x, y) : c.moveTo(x, y); }
            c.strokeStyle = s.C.faint; c.lineWidth = r === 4 ? 1.5 : 1; c.stroke();
          }
          for (let i = 0; i < n; i++) s.line(cx, cy, cx + Math.cos(ang(i)) * R, cy + Math.sin(ang(i)) * R, { color: s.C.faint });
          // polygon
          const pts = vals.map((v, i) => [cx + Math.cos(ang(i)) * R * v, cy + Math.sin(ang(i)) * R * v]);
          c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath();
          const gr = c.createRadialGradient(cx, cy, 0, cx, cy, R);
          gr.addColorStop(0, s.rgba(col, 0.08)); gr.addColorStop(1, s.rgba(col, 0.42));
          c.fillStyle = gr; c.fill();
          c.shadowColor = col; c.shadowBlur = 16; c.strokeStyle = col; c.lineWidth = 2.5; c.stroke(); c.shadowBlur = 0;
          // a request "tracing" the shape
          const per = (t * 0.25) % 1, seg = Math.floor(per * n), f = per * n - seg;
          const [ax, ay] = pts[seg], [bx, by] = pts[(seg + 1) % n];
          s.circle(ax + (bx - ax) * f, ay + (by - ay) * f, 3.5 * s.u, { color: '#fff', fill: '#fff', glow: 14 });
          pts.forEach(([x, y], i) => s.circle(x, y, 4.5 * s.u, { color: col, fill: col, glow: 10 }));
          // labels
          AX.forEach((name, i) => {
            const a = ang(i), lx = cx + Math.cos(a) * (R + 22 * s.u), ly = cy + Math.sin(a) * (R + 16 * s.u);
            const al = Math.abs(Math.cos(a)) < 0.2 ? 'center' : Math.cos(a) > 0 ? 'left' : 'right';
            s.text(name, lx, ly - 6, { size: 11.5, weight: 650, align: al });
            s.text(Math.round(vals[i] * 100) + '%', lx, ly + 9, { size: 10, mono: true, color: col, align: al, weight: 700 });
          });
          if (barsX) {
            const y0 = s.H * 0.2, gap = (s.H * 0.62) / n, bw = s.W * 0.28;
            s.text(P[cur].name, barsX, y0 - 30, { size: 17, weight: 700, align: 'left', display: true, color: col });
            AX.forEach((name, i) => {
              const y = y0 + i * gap;
              s.text(name, barsX, y, { size: 11, align: 'left', color: s.C.text2 });
              s.bar(barsX, y + 9, bw, 7 * s.u, vals[i], { color: col });
            });
          }
        },
      };
    },
  },

  // ------------------------------------------------------------------------
  'ch02-requirements-and-slos': {
    title: 'Error budgets: reliability as a currency you spend',
    aspect: [0.56, 1.12],
    setup(s) {
      if (s.state.slo === undefined) s.state.slo = 0.999;
      s.seg('slo', [[0.99, 'SLO 99%'], [0.999, '99.9%'], [0.9999, '99.99%']], () => { budget = 1; });
      let incident = 0;
      s.button('💥 Inject incident', () => { incident = 4; }, { cls: 'danger' });
      s.button('↺ New 30-day window', () => { budget = 1; });
      s.legend([['#22c55e', 'healthy batch (100 requests)'], ['#ef4444', 'batch with errors'], ['#f59e0b', 'SLO line']]);
      const WINDOW = 90; // seconds of animation = 30 days
      let budget = 1, ema = 0.0005, frozen = false;
      const hist = [];
      let users, svc, out;
      const L = { burn: 0 };
      s.every(1 / 16, () => {
        const errP = incident > 0 ? 0.01 : 0.0005;
        const bad = Math.random() < 1 - Math.pow(1 - errP, 100);
        s.spawn({ from: users, to: svc, dur: 0.55, r: 3.4 * s.u, color: '#a78bfa', trail: 0.25, onDone: () => {
          s.spawn({ from: svc, to: bad ? () => [out.x, out.y + 40 * s.u] : out, dur: 0.6, r: 3.4 * s.u, color: bad ? '#ef4444' : '#22c55e', trail: 0.3, arc: bad ? 0.25 : 0 });
          if (bad) svc.flash = 1;
        } });
      });
      const fmtDown = (slo) => { const m = (1 - slo) * 30 * 24 * 60; return m >= 60 ? `${Math.floor(m / 60)}h ${Math.round(m % 60)}m` : `${m.toFixed(m < 10 ? 1 : 0)}m`; };
      return {
        layout() {
          if (s.portrait) {
            users = { x: s.W * 0.12, y: s.H * 0.17 }; svc = { x: s.W * 0.5, y: s.H * 0.17, w: 92 * s.u, h: 48 * s.u, flash: 0 }; out = { x: s.W * 0.88, y: s.H * 0.17 };
            Object.assign(L, { gx: s.W * 0.06, gy: s.H * 0.33, gw: s.W * 0.88, gh: s.H * 0.5 });
          } else {
            users = { x: s.W * 0.06, y: s.H * 0.45 }; svc = { x: s.W * 0.27, y: s.H * 0.45, w: 96 * s.u, h: 52 * s.u, flash: 0 }; out = { x: s.W * 0.48, y: s.H * 0.45 };
            Object.assign(L, { gx: s.W * 0.55, gy: s.H * 0.1, gw: s.W * 0.42, gh: s.H * 0.82 });
          }
        },
        update(dt) {
          incident = Math.max(0, incident - dt);
          const errP = incident > 0 ? 0.01 : 0.0005;
          ema += (errP - ema) * (1 - Math.exp(-dt / 2.5));
          const burn = errP / (1 - s.state.slo);
          budget -= (burn * dt) / WINDOW;
          budget = Math.max(-0.2, budget);
          frozen = budget <= 0;
          hist.push(1 - ema); if (hist.length > 240) hist.shift();
          svc.flash = Math.max(0, svc.flash - dt * 3);
          L.burn = burn;
        },
        draw(c) {
          const C = s.C;
          for (let i = 0; i < 5; i++) s.user(users.x + (i % 2 ? 9 : -9) * s.u, users.y - 20 * s.u + i * 10 * s.u, { color: '#a78bfa', size: 0.75 });
          s.line(users.x + 18 * s.u, users.y, svc.x - svc.w / 2, svc.y, { dash: [3, 5], flow: 30 });
          s.line(svc.x + svc.w / 2, svc.y, out.x, out.y, { dash: [3, 5], flow: 30 });
          s.box(svc.x, svc.y, svc.w, svc.h, { label: 'Service', sub: incident > 0 ? 'INCIDENT' : 'serving', color: incident > 0 ? C.bad : C.pc, glow: incident > 0 ? 20 : svc.flash * 18 });
          s.drawMovers();
          // gauges
          const { gx, gy, gw, gh } = L;
          const sli = 1 - ema;
          const okColor = budget > 0.5 ? C.ok : budget > 0.2 ? C.warn : C.bad;
          const rowH = gh / 4.4;
          s.text('SLI · rolling availability', gx, gy + 6, { size: 10.5, align: 'left', color: C.text2, mono: true });
          s.text((sli * 100).toFixed(sli > 0.9999 ? 3 : 2) + '%', gx, gy + rowH * 0.62, { size: 28, align: 'left', weight: 700, display: true, color: sli >= s.state.slo ? C.ok : C.bad });
          s.text('Burn rate ' + L.burn.toFixed(1) + '×', gx + gw, gy + 6, { size: 10.5, align: 'right', color: L.burn > 1 ? C.bad : C.text2, mono: true, weight: 700 });
          // sparkline with SLO line
          const sx = gx, sy = gy + rowH * 1.05, sw = gw, sh = rowH * 1.25;
          const lo = Math.min(s.state.slo - (1 - s.state.slo) * 3, 0.985), hi = 1;
          const Y = (v) => sy + sh - ((Math.max(lo, v) - lo) / (hi - lo)) * sh;
          s.rr(sx, sy, sw, sh, 8); c.fillStyle = C.faint; c.fill();
          s.line(sx, Y(s.state.slo), sx + sw, Y(s.state.slo), { color: C.warn, dash: [5, 4], width: 1.5 });
          s.text('SLO ' + (s.state.slo * 100).toFixed(2).replace(/\.?0+$/, '') + '%', sx + sw - 4, Y(s.state.slo) - 8, { size: 9.5, align: 'right', color: C.warn, mono: true, weight: 700 });
          c.beginPath();
          hist.forEach((v, i) => { const x = sx + (i / 239) * sw, y = Y(v); i ? c.lineTo(x, y) : c.moveTo(x, y); });
          c.strokeStyle = sli >= s.state.slo ? C.ok : C.bad; c.lineWidth = 2; c.stroke();
          // budget
          const by = sy + sh + s.fs(26);
          s.text('Error budget left (30-day window)', gx, by, { size: 10.5, align: 'left', color: C.text2, mono: true });
          s.text(Math.max(0, Math.round(budget * 100)) + '%', gx + gw, by, { size: 13, align: 'right', weight: 800, color: okColor, mono: true });
          s.bar(gx, by + s.fs(11), gw, s.fs(12), Math.max(0, budget), { color: okColor });
          s.text(`Allowed downtime per 30 days at this SLO: ${fmtDown(s.state.slo)}`, gx, by + s.fs(40), { size: 10.5, align: 'left', color: C.text3, maxW: gw });
          if (frozen) s.pill('BUDGET EXHAUSTED → FREEZE RISKY DEPLOYS', gx + gw / 2, by + s.fs(66), { color: C.bad, solid: true, size: 9.5 });
          else if (incident > 0) s.pill('INCIDENT: 1% OF REQUESTS FAILING', gx + gw / 2, by + s.fs(66), { color: C.bad, size: 9.5 });
        },
      };
    },
    caption: 'Each dot is a batch of 100 requests. The <b>error budget</b> is the 0.1% you are <i>allowed</i> to fail at 99.9%. Burn it slowly and you can ship fast; burn it in an incident and the policy says stop and fix reliability. Try <b>99.99%</b>: even the healthy baseline burns it.',
  },

  // ------------------------------------------------------------------------
  'ch03-estimation-and-capacity': {
    title: 'Back-of-the-envelope: from users to servers and disks',
    aspect: [0.6, 1.2],
    setup(s) {
      const fmtN = (n) => (n >= 1e9 ? (n / 1e9).toFixed(1) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'k' : n.toFixed(n < 10 ? 1 : 0));
      const fmtB = (b) => { const u = ['B', 'KB', 'MB', 'GB', 'TB', 'PB', 'EB']; let i = 0; while (b >= 1000 && i < u.length - 1) { b /= 1000; i++; } return (b >= 100 ? b.toFixed(0) : b.toFixed(1)) + ' ' + u[i]; };
      const dauOf = (v) => Math.pow(10, 3 + (v / 100) * 6);
      const kbOf = (v) => Math.pow(10, -1 + (v / 100) * 4);
      s.slider('dau', { label: 'Daily users', min: 0, max: 100, value: 70, fmt: (v) => fmtN(dauOf(v)) });
      s.slider('req', { label: 'Requests / user / day', min: 1, max: 200, value: 20 });
      s.slider('kb', { label: 'Avg object', min: 0, max: 100, value: 45, fmt: (v) => fmtB(kbOf(v) * 1000) });
      s.slider('peak', { label: 'Peak ÷ avg', min: 1, max: 10, step: 0.5, value: 3, fmt: (v) => v + '×' });
      const disp = { qps: 0, peak: 0, store: 0, bw: 0, servers: 0 };
      let target = {};
      const pops = [];
      const calc = () => {
        const dau = dauOf(s.state.dau), req = s.state.req, kb = kbOf(s.state.kb), pk = s.state.peak;
        const qps = (dau * req) / 86400, peak = qps * pk;
        const writesDay = dau * req * 0.1;
        target = { qps, peak, store: writesDay * kb * 1000 * 365 * 3, bw: peak * kb * 1000 * 8, servers: Math.max(1, Math.ceil(peak / 2000)) };
      };
      calc();
      Object.assign(disp, target);
      let last = disp.servers;
      return {
        update(dt) {
          calc();
          const k = 1 - Math.exp(-dt * 6);
          for (const key in target) disp[key] = Math.exp(Math.log(Math.max(1e-9, disp[key])) + (Math.log(Math.max(1e-9, target[key])) - Math.log(Math.max(1e-9, disp[key]))) * k);
          const sv = Math.round(disp.servers);
          if (sv !== last) { pops.push({ t: 0 }); last = sv; }
          pops.forEach((p) => (p.t += dt)); while (pops.length && pops[0].t > 0.6) pops.shift();
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const cards = [
            ['Average load', fmtN(disp.qps) + ' req/s', C.cyan, 'DAU × req ÷ 86,400'],
            ['Peak load', fmtN(disp.peak) + ' req/s', C.violet, 'avg × peak factor'],
            ['Storage / year', fmtB(disp.store), C.green, '10% writes × size × 365 × 3 copies'],
            ['Peak egress', fmtB(disp.bw / 8) + '/s', C.amber, 'peak × object size'],
          ];
          const cw = P ? (s.W - 36) / 2 : s.W * 0.22, ch = s.fs(P ? 70 : 72);
          cards.forEach(([label, val, col, f], i) => {
            const x = P ? 12 + (i % 2) * (cw + 12) : 16, y = P ? 12 + Math.floor(i / 2) * (ch + 10) : 14 + i * (ch + 8);
            s.rr(x, y, cw, ch, 12); c.fillStyle = C.panel; c.fill(); c.strokeStyle = s.rgba(col, 0.45); c.lineWidth = 1.2; c.stroke();
            s.text(label, x + 12, y + s.fs(15), { size: 10, align: 'left', color: C.text2, mono: true });
            s.text(val, x + 12, y + s.fs(37), { size: P ? 17 : 19, align: 'left', weight: 700, display: true, color: col, maxW: cw - 20 });
            s.text(f, x + 12, y + s.fs(58), { size: 8.6, align: 'left', color: C.text3, maxW: cw - 20 });
          });
          // server fleet
          const fx = P ? 12 : s.W * 0.22 + 36, fy = P ? 12 + 2 * (ch + 10) + 8 : 16, fw = P ? s.W - 24 : s.W - fx - 14, fh = P ? s.H - fy - 12 : s.H - 32;
          s.rr(fx, fy, fw, fh, 14); c.fillStyle = s.rgba(C.pc, 0.05); c.fill(); c.strokeStyle = C.faint; c.stroke();
          const n = Math.round(disp.servers);
          s.text(`≈ ${n.toLocaleString()} app server${n > 1 ? 's' : ''}`, fx + 14, fy + 20, { size: 15, weight: 700, align: 'left', display: true });
          s.text('@ ~2,000 req/s each, before headroom', fx + 14, fy + 38, { size: 10, align: 'left', color: C.text3 });
          const cap = 160, shown = Math.min(n, cap);
          const cols = Math.max(6, Math.ceil(Math.sqrt((shown * fw) / (fh - 60)) * 1.05));
          const cell = Math.min((fw - 28) / cols, 26 * s.u + 6);
          const rows = Math.ceil(shown / cols);
          const gy0 = fy + 54;
          const pop = pops.length ? 1 + 0.15 * Math.sin(Math.min(1, pops[pops.length - 1].t / 0.6) * Math.PI) : 1;
          for (let i = 0; i < shown; i++) {
            const r = Math.floor(i / cols), q = i % cols;
            const x = fx + 14 + q * cell + cell / 2, y = gy0 + r * cell + cell / 2;
            if (y > fy + fh - 8) break;
            const lit = 0.35 + 0.65 * Math.max(0, Math.sin(t * 4 + i * 0.7));
            const sz = cell * 0.78 * (i === shown - 1 ? pop : 1);
            s.rr(x - sz / 2, y - sz / 2, sz, sz, 4); c.fillStyle = s.rgba(C.pc, 0.18); c.fill(); c.strokeStyle = s.rgba(C.pc, 0.7); c.lineWidth = 1; c.stroke();
            c.fillStyle = s.rgba('#22c55e', lit); c.fillRect(x - sz * 0.3, y - sz * 0.22, sz * 0.12, sz * 0.12);
            c.fillStyle = s.rgba(C.pc, 0.6); c.fillRect(x - sz * 0.1, y - sz * 0.22, sz * 0.38, sz * 0.08); c.fillRect(x - sz * 0.3, y + sz * 0.05, sz * 0.6, sz * 0.06);
          }
          if (n > cap) s.pill(`+ ${(n - cap).toLocaleString()} more`, fx + fw - 70, fy + 22, { color: C.pc, solid: true });
          // incoming request stream, density grows with log(peak QPS)
          const dens = Math.min(40, Math.max(3, Math.log10(disp.peak + 1) * 7));
          const slots = Math.max(1, Math.min(shown, cols * Math.max(1, rows)));
          for (let k = 0; k < dens; k++) {
            const ph = (t * 0.6 + k / dens) % 1;
            const tgt = k % slots;
            const r2 = Math.floor(tgt / cols), q2 = tgt % cols;
            const tx2 = fx + 14 + q2 * cell + cell / 2, ty2 = gy0 + r2 * cell + cell / 2;
            const sx2 = fx + (fw * ((k * 37) % 100)) / 100, sy2 = fy + fh - 6;
            const px = sx2 + (tx2 - sx2) * ph, py = sy2 + (ty2 - sy2) * ph;
            s.circle(px, py, 2, { color: C.pc2, fill: s.rgba(C.pc2, 1 - ph * 0.7), stroke: false });
          }
        },
      };
    },
    caption: 'Drag the sliders. A million daily users making 20 requests each is only ~<b>230 req/s</b> on average. Estimation exists to tell you which <i>order of magnitude</i> you are in, because that decides the architecture. Assumes 10% writes, 3 replicas and ~2k req/s per server.',
  },

  // ------------------------------------------------------------------------
  'ch04-life-of-a-request': {
    title: 'One click, end to end — where the milliseconds go',
    aspect: [0.52, 1.05],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'cold';
      s.seg('mode', [['cold', 'First visit (cold)'], ['warm', 'Repeat visit (warm)']], () => s.restart());
      const N = [
        ['browser', 'Browser', '#a78bfa'], ['dns', 'DNS', '#8b5cf6'], ['cdn', 'CDN edge', '#06b6d4'], ['lb', 'Load bal.', '#3b82f6'],
        ['app', 'App', '#22d3ee'], ['cache', 'Cache', '#f59e0b'], ['db', 'Database', '#10b981'],
      ];
      const nodes = Object.fromEntries(N.map(([id, label, color]) => [id, { id, label, color, x: 0, y: 0, glow: 0 }]));
      const cold = s.state.mode === 'cold';
      const steps = cold ? [
        ['browser', 'dns', 40, 'DNS lookup', '#8b5cf6'], ['dns', 'browser', 0, '', '#8b5cf6'],
        ['browser', 'cdn', 30, 'TCP handshake', '#64748b'], ['cdn', 'browser', 0, '', '#64748b'],
        ['browser', 'cdn', 30, 'TLS 1.3 handshake', '#94a3b8'], ['cdn', 'browser', 0, '', '#94a3b8'],
        ['browser', 'cdn', 15, 'HTTP request', '#a78bfa'], ['cdn', 'lb', 20, 'CDN miss → origin', '#06b6d4'],
        ['lb', 'app', 1, 'LB → app', '#3b82f6'], ['app', 'cache', 1, 'cache miss', '#f59e0b'], ['cache', 'app', 0, '', '#f59e0b'],
        ['app', 'db', 8, 'DB query', '#10b981'], ['db', 'app', 0, '', '#10b981'], ['app', 'lb', 4, 'render', '#22d3ee'],
        ['lb', 'cdn', 20, 'back to edge', '#06b6d4'], ['cdn', 'browser', 30, 'response', '#a78bfa'],
      ] : [
        ['browser', 'cdn', 15, 'HTTP request (reused conn)', '#a78bfa'], ['cdn', 'lb', 20, 'edge → origin', '#06b6d4'],
        ['lb', 'app', 1, 'LB → app', '#3b82f6'], ['app', 'cache', 1, 'cache HIT', '#f59e0b'], ['cache', 'app', 0, '', '#f59e0b'],
        ['app', 'lb', 4, 'render', '#22d3ee'], ['lb', 'cdn', 20, 'back to edge', '#06b6d4'], ['cdn', 'browser', 15, 'response', '#a78bfa'],
      ];
      const done = [];
      let i = 0, total = 0, finished = false;
      const next = () => {
        if (i >= steps.length) { finished = true; s.after(2.4, () => s.restart()); return; }
        const [a, b, ms, label, color] = steps[i++];
        const A = nodes[a], B = nodes[b];
        s.spawn({ from: A, to: B, dur: Math.max(0.28, Math.min(1.1, 0.25 + ms / 45)), r: 5 * s.u, color, trail: 0.35, ease: s.ease.io, arc: a === 'browser' || b === 'browser' ? 0.12 : 0.06, onDone: () => {
          B.glow = 1; total += ms;
          if (ms) done.push({ label, ms, color });
          next();
        } });
      };
      s.after(0.4, next);
      const P = () => s.portrait;
      return {
        layout() {
          const pos = P()
            ? { browser: [0.14, 0.2], dns: [0.36, 0.07], cdn: [0.5, 0.2], lb: [0.86, 0.2], app: [0.86, 0.36], cache: [0.5, 0.36], db: [0.86, 0.5] }
            : { browser: [0.07, 0.38], dns: [0.2, 0.12], cdn: [0.31, 0.38], lb: [0.47, 0.38], app: [0.63, 0.38], cache: [0.8, 0.16], db: [0.9, 0.42] };
          for (const id in pos) { nodes[id].x = s.W * pos[id][0]; nodes[id].y = s.H * pos[id][1]; }
        },
        update(dt) { for (const n of Object.values(nodes)) n.glow = Math.max(0, n.glow - dt * 2); },
        draw(c) {
          const C = s.C;
          const bw = P() ? s.W * 0.2 : 78 * s.u, bh = (P() ? 30 : 38) * s.u;
          // links
          for (const [a, b] of [['browser', 'dns'], ['browser', 'cdn'], ['cdn', 'lb'], ['lb', 'app'], ['app', 'cache'], ['app', 'db']]) {
            s.line(nodes[a].x, nodes[a].y, nodes[b].x, nodes[b].y, { color: C.line, dash: a === 'browser' && b === 'dns' ? [3, 4] : null, alpha: 0.7 });
          }
          for (const n of Object.values(nodes)) {
            if (n.id === 'db') s.cyl(n.x, n.y, bw * 0.9, bh * 1.2, { label: P() ? 'DB' : n.label, color: n.color, glow: n.glow * 22, size: P() ? 10 : 11.5 });
            else s.box(n.x, n.y, bw, bh, { label: P() && n.id === 'lb' ? 'LB' : P() && n.id === 'cdn' ? 'CDN' : n.label, color: n.color, glow: n.glow * 22, size: P() ? 10 : 11 });
          }
          s.drawMovers();
          // timeline
          const tx = s.W * 0.05, tw = s.W * 0.9, ty = s.H * (P() ? 0.63 : 0.64), th = 22 * s.u;
          const maxMs = cold ? 200 : 80;
          s.rr(tx, ty, tw, th, th / 2); c.fillStyle = C.faint; c.fill();
          let x = tx;
          done.forEach((d) => { const w = (d.ms / maxMs) * tw; s.rr(x, ty, Math.max(2, w - 2), th, 6); c.fillStyle = d.color; c.fill(); x += w; });
          s.text(`${total} ms`, tx + tw, ty - 14, { size: 18, weight: 700, align: 'right', display: true, color: finished ? C.ok : C.text });
          s.text(cold ? 'Cold: DNS + TCP + TLS before a single byte of content' : 'Warm: cached DNS, reused connection, cache hit', tx, ty - 14, { size: 10.5, align: 'left', color: C.text2, maxW: tw * 0.7 });
          // legend list
          const cols = 2;
          const lh = 15 * s.fz;
          done.forEach((d, k) => {
            const col = k % cols, row = Math.floor(k / cols);
            const lx = tx + col * (tw / 2), ly = ty + th + 20 + row * lh;
            if (ly > s.H - 6) return;
            c.fillStyle = d.color; c.fillRect(lx, ly - 4, 8, 8);
            s.text(d.label, lx + 13, ly, { size: P() ? 9.5 : 10.5, align: 'left', maxW: tw / 2 - 52 });
            s.text(d.ms + ' ms', lx + tw / 2 - 12, ly, { size: P() ? 9.5 : 10.5, align: 'right', mono: true, color: C.text2 });
          });
        },
      };
    },
    caption: 'Watch a request cross DNS, two handshakes, a CDN, a load balancer, the app, a cache and the database, then come back. On a <b>cold</b> visit almost half the time is setup round-trips. Switch to <b>warm</b> to see why connection reuse and caching are the highest-leverage optimizations in the stack.',
  },

  // ------------------------------------------------------------------------
  'ch05-design-framework': {
    title: 'The 45-minute design loop',
    aspect: [0.56, 1.3],
    setup(s) {
      const STEPS = [
        ['Requirements', 5, '#8b5cf6', ['Shorten a URL', 'Redirect fast (p99 < 50 ms)', '100:1 read-heavy']],
        ['Scope', 2, '#a78bfa', ['In: create + redirect', 'Out: analytics, accounts']],
        ['Estimate', 5, '#06b6d4', ['100M new URLs / month', '~40 writes/s · 4k reads/s', '~5 TB over 5 years']],
        ['API + data', 5, '#3b82f6', ['POST /urls → code', 'GET /{code} → 301', 'urls(code PK, long, ts)']],
        ['High-level', 10, '#22c55e', ['Client → API → DB', 'Keep it boringly small']],
        ['Deep dive', 10, '#f59e0b', ['Unique IDs: base62 counter', 'Collisions? hot keys?']],
        ['Bottlenecks', 8, '#ef4444', ['Cache hot codes', 'Read replicas, then shard', 'CDN for redirects']],
      ];
      const total = 45;
      const SPEED = 2.9; // minutes per second
      let minute = 0;
      return {
        update(dt) { minute += dt * SPEED; if (minute > total + 6) minute = 0; },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const cx = P ? s.W / 2 : s.W * 0.25, cy = P ? s.H * 0.24 : s.H * 0.5;
          const R = P ? Math.min(s.W * 0.3, s.H * 0.18) : Math.min(s.W * 0.19, s.H * 0.4);
          const m = Math.min(minute, total);
          let acc = 0, cur = 0;
          STEPS.forEach(([, d], i) => { if (m >= acc) cur = i; acc += d; });
          // dial segments
          acc = 0;
          STEPS.forEach(([name, d, col], i) => {
            const a0 = -Math.PI / 2 + (acc / total) * TAU, a1 = -Math.PI / 2 + ((acc + d) / total) * TAU;
            const filled = Math.max(0, Math.min(1, (m - acc) / d));
            c.lineCap = 'butt';
            c.beginPath(); c.arc(cx, cy, R, a0 + 0.02, a1 - 0.02); c.strokeStyle = s.rgba(col, 0.18); c.lineWidth = 16 * s.u; c.stroke();
            if (filled > 0) { c.beginPath(); c.arc(cx, cy, R, a0 + 0.02, a0 + 0.02 + (a1 - a0 - 0.04) * filled); c.strokeStyle = col; if (i === cur) { c.shadowColor = col; c.shadowBlur = 16; } c.stroke(); c.shadowBlur = 0; }
            const am = (a0 + a1) / 2;
            s.text(String(i + 1), cx + Math.cos(am) * (R + 22 * s.u), cy + Math.sin(am) * (R + 22 * s.u), { size: 11, weight: 800, color: i <= cur ? col : C.text3, mono: true });
            acc += d;
          });
          // hand
          const ah = -Math.PI / 2 + (m / total) * TAU;
          s.line(cx, cy, cx + Math.cos(ah) * (R - 14 * s.u), cy + Math.sin(ah) * (R - 14 * s.u), { color: C.text, width: 2.5 });
          s.circle(cx, cy, 5 * s.u, { color: C.text, fill: C.text });
          s.text(`${Math.floor(m)}′`, cx, cy + R * 0.42, { size: 20, weight: 700, display: true });
          s.text('of 45 min', cx, cy + R * 0.42 + 16, { size: 9.5, color: C.text3, mono: true });
          // whiteboard
          const bx = P ? 14 : s.W * 0.5, by = P ? cy + R + 44 * s.u : s.H * 0.08, bw = P ? s.W - 28 : s.W * 0.47, bh = P ? s.H - by - 12 : s.H * 0.84;
          s.rr(bx, by, bw, bh, 14); c.fillStyle = C.panel; c.fill(); c.strokeStyle = C.faint; c.lineWidth = 1; c.stroke();
          const [name, d, col, notes] = STEPS[cur];
          s.pill(`STEP ${cur + 1} · ${d} MIN`, bx + 14, by + 20, { color: col, align: 'left', solid: true, size: 9 });
          s.text(name, bx + 14, by + 48, { size: 20, weight: 700, align: 'left', display: true, color: col });
          const lines = [];
          for (let i = 0; i <= cur; i++) for (const n of STEPS[i][3]) lines.push([n, STEPS[i][2], i === cur]);
          const lh = 17 * s.fz;
          const maxLines = Math.floor((bh - 80) / lh);
          lines.slice(-maxLines).forEach(([txt, c2, now], k) => {
            const y = by + 74 + k * lh;
            s.circle(bx + 20, y, 3, { color: c2, fill: c2, stroke: false });
            s.text(txt, bx + 30, y, { size: 11.5, align: 'left', color: now ? C.text : C.text2, weight: now ? 650 : 450, maxW: bw - 44 });
          });
          if (minute > total) s.pill('DESIGN DONE — NOW ITERATE', bx + bw / 2, by + bh - 20, { color: C.ok, solid: true, size: 9.5 });
          void t;
        },
      };
    },
    caption: 'A strong design is a loop, not a sketch. Spend the first minutes on <b>questions, not boxes</b>, put numbers on the problem, start with the smallest design that works, and only then go deep and scale the part that hurts. The worked example is the chapter\'s URL shortener.',
  },
};
