// Part IX — Resilience & Traffic Management
export default {
  // ------------------------------------------------------------------------
  'ch42-rate-limiting': {
    title: 'Token bucket, leaky bucket, fixed and sliding windows',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.algo) s.state.algo = 'token';
      s.seg('algo', [['token', 'Token bucket'], ['leaky', 'Leaky bucket'], ['fixed', 'Fixed window'], ['sliding', 'Sliding window']], () => s.restart());
      s.slider('rate', { label: 'Limit', min: 2, max: 10, value: 5, fmt: (v) => `${v} req/s` });
      s.slider('burst', { label: 'Burst / bucket size', min: 1, max: 12, value: 6 });
      const algo = s.state.algo;
      let tokens = s.state.burst, queue = [], winStart = 0, winCount = 0, log = [];
      const hist = []; // {t, ok}
      const src = { x: 0, y: 0 }, lim = { x: 0, y: 0 }, api = { x: 0, y: 0 };
      // bursty arrivals: quiet periods + bursts
      let next = 0;
      const decide = (now) => {
        const r = s.state.rate, b = s.state.burst;
        if (algo === 'token') { if (tokens >= 1) { tokens -= 1; return 'ok'; } return 'no'; }
        if (algo === 'leaky') { if (queue.length < b) { queue.push(now); return 'queued'; } return 'no'; }
        if (algo === 'fixed') { if (now - winStart >= 1) { winStart = Math.floor(now); winCount = 0; } if (winCount < r) { winCount++; return 'ok'; } return 'no'; }
        log = log.filter((t) => t > now - 1); if (log.length < r) { log.push(now); return 'ok'; } return 'no';
      };
      return {
        layout() {
          const P = s.portrait;
          [src.x, src.y] = P ? [s.W / 2, s.H * 0.06] : [s.W * 0.06, s.H * 0.34];
          [lim.x, lim.y] = P ? [s.W / 2, s.H * 0.27] : [s.W * 0.38, s.H * 0.34];
          [api.x, api.y] = P ? [s.W / 2, s.H * 0.5] : [s.W * 0.76, s.H * 0.34];
        },
        update(dt, t) {
          tokens = Math.min(s.state.burst, tokens + dt * s.state.rate);
          if (algo === 'leaky' && queue.length) { const per = 1 / s.state.rate; if (!this.leak) this.leak = 0; this.leak += dt; if (this.leak >= per) { this.leak = 0; queue.shift(); hist.push({ t, ok: true }); s.spawn({ from: lim, to: api, dur: 0.4, r: 3.4 * s.u, color: '#22c55e' }); } }
          if (t >= next) {
            const burst = Math.sin(t * 0.9) > 0.55;
            next = t + (burst ? s.rand(0.03, 0.08) : s.rand(0.15, 0.45));
            s.spawn({ from: src, to: lim, dur: 0.35, r: 3.4 * s.u, color: '#a78bfa', onDone: () => {
              const d = decide(s.t);
              if (d === 'ok') { hist.push({ t: s.t, ok: true }); s.spawn({ from: lim, to: api, dur: 0.4, r: 3.4 * s.u, color: '#22c55e' }); }
              else if (d === 'no') { hist.push({ t: s.t, ok: false }); s.spawn({ from: lim, to: () => [lim.x + (s.portrait ? 60 : 0), lim.y + (s.portrait ? 0 : 60) * s.u], dur: 0.5, r: 3.4 * s.u, color: '#ef4444', label: '429' }); }
            } });
          }
          while (hist.length && hist[0].t < t - 12) hist.shift();
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          s.line(src.x, src.y, lim.x, lim.y, { color: C.faint }); s.line(lim.x, lim.y, api.x, api.y, { color: C.faint });
          s.drawMovers();
          s.box(src.x, src.y, 72 * s.u, 30 * s.u, { label: 'Clients', color: C.violet, size: 10.5 });
          s.box(api.x, api.y, 72 * s.u, 30 * s.u, { label: 'API', color: C.ok, size: 10.5 });
          // limiter visual
          const b = s.state.burst;
          if (algo === 'token' || algo === 'leaky') {
            const bw = 70 * s.u, bh = 74 * s.u;
            const x = lim.x - bw / 2, y = lim.y - bh / 2;
            c.beginPath(); c.moveTo(x, y); c.lineTo(x + 6, y + bh); c.lineTo(x + bw - 6, y + bh); c.lineTo(x + bw, y); c.strokeStyle = algo === 'token' ? C.amber : C.cyan; c.lineWidth = 2; c.stroke();
            const n = algo === 'token' ? Math.floor(tokens) : queue.length;
            for (let i = 0; i < n; i++) { const cx = x + 14 + (i % 4) * ((bw - 26) / 3), cy = y + bh - 10 - Math.floor(i / 4) * 13 * s.u; s.circle(cx, cy, 5 * s.u, { color: algo === 'token' ? C.amber : C.cyan, fill: algo === 'token' ? C.amber : C.cyan, stroke: false, glow: 6 }); }
            s.text(algo === 'token' ? `tokens ${tokens.toFixed(1)}/${b}` : `queue ${queue.length}/${b}`, lim.x, y - s.fs(9), { size: 10, mono: true, weight: 700 });
            if (algo === 'token') { const drip = (t * s.state.rate) % 1; s.circle(lim.x, y - 18 * s.u + drip * 18 * s.u, 3.5 * s.u, { color: C.amber, fill: C.amber, stroke: false, alpha: 1 - drip }); }
            else s.text('leaks at a constant rate ↓', lim.x, y + bh + s.fs(12), { size: 9, mono: true, color: C.text3 });
          } else {
            const ww = 120 * s.u, wh = 56 * s.u;
            s.box(lim.x, lim.y, ww, wh, { color: C.pink, tint: 0.06, label: '' });
            const used = algo === 'fixed' ? winCount : log.length;
            s.bar(lim.x - ww / 2 + 10, lim.y - 6, ww - 20, 12 * s.u, used / s.state.rate, { color: used >= s.state.rate ? C.bad : C.pink });
            s.text(algo === 'fixed' ? `window ${Math.floor(s.t)}s: ${winCount}/${s.state.rate}` : `last 1s: ${log.length}/${s.state.rate}`, lim.x, lim.y + 18 * s.u, { size: 10, mono: true, weight: 700 });
            if (algo === 'fixed') { const f = s.t - Math.floor(s.t); s.bar(lim.x - ww / 2 + 10, lim.y - wh / 2 + 6, ww - 20, 4, f, { color: C.text3 }); }
          }
          // timeline of accepted / rejected
          const gx = s.W * 0.05, gy = P ? s.H * 0.66 : s.H * 0.68, gw = s.W * 0.9, gh = P ? s.H * 0.24 : s.H * 0.22;
          s.text('last 12 s — accepted ▲ / rejected ▼ per 0.25 s', gx, gy - s.fs(8), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          s.line(gx, gy + gh / 2, gx + gw, gy + gh / 2, { color: C.line });
          const bins = 48;
          for (let k = 0; k < bins; k++) {
            const t0 = t - 12 + k * 0.25, t1 = t0 + 0.25;
            const okN = hist.filter((h) => h.ok && h.t >= t0 && h.t < t1).length, noN = hist.filter((h) => !h.ok && h.t >= t0 && h.t < t1).length;
            const bw2 = gw / bins - 1, x = gx + k * (gw / bins), sc = (gh / 2 - 2) / 6;
            c.fillStyle = C.ok; c.fillRect(x, gy + gh / 2 - okN * sc, bw2, okN * sc);
            c.fillStyle = C.bad; c.fillRect(x, gy + gh / 2, bw2, noN * sc);
          }
          if (algo === 'fixed') s.text('Watch the window edges: up to 2× the limit can slip through around a boundary', s.W / 2, s.H - s.fs(10), { size: 9.5, mono: true, color: C.warn, maxW: s.W * 0.94 });
        },
      };
    },
    caption: '<b>Token bucket</b>: tokens drip in at the rate and a request spends one, so short bursts up to the bucket size pass. <b>Leaky bucket</b>: requests queue and drain at a constant rate, which smooths output but adds delay. <b>Fixed window</b> counts per clock second and lets ~2× through at the edges. A <b>sliding window</b> fixes that at the cost of more state. Everything over the limit gets a fast 429.',
  },

  // ------------------------------------------------------------------------
  'ch43-idempotency-retries-breakers': {
    title: 'Retry storms vs backoff with jitter vs a circuit breaker',
    aspect: [0.58, 1.3],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'naive';
      s.seg('mode', [['naive', 'Immediate retries'], ['backoff', 'Exp. backoff + jitter'], ['breaker', 'Circuit breaker']], () => s.restart());
      const mode = s.state.mode;
      let sick = 0, load = 0, served = 0, failed = 0, fastFail = 0;
      s.button('🤒 Make the service sick (4s)', () => { sick = 4; }, { cls: 'danger' });
      const clients = Array.from({ length: 8 }, (_, i) => ({ i, x: 0, y: 0 }));
      const svc = { x: 0, y: 0, glow: 0 };
      // breaker state machine
      const br = { state: 'closed', fails: 0, openT: 0 };
      const recent = [];
      const attempt = (cl, n) => {
        if (mode === 'breaker') {
          if (br.state === 'open') { fastFail++; s.spawn({ from: cl, to: () => [cl.x + (s.portrait ? 0 : 28 * s.u), cl.y + (s.portrait ? 26 * s.u : 0)], dur: 0.25, r: 2.6 * s.u, color: '#f59e0b' }); return; }
          if (br.state === 'half' && br.probing) return;
          if (br.state === 'half') br.probing = true;
        }
        recent.push(s.t);
        s.spawn({ from: cl, to: svc, dur: 0.4, r: 3.2 * s.u, color: n ? '#f59e0b' : '#a78bfa', onDone: () => {
          svc.glow = 1;
          const overloaded = recent.filter((t) => t > s.t - 1).length > 22;
          const ok = sick <= 0 && !overloaded;
          if (ok) { served++; s.spawn({ from: svc, to: cl, dur: 0.4, r: 3 * s.u, color: '#22c55e' }); if (mode === 'breaker') { if (br.state === 'half') { br.state = 'closed'; br.probing = false; } br.fails = 0; } return; }
          failed++;
          s.spawn({ from: svc, to: cl, dur: 0.4, r: 3 * s.u, color: '#ef4444' });
          if (mode === 'breaker') { br.fails++; if (br.state === 'half') { br.state = 'open'; br.openT = 2.5; br.probing = false; } else if (br.fails >= 5) { br.state = 'open'; br.openT = 2.5; } return; }
          if (n < 3) {
            const delay = mode === 'naive' ? 0.05 : Math.random() * 0.3 * 2 ** (n + 1);
            s.after(delay, () => attempt(cl, n + 1));
          }
        } });
      };
      s.every(0.32, () => attempt(s.pick(clients), 0));
      const hist = [];
      s.every(0.25, () => { load = recent.filter((t) => t > s.t - 1).length; hist.push({ load, sick: sick > 0 }); if (hist.length > 60) hist.shift(); while (recent.length && recent[0] < s.t - 2) recent.shift(); });
      return {
        layout() {
          clients.forEach((cl, i) => { [cl.x, cl.y] = s.portrait ? [s.W * (0.08 + i * 0.12), s.H * 0.07] : [s.W * 0.06, s.H * (0.08 + i * 0.075)]; });
          [svc.x, svc.y] = s.portrait ? [s.W * 0.5, s.H * 0.34] : [s.W * 0.42, s.H * 0.34];
        },
        update(dt) {
          sick = Math.max(0, sick - dt); svc.glow = Math.max(0, svc.glow - dt * 3);
          if (mode === 'breaker' && br.state === 'open') { br.openT -= dt; if (br.openT <= 0) br.state = 'half'; }
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          s.drawMovers();
          clients.forEach((cl) => s.user(cl.x, cl.y, { color: C.violet, size: 0.7 }));
          const over = load > 22;
          s.box(svc.x, svc.y, 110 * s.u, 50 * s.u, { label: sick > 0 ? 'Service (sick)' : over ? 'Service (overloaded)' : 'Service', sub: `${load} req/s`, color: sick > 0 || over ? C.bad : C.ok, glow: svc.glow * 10 + (over ? 20 : 0), size: 11 });
          // breaker FSM
          if (mode === 'breaker') {
            const fx = P ? s.W * 0.5 : s.W * 0.78, fy = P ? s.H * 0.52 : s.H * 0.22;
            const st = [['closed', 'CLOSED', C.ok, -1], ['open', 'OPEN', C.bad, 0], ['half', 'HALF-OPEN', C.warn, 1]];
            st.forEach(([k, l, col, dy], i) => { const x = fx + (P ? (i - 1) * s.W * 0.3 : 0), y = fy + (P ? 0 : (i * 0.18) * s.H); s.circle(x, y, 26 * s.u, { color: col, tint: br.state === k ? 0.45 : 0.06, glow: br.state === k ? 20 : 0, label: l, size: 8.5 }); void dy; });
            s.text(br.state === 'closed' ? `failures ${br.fails}/5` : br.state === 'open' ? `fail fast · retry in ${br.openT.toFixed(1)}s` : 'one probe request…', fx, P ? fy + s.fs(40) : fy + s.H * 0.47, { size: 10, mono: true, color: C.text2 });
          }
          // load chart
          const gx = s.W * 0.05, gy = P ? s.H * 0.68 : s.H * 0.68, gw = P ? s.W * 0.9 : s.W * 0.6, gh = P ? s.H * 0.18 : s.H * 0.2;
          s.text('load on the service (red = sick window)', gx, gy - s.fs(8), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          const mx = 40;
          hist.forEach((h, i) => { const bw = gw / 60; const v = Math.min(1, h.load / mx); c.fillStyle = h.sick ? s.rgba(C.bad, 0.7) : h.load > 22 ? C.warn : s.rgba(C.ok, 0.7); c.fillRect(gx + i * bw, gy + gh - v * gh, bw - 1, v * gh); });
          s.line(gx, gy + gh - (22 / mx) * gh, gx + gw, gy + gh - (22 / mx) * gh, { color: C.warn, dash: [4, 4] });
          s.text('capacity', gx + gw, gy + gh - (22 / mx) * gh - s.fs(7), { size: 8.5, mono: true, align: 'right', color: C.warn });
          s.text(`ok ${served} · failed ${failed}${mode === 'breaker' ? ` · failed fast ${fastFail}` : ''}`, s.W - s.W * 0.05, s.H - s.fs(12), { size: 10.5, mono: true, align: 'right', color: C.text2 });
        },
      };
    },
    caption: 'When a service gets sick, <b>immediate retries</b> multiply its load and keep it down long after the original problem passes. That is a retry storm. <b>Exponential backoff with jitter</b> spreads retries out so it can recover. A <b>circuit breaker</b> stops calling after repeated failures, fails fast while open, and sends a single probe to test recovery. Retries are only safe on <b>idempotent</b> operations.',
  },

  // ------------------------------------------------------------------------
  'ch44-backpressure-and-degradation': {
    title: 'Unbounded queues vs load shedding vs bulkheads',
    aspect: [0.58, 1.3],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'unbounded';
      s.seg('mode', [['unbounded', 'Unbounded queue'], ['shed', 'Bounded + load shedding'], ['bulk', 'Bulkheads']], () => s.restart());
      const mode = s.state.mode;
      if (mode === 'bulk') {
        if (!s.state.iso) s.state.iso = 'shared';
        s.seg('iso', [['shared', 'One shared pool'], ['split', 'Pool per dependency']], () => s.restart());
        const split = s.state.iso === 'split';
        const deps = [{ name: 'Payments (slow!)', color: '#ef4444', slow: true }, { name: 'Catalog', color: '#22d3ee' }, { name: 'Search', color: '#34d399' }].map((d, i) => ({ ...d, i, x: 0, y: 0, ok: 0, rej: 0 }));
        const POOL = 9;
        const busy = []; // {dep, left}
        const app = { x: 0, y: 0 };
        s.every(0.12, () => {
          const d = s.pick(deps);
          const inUse = split ? busy.filter((b) => b.dep === d).length : busy.length;
          const cap = split ? POOL / 3 : POOL;
          if (inUse >= cap) { d.rej++; s.burst(app.x, app.y, '#ef4444', 2); return; }
          const job = { dep: d, left: d.slow ? 4 : 0.4 };
          busy.push(job);
          s.spawn({ from: app, to: d, dur: 0.3, r: 3 * s.u, color: d.color });
        });
        return {
          layout() { [app.x, app.y] = s.portrait ? [s.W / 2, s.H * 0.12] : [s.W * 0.12, s.H * 0.42]; deps.forEach((d, i) => { [d.x, d.y] = s.portrait ? [s.W * (0.17 + i * 0.33), s.H * 0.62] : [s.W * 0.82, s.H * (0.14 + i * 0.28)]; }); },
          update(dt) { for (let i = busy.length - 1; i >= 0; i--) { busy[i].left -= dt; if (busy[i].left <= 0) { busy[i].dep.ok++; busy.splice(i, 1); } } },
          draw(c) {
            const C = s.C, P = s.portrait;
            deps.forEach((d) => s.line(app.x, app.y, d.x, d.y, { color: C.faint, curve: P ? 'v' : true }));
            s.drawMovers();
            s.box(app.x, app.y, 92 * s.u, 40 * s.u, { label: 'App', sub: `threads ${busy.length}/${POOL}`, color: C.violet, size: 11 });
            // thread pool slots
            const px = P ? s.W * 0.12 : s.W * 0.3, py = P ? s.H * 0.32 : s.H * 0.3, cell = 22 * s.u;
            const groups = split ? deps.map((d) => [d, POOL / 3]) : [[null, POOL]];
            let gx2 = px;
            groups.forEach(([d, cap]) => {
              const used = busy.filter((b) => !d || b.dep === d);
              for (let k = 0; k < cap; k++) { const b = used[k]; s.rr(gx2 + k * (cell + 3), py, cell, cell, 4); c.fillStyle = b ? s.rgba(b.dep.color, 0.8) : C.faint; c.fill(); }
              s.text(d ? `${d.name.split(' ')[0]} pool` : 'shared pool', gx2, py - s.fs(8), { size: 9, mono: true, align: 'left', color: d ? d.color : C.text3 });
              gx2 += cap * (cell + 3) + 12;
            });
            deps.forEach((d) => s.box(d.x, d.y, (P ? 96 : 112) * s.u, 42 * s.u, { label: d.name, sub: `ok ${d.ok} · rejected ${d.rej}`, color: d.color, size: 10 }));
            const healthy = deps.slice(1).every((d) => d.rej < 5 || d.ok > d.rej * 3);
            s.text(split ? 'The slow dependency exhausts only its own pool — Catalog and Search keep working' : 'Slow Payments calls hog every thread → Catalog and Search fail too (cascading)', s.W / 2, s.H - s.fs(14), { size: 10.5, weight: 650, color: split || healthy ? C.ok : C.bad, maxW: s.W * 0.94 });
          },
        };
      }
      const shed = mode === 'shed';
      const QMAX = 12;
      const queue = []; let lat = [], mem = 0, rejected = 0, served = 0, busyLeft = 0;
      const prod = { x: 0, y: 0 }, worker = { x: 0, y: 0 };
      s.every(0.16, () => {
        if (shed && queue.length >= QMAX) { rejected++; s.spawn({ from: prod, to: () => [prod.x + (s.portrait ? 50 : 0), prod.y + (s.portrait ? 0 : 50 * s.u)], dur: 0.35, r: 3 * s.u, color: '#ef4444', label: '503' }); return; }
        queue.push(s.t);
      });
      return {
        layout() { [prod.x, prod.y] = s.portrait ? [s.W / 2, s.H * 0.07] : [s.W * 0.07, s.H * 0.32]; [worker.x, worker.y] = s.portrait ? [s.W / 2, s.H * 0.48] : [s.W * 0.78, s.H * 0.32]; },
        update(dt) {
          busyLeft -= dt;
          if (busyLeft <= 0 && queue.length) { const t0 = queue.shift(); lat.push(s.t - t0); if (lat.length > 30) lat.shift(); served++; busyLeft = 0.21; }
          mem = queue.length;
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          s.box(prod.x, prod.y, 92 * s.u, 34 * s.u, { label: 'Incoming', sub: '6.2 req/s', color: C.violet, size: 10.5 });
          s.box(worker.x, worker.y, 92 * s.u, 40 * s.u, { label: 'Worker', sub: 'can do 4.8 req/s', color: C.cyan, size: 10.5 });
          // queue
          const qx0 = P ? s.W * 0.08 : s.W * 0.18, qy = P ? s.H * 0.22 : s.H * 0.32, qw = P ? s.W * 0.84 : s.W * 0.48;
          const cells = Math.max(QMAX, Math.min(80, queue.length));
          const cw = qw / Math.max(24, cells);
          queue.slice(0, 80).forEach((t0, i) => { const age = s.t - t0; const x = P ? qx0 + (i % 24) * (qw / 24) : qx0 + qw - (i + 1) * cw; const y = P ? qy + Math.floor(i / 24) * 12 * s.u : qy - 8 * s.u; s.rr(x, y, Math.max(3, (P ? qw / 24 : cw) - 2), 16 * s.u, 3); c.fillStyle = age > 4 ? C.bad : age > 1.5 ? C.warn : C.ok; c.fill(); });
          if (shed) { const capX = P ? qx0 + Math.min(QMAX, 24) * (qw / 24) : qx0 + qw - QMAX * cw; s.line(capX, qy - 20, capX, qy + 24, { color: C.warn, width: 2, dash: [3, 3] }); s.text('cap', capX, qy - s.fs(20), { size: 9, mono: true, color: C.warn }); }
          s.drawMovers();
          const avg = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : 0;
          const y = P ? s.H * 0.66 : s.H * 0.62;
          const cells2 = [['queue (memory)', `${mem} items`, mem > 40 ? C.bad : mem > 12 ? C.warn : C.ok], ['latency', `${avg.toFixed(1)} s`, avg > 3 ? C.bad : avg > 1.2 ? C.warn : C.ok], [shed ? 'shed (503, fast)' : 'rejected', String(rejected), shed ? C.warn : C.text2], ['served', String(served), C.text]];
          cells2.forEach(([k, v, col], i) => { const x = s.W * 0.05 + (i % 2) * s.W * 0.47 + (P ? 0 : 0), yy = y + Math.floor(i / 2) * s.fs(46); s.text(k, x, yy, { size: 9.5, mono: true, align: 'left', color: C.text3 }); s.text(v, x, yy + s.fs(20), { size: 17, weight: 700, display: true, align: 'left', color: col }); });
          if (!shed && mem > 50) s.pill('MEMORY GROWING → eventual OOM, every request is late', s.W / 2, s.H - s.fs(14), { color: C.bad, solid: true, size: 9 });
        },
      };
    },
    caption: 'When arrivals exceed capacity, an <b>unbounded queue</b> hides the problem: memory grows and every request waits longer until the process dies. A <b>bounded queue with load shedding</b> says no early with a fast 503 or 429, so the requests you do accept stay fast. <b>Bulkheads</b> give each dependency its own resource pool, so one slow downstream can\'t starve everything else.',
  },
};
