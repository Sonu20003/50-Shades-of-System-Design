// Part II — Scaling the Compute Tier
const TAU = Math.PI * 2;
// Flow-axis helper: design in (u = along the flow, v = across). Landscape flows left→right,
// portrait flows top→bottom, so the same scene reads well on a phone.
const flow = (s) => (u, v) => (s.portrait ? [v * s.W, u * s.H] : [u * s.W, v * s.H]);
const expo = (mean) => -Math.log(1 - Math.random()) * mean;

export default {
  // ------------------------------------------------------------------------
  'ch06-single-server-and-its-limits': {
    title: 'One server, rising load — the queueing hockey stick',
    aspect: [0.54, 1.2],
    setup(s) {
      s.slider('load', { label: 'Incoming load', min: 10, max: 130, value: 55, fmt: (v) => `${(v * 10).toLocaleString()} req/s` });
      s.legend([['#22d3ee', 'served'], ['#f59e0b', 'waiting in queue'], ['#ef4444', 'dropped (queue full)']]);
      const MU = 9; // visual service rate (dots/s) ≙ 1,000 req/s
      const QMAX = 26;
      const queue = []; let busy = null, busyEma = 0, dropped = 0, served = 0;
      let lat = []; let acc = 0;
      const srv = { x: 0, y: 0, w: 0, h: 0 }, src = { x: 0, y: 0 }, sink = { x: 0, y: 0 };
      const at = flow(s);
      return {
        layout() {
          [src.x, src.y] = s.portrait ? at(0.05, 0.5) : at(0.04, 0.32);
          [srv.x, srv.y] = s.portrait ? at(0.3, 0.5) : at(0.38, 0.32);
          [sink.x, sink.y] = s.portrait ? at(0.44, 0.5) : at(0.56, 0.32);
          srv.w = 104 * s.u; srv.h = 62 * s.u;
        },
        update(dt, t) {
          const lam = (s.state.load / 100) * MU;
          acc += dt * lam;
          while (acc > 1) {
            acc -= 1;
            if (queue.length >= QMAX) {
              dropped++;
              s.spawn({ from: src, to: () => [srv.x - srv.w / 2 - 30, srv.y + 60 * s.u], dur: 0.7, color: '#ef4444', r: 3.5 * s.u, arc: 0.3 });
            } else {
              const item = { born: t, x: src.x, y: src.y, shown: false };
              queue.push(item);
            }
          }
          if (!busy && queue.length) { busy = queue.shift(); busy.start = t; busy.dur = expo(1 / MU); }
          if (busy && t - busy.start >= busy.dur) {
            served++;
            lat.push(t - busy.born); if (lat.length > 40) lat.shift();
            s.spawn({ from: srv, to: sink, dur: 0.45, color: '#22d3ee', r: 3.5 * s.u });
            busy = null;
          }
          busyEma += ((busy ? 1 : 0) - busyEma) * (1 - Math.exp(-dt / 1.5));
          // ease queued dots into their slot
          queue.forEach((q, i) => {
            const gap = 9 * s.u;
            const tx = s.portrait ? srv.x - 6 * gap + (i % 13) * gap : srv.x - srv.w / 2 - 14 - i * gap;
            const ty = s.portrait ? srv.y - srv.h / 2 - 14 - Math.floor(i / 13) * gap : srv.y;
            q.x += (tx - q.x) * (1 - Math.exp(-dt * 10)); q.y += (ty - q.y) * (1 - Math.exp(-dt * 10));
          });
        },
        draw(c, t) {
          const C = s.C, rho = Math.min(0.995, s.state.load / 100);
          const over = s.state.load > 100;
          // source
          for (let k = 0; k < 3; k++) s.user(src.x + (k - 1) * 12 * s.u * (s.portrait ? 1 : 0), src.y + (k - 1) * 12 * s.u * (s.portrait ? 0 : 1), { color: '#a78bfa', size: 0.8 });
          // queue dots
          queue.forEach((q, i) => s.circle(q.x, q.y, 3.6 * s.u, { color: i > QMAX * 0.7 ? C.bad : C.amber, fill: i > QMAX * 0.7 ? C.bad : C.amber, stroke: false }));
          // server
          const heat = over ? C.bad : rho > 0.8 ? C.warn : C.cyan;
          s.box(srv.x, srv.y, srv.w, srv.h, { label: 'One server', color: heat, glow: busy ? 18 : 6, progress: busyEma, progressColor: heat });
          s.text(`CPU ${Math.round(busyEma * 100)}%`, srv.x, srv.y + srv.h / 2 + s.fs(12), { size: 10, mono: true, color: heat, weight: 700 });
          s.drawMovers();
          // stats
          const avgLat = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : 0;
          const statX = s.portrait ? s.W * 0.06 : s.W * 0.04, statY = s.portrait ? s.H * 0.5 : s.H * 0.62;
          const items = [['Queue', `${queue.length}/${QMAX}`, queue.length > QMAX * 0.7 ? C.bad : C.text], ['Avg latency', `${(avgLat * MU).toFixed(avgLat * MU < 10 ? 1 : 0)} ms`, avgLat * MU > 10 ? C.bad : C.text], ['Dropped', String(dropped), dropped ? C.bad : C.text]];
          items.forEach(([k, v, col], i) => {
            const x = statX + i * (s.portrait ? s.W * 0.3 : s.W * 0.17);
            s.text(k, x, statY, { size: 10, align: 'left', color: C.text3, mono: true });
            s.text(v, x, statY + s.fs(20), { size: 18, align: 'left', weight: 700, display: true, color: col });
          });
          // hockey-stick chart
          const gx = s.portrait ? s.W * 0.1 : s.W * 0.63, gy = s.portrait ? s.H * 0.62 : s.H * 0.12;
          const gw = s.portrait ? s.W * 0.84 : s.W * 0.33, gh = s.portrait ? s.H * 0.32 : s.H * 0.68;
          s.line(gx, gy + gh, gx + gw, gy + gh, { color: C.line }); s.line(gx, gy, gx, gy + gh, { color: C.line });
          s.text('utilization →', gx + gw, gy + gh + s.fs(27), { size: 9.5, align: 'right', color: C.text3, mono: true });
          s.text('latency', gx - 4, gy - 8, { size: 9.5, align: 'left', color: C.text3, mono: true });
          const Y = (r) => gy + gh - Math.min(1, 1 / (1 - r) / 20) * gh;
          c.beginPath();
          for (let i = 0; i <= 100; i++) { const r = (i / 100) * 0.98; const x = gx + r * gw, y = Y(r); i ? c.lineTo(x, y) : c.moveTo(x, y); }
          c.strokeStyle = s.rgba(C.pc, 0.9); c.lineWidth = 2.2; c.stroke();
          [[0.5, '2×'], [0.8, '5×'], [0.9, '10×']].forEach(([r, l]) => { s.line(gx + r * gw, gy + gh, gx + r * gw, Y(r), { color: C.faint, dash: [2, 4] }); s.text(l, gx + r * gw, gy + gh + s.fs(12), { size: 9, mono: true, color: C.text3 }); });
          const px = gx + Math.min(rho, 0.98) * gw, py = Y(Math.min(rho, 0.98));
          s.circle(px, py, 7 * s.u, { color: heat, fill: heat, glow: 18 + 6 * Math.sin(t * 6) });
          s.pill(over ? 'OVERLOADED' : `${(1 / (1 - Math.min(rho, 0.98))).toFixed(1)}× service time`, Math.min(px, gx + gw - 50), py - s.fs(18), { color: heat, solid: over, size: 9 });
        },
      };
    },
    caption: 'Latency does not grow linearly with load. At 50% utilization a request waits about <b>2×</b> its service time, at 90% about <b>10×</b>, and past 100% the queue grows until requests are dropped. Drag the load past ~80% and watch the knee. That knee, not the CPU graph, is where one box starts to hurt.',
  },

  // ------------------------------------------------------------------------
  'ch07-vertical-vs-horizontal': {
    title: 'Scale up or scale out — and why state decides it',
    aspect: [0.56, 1.2],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'out';
      if (!s.state.sess) s.state.sess = 'mem';
      s.seg('mode', [['up', 'Scale up (bigger box)'], ['out', 'Scale out (more boxes)']], () => s.restart());
      const up = s.state.mode === 'up';
      let level = 1, n = 2, lost = 0, failing = 0;
      const servers = [];
      const mk = (i) => ({ i, x: 0, y: 0, alive: true, down: 0, flash: 0, color: ['#22d3ee', '#a78bfa', '#34d399', '#f59e0b', '#f472b6', '#60a5fa', '#facc15', '#fb7185'][i % 8] });
      if (up) servers.push(mk(0)); else for (let i = 0; i < n; i++) servers.push(mk(i));
      s.button('＋ Add capacity', (b) => {
        if (up) { if (level < 6) level++; else b.textContent = 'Largest instance reached'; }
        else if (servers.length < 8) { servers.push(mk(servers.length)); layoutServers(); }
      }, { cls: 'primary' });
      s.button('💥 Kill a server', () => {
        const alive = servers.filter((x) => x.alive);
        if (!alive.length) return;
        const v = s.pick(alive); v.alive = false; v.down = 4; v.flash = 1;
        if (!up && s.state.sess === 'mem') users.forEach((u) => { if (u.pin === v) { u.pin = null; lost++; u.lost = 1.2; } });
        if (up) failing = 4;
      }, { cls: 'danger' });
      if (!up) s.seg('sess', [['mem', 'Sessions in server memory'], ['store', 'Sessions in a shared store']], () => {});
      const users = Array.from({ length: 8 }, (_, i) => ({ i, x: 0, y: 0, pin: null, lost: 0 }));
      const lb = { x: 0, y: 0 }, store = { x: 0, y: 0 };
      const at = flow(s);
      function layoutServers() {
        const k = servers.length;
        servers.forEach((sv, i) => { [sv.x, sv.y] = up ? at(0.56, 0.42) : at(0.6, k === 1 ? 0.42 : 0.1 + (0.64 * i) / (k - 1)); });
      }
      let rr = 0;
      s.every(0.18, () => {
        const u = s.pick(users);
        const alive = servers.filter((x) => x.alive);
        if (up) {
          const sv = servers[0];
          s.spawn({ from: u, to: sv, dur: 0.6, r: 3.2 * s.u, color: sv.alive ? '#a78bfa' : '#ef4444', onDone: () => { if (!sv.alive) s.burst(sv.x, sv.y, '#ef4444', 5); } });
          return;
        }
        s.spawn({ from: u, to: lb, dur: 0.45, r: 3.2 * s.u, color: '#a78bfa', onDone: () => {
          let target;
          if (s.state.sess === 'mem') { if (!u.pin || !u.pin.alive) u.pin = alive.length ? s.pick(alive) : null; target = u.pin; }
          else target = alive.length ? alive[rr++ % alive.length] : null;
          if (!target) { s.burst(lb.x, lb.y, '#ef4444', 6); return; }
          s.spawn({ from: lb, to: target, dur: 0.45, r: 3.2 * s.u, color: s.state.sess === 'mem' ? target.color : '#a78bfa', onDone: () => { target.flash = 0.6; if (s.state.sess === 'store') s.spawn({ from: target, to: store, dur: 0.3, r: 2.2 * s.u, color: '#ef4444', trail: 0.4 }); } });
        } });
      });
      return {
        layout() {
          users.forEach((u, i) => { [u.x, u.y] = at(0.06, 0.1 + (0.64 * i) / 7); });
          [lb.x, lb.y] = at(0.27, 0.42);
          [store.x, store.y] = s.portrait ? [s.W * 0.88, s.H * 0.42] : at(0.88, 0.42);
          layoutServers();
        },
        update(dt) {
          failing = Math.max(0, failing - dt);
          servers.forEach((sv) => { sv.flash = Math.max(0, sv.flash - dt * 2); if (!sv.alive) { sv.down -= dt; if (sv.down <= 0) { sv.alive = true; } } });
          users.forEach((u) => (u.lost = Math.max(0, u.lost - dt)));
        },
        draw(c) {
          const C = s.C;
          users.forEach((u) => {
            s.user(u.x, u.y, { color: u.lost > 0 ? C.bad : !up && s.state.sess === 'mem' && u.pin ? u.pin.color : '#a78bfa', size: 0.85 });
            if (u.lost > 0) s.text('logged out!', u.x + (s.portrait ? 0 : 22 * s.u), u.y - (s.portrait ? 16 * s.u : 0), { size: 8.5, color: C.bad, weight: 700, align: s.portrait ? 'center' : 'left' });
          });
          if (!up) {
            s.box(lb.x, lb.y, 60 * s.u, 34 * s.u, { label: 'LB', color: C.blue });
            servers.forEach((sv) => s.line(lb.x, lb.y, sv.x, sv.y, { color: C.faint, curve: s.portrait ? 'v' : true }));
            if (s.state.sess === 'store') { s.cyl(store.x, store.y, 70 * s.u, 50 * s.u, { label: 'Redis', sub: 'sessions', color: C.red }); servers.forEach((sv) => s.line(sv.x, sv.y, store.x, store.y, { color: s.rgba(C.red, 0.18), dash: [2, 4] })); }
          }
          servers.forEach((sv) => {
            const big = up ? 1 + (level - 1) * 0.32 : 1;
            const w = 74 * s.u * big, h = 40 * s.u * big;
            s.box(sv.x, sv.y, w, h, { label: sv.alive ? (up ? `${2 ** (level - 1) * 4} vCPU` : `Server ${sv.i + 1}`) : 'DOWN', color: sv.alive ? (up ? C.cyan : sv.color) : C.bad, glow: sv.flash * 16, dash: sv.alive ? null : [4, 4], size: up ? 11 + level : 10.5 });
          });
          s.drawMovers();
          // metrics
          const alive = servers.filter((x) => x.alive).length;
          const cap = up ? (servers[0].alive ? level * 1000 : 0) : alive * 1000;
          const cost = up ? 100 * 2 ** (level - 1) * 1.15 ** (level - 1) : servers.length * 100;
          const mx = s.portrait ? s.W * 0.05 : s.W * 0.05, my = s.portrait ? s.H * 0.86 : s.H * 0.86;
          const cells = [['Capacity', `${(cap / 1000).toFixed(0)}k req/s`, cap ? C.text : C.bad], ['Cost', `$${Math.round(cost).toLocaleString()}/mo`, up && level > 3 ? C.warn : C.text], [up ? 'Single point of failure' : 'Sessions lost', up ? 'YES' : String(lost), up ? C.bad : lost ? C.bad : C.ok]];
          cells.forEach(([k, v, col], i) => {
            const x = mx + i * (s.W * 0.31);
            s.text(k, x, my, { size: 9.5, align: 'left', color: C.text3, mono: true });
            s.text(v, x, my + s.fs(19), { size: 16, align: 'left', weight: 700, display: true, color: col });
          });
          if (up && failing > 0) s.pill('TOTAL OUTAGE — THE ONLY BOX IS DOWN', s.W / 2, s.H * 0.08, { color: C.bad, solid: true, size: 9.5 });
          if (up && level >= 6) s.pill('CEILING: NO BIGGER MACHINE EXISTS', s.W / 2, s.H * 0.08 + (failing > 0 ? s.fs(22) : 0), { color: C.warn, size: 9.5 });
        },
      };
    },
    caption: 'Scaling <b>up</b> is easy until it isn\'t: cost grows faster than capacity, there is a ceiling, and the one box is a single point of failure. Scaling <b>out</b> is linear and survives a dead server, but only if the servers are <b>stateless</b>. Kill a server with sessions in memory and its users are logged out. Move sessions to a shared store and nobody notices.',
  },

  // ------------------------------------------------------------------------
  'ch08-load-balancing': {
    title: 'Round-robin vs least-connections vs power-of-two-choices',
    aspect: [0.56, 1.22],
    setup(s) {
      if (!s.state.algo) s.state.algo = 'rr';
      s.seg('algo', [['rr', 'Round robin'], ['random', 'Random'], ['lc', 'Least conn'], ['p2c', 'Power of 2']], () => { servers.forEach((x) => { x.q = []; x.cur = null; x.maxSeen = 0; }); });
      s.button('🐢 Make #2 slow', (b) => { servers[1].speed = servers[1].speed === 1 ? 0.33 : 1; b.textContent = servers[1].speed === 1 ? '🐢 Make #2 slow' : '⚡ Fix #2'; });
      s.button('💥 Kill #4', (b) => { const v = servers[3]; v.alive = !v.alive; v.fails = 0; v.ejected = false; b.textContent = v.alive ? '💥 Kill #4' : '♻ Revive #4'; }, { cls: 'danger' });
      s.legend([['#22d3ee', 'small request'], ['#f59e0b', 'medium'], ['#ef4444', 'heavy']]);
      const N = 5;
      const servers = Array.from({ length: N }, (_, i) => ({ i, x: 0, y: 0, q: [], cur: null, speed: 1, alive: true, ejected: false, fails: 0, probe: 0, maxSeen: 0 }));
      const lb = { x: 0, y: 0 };
      let rr = 0;
      const at = flow(s);
      const choose = () => {
        const pool = servers.filter((x) => !x.ejected);
        if (!pool.length) return null;
        const load = (x) => x.q.length + (x.cur ? 1 : 0);
        switch (s.state.algo) {
          case 'rr': return pool[rr++ % pool.length];
          case 'random': return s.pick(pool);
          case 'lc': return pool.reduce((a, b) => (load(b) < load(a) ? b : a));
          default: { const a = s.pick(pool), b = s.pick(pool); return load(a) <= load(b) ? a : b; }
        }
      };
      s.every(0.11, () => {
        const r = Math.random();
        const cost = r < 0.7 ? 0.35 : r < 0.93 ? 1.1 : 3.2;
        const color = cost < 0.5 ? '#22d3ee' : cost < 2 ? '#f59e0b' : '#ef4444';
        const tgt = choose();
        if (!tgt) return;
        s.spawn({ from: lb, to: tgt, dur: 0.35, r: (2.4 + cost) * s.u, color, trail: 0.25, onDone: () => {
          if (!tgt.alive) { tgt.fails++; s.burst(tgt.x, tgt.y, '#ef4444', 4); if (tgt.fails >= 3) tgt.ejected = true; return; }
          tgt.q.push({ cost, color });
        } });
      });
      // active health checks every 1.2s
      s.every(1.2, () => servers.forEach((x) => {
        x.probe = 1;
        if (!x.alive) { x.fails++; if (x.fails >= 2) x.ejected = true; }
        else if (x.ejected) { x.ejected = false; x.fails = 0; }
      }));
      let hist = [];
      return {
        layout() {
          [lb.x, lb.y] = s.portrait ? at(0.08, 0.5) : at(0.1, 0.42);
          servers.forEach((x, i) => { [x.x, x.y] = s.portrait ? at(0.44, 0.1 + i * 0.2) : at(0.5, 0.08 + i * 0.17); });
        },
        update(dt) {
          for (const x of servers) {
            x.probe = Math.max(0, x.probe - dt * 1.5);
            if (!x.alive) { x.q = []; x.cur = null; continue; }
            if (!x.cur && x.q.length) { x.cur = x.q.shift(); x.left = x.cur.cost; }
            if (x.cur) { x.left -= dt * x.speed * 1.1; if (x.left <= 0) x.cur = null; }
            x.maxSeen = Math.max(x.maxSeen * 0.995, x.q.length);
          }
          const loads = servers.filter((x) => x.alive).map((x) => x.q.length + (x.cur ? 1 : 0));
          const avg = loads.reduce((a, b) => a + b, 0) / Math.max(1, loads.length);
          const mx = Math.max(0, ...loads);
          hist.push({ avg, mx }); if (hist.length > 200) hist.shift();
        },
        draw(c, t) {
          const C = s.C;
          s.box(lb.x, lb.y, 70 * s.u, 44 * s.u, { label: 'Load', sub: 'balancer', color: C.blue, glow: 10 });
          const bw = 64 * s.u, bh = 30 * s.u;
          for (const x of servers) {
            s.line(lb.x, lb.y, x.x - (s.portrait ? 0 : bw / 2), x.y - (s.portrait ? bh / 2 : 0), { color: x.ejected ? s.rgba(C.bad, 0.25) : C.faint, dash: x.ejected ? [3, 5] : null, curve: s.portrait ? 'v' : true });
            if (x.probe > 0) { const k = 1 - x.probe; s.circle(lb.x + (x.x - lb.x) * k, lb.y + (x.y - lb.y) * k, 2.2 * s.u, { color: C.ok, fill: C.ok, stroke: false, alpha: x.probe }); }
          }
          s.drawMovers();
          for (const x of servers) {
            const load = x.q.length + (x.cur ? 1 : 0);
            const col = !x.alive ? C.bad : x.speed < 1 ? C.warn : load > 8 ? C.bad : load > 4 ? C.warn : C.cyan;
            s.box(x.x, x.y, bw, bh, { label: !x.alive ? (x.ejected ? 'ejected' : 'DOWN') : `#${x.i + 1}${x.speed < 1 ? ' 🐢' : ''}`, color: col, dash: x.alive ? null : [4, 3], glow: x.cur ? 8 : 0, size: 10.5 });
            // queue bar
            const qx = s.portrait ? x.x - bw / 2 : x.x + bw / 2 + 8, qy = s.portrait ? x.y + bh / 2 + 6 : x.y - 5 * s.u;
            const maxLen = s.portrait ? s.H * 0.4 : s.W * 0.3;
            const cell = Math.min(10 * s.u, maxLen / 18);
            x.q.slice(0, 18).forEach((r, k) => {
              if (s.portrait) s.rr(qx + (k % 4) * (bw / 4), qy + Math.floor(k / 4) * cell, bw / 4 - 2, cell - 2, 2);
              else s.rr(qx + k * cell, qy, cell - 2, 10 * s.u, 2);
              c.fillStyle = r.color; c.fill();
            });
            if (!s.portrait) s.text(`${load}`, x.x + bw / 2 + 8 + Math.min(18, x.q.length) * cell + 12, x.y, { size: 10, mono: true, color: col, weight: 700, align: 'left' });
          }
          // imbalance sparkline
          const gx = s.portrait ? s.W * 0.06 : s.W * 0.06, gy = s.portrait ? s.H * 0.86 : s.H * 0.83, gw = s.portrait ? s.W * 0.88 : s.W * 0.3, gh = s.fs(34);
          s.text('busiest server vs average', gx, gy - s.fs(8), { size: 9.5, align: 'left', mono: true, color: C.text3 });
          const maxV = Math.max(6, ...hist.map((h) => h.mx));
          const plot = (key, col) => { c.beginPath(); hist.forEach((h, i) => { const X = gx + (i / 199) * gw, Y = gy + gh - (h[key] / maxV) * gh; i ? c.lineTo(X, Y) : c.moveTo(X, Y); }); c.strokeStyle = col; c.lineWidth = 1.8; c.stroke(); };
          plot('avg', C.ok); plot('mx', C.bad);
          void t;
        },
      };
    },
    caption: 'Requests vary in cost, so <b>round-robin</b> and <b>random</b> spread the <i>count</i> evenly but not the <i>work</i>, and queues grow unevenly. <b>Least-connections</b> uses global knowledge. <b>Power of two choices</b> samples just two servers and picks the lighter, which gets almost the same balance with no coordination. Slow down #2 or kill #4: health checks eject it after a few failed probes.',
  },

  // ------------------------------------------------------------------------
  'ch09-reverse-proxies-and-gateways': {
    title: 'Reverse proxy → API gateway → backend-for-frontend',
    aspect: [0.56, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'gateway';
      s.seg('mode', [['proxy', 'Reverse proxy'], ['gateway', 'API gateway'], ['bff', 'BFF']], () => s.restart());
      const mode = s.state.mode;
      const at = flow(s);
      const CL = [{ id: 'web', label: 'Web', v: 0.2, color: '#a78bfa' }, { id: 'mob', label: 'Mobile', v: 0.5, color: '#22d3ee' }, { id: 'ptn', label: 'Partner', v: 0.8, color: '#f59e0b' }];
      const SV = [{ id: 'users', label: 'Users svc', v: 0.2, color: '#34d399' }, { id: 'orders', label: 'Orders svc', v: 0.5, color: '#60a5fa' }, { id: 'catalog', label: 'Catalog svc', v: 0.8, color: '#f472b6' }];
      const STAGES = mode === 'proxy' ? ['TLS', 'Cache', 'Route'] : mode === 'gateway' ? ['TLS', 'AuthN', 'Rate limit', 'Route'] : [];
      const stages = STAGES.map((name, i) => ({ name, x: 0, y: 0, hit: 0, i }));
      const bffs = mode === 'bff' ? [{ id: 'wb', label: 'Web BFF', v: 0.3, x: 0, y: 0, color: '#a78bfa', hit: 0 }, { id: 'mb', label: 'Mobile BFF', v: 0.7, x: 0, y: 0, color: '#22d3ee', hit: 0 }] : [];
      const stats = { ok: 0, r401: 0, r429: 0, hit: 0 };
      let bucket = 6;
      const floats = [];
      const reject = (x, y, txt, col) => floats.push({ x, y, txt, col, t: 0 });
      const sendThroughStages = (cl, k, onPass) => {
        if (k >= stages.length) return onPass();
        const st = stages[k];
        s.spawn({ from: k === 0 ? cl : stages[k - 1], to: st, dur: k === 0 ? 0.5 : 0.22, r: 3.6 * s.u, color: cl.color, onDone: () => {
          st.hit = 1;
          if (st.name === 'AuthN' && Math.random() < 0.1) { stats.r401++; reject(st.x, st.y, '401', '#ef4444'); return; }
          if (st.name === 'Rate limit') { if (bucket < 1) { stats.r429++; reject(st.x, st.y, '429', '#f59e0b'); return; } bucket -= 1; }
          if (st.name === 'Cache' && Math.random() < 0.45) { stats.hit++; reject(st.x, st.y, 'HIT', '#22c55e'); s.spawn({ from: st, to: cl, dur: 0.45, r: 3 * s.u, color: '#22c55e' }); return; }
          sendThroughStages(cl, k + 1, onPass);
        } });
      };
      s.every(0.24, () => {
        const cl = s.state.mode === 'gateway' && Math.random() < 0.35 ? CL[2] : s.pick(CL);
        if (mode === 'bff') {
          const b = cl.id === 'web' ? bffs[0] : cl.id === 'mob' ? bffs[1] : null;
          if (!b) { // partner goes straight through a thin gateway
            const sv = s.pick(SV);
            s.spawn({ from: cl, to: sv, dur: 0.9, r: 3.4 * s.u, color: cl.color, onDone: () => s.spawn({ from: sv, to: cl, dur: 0.6, r: 3 * s.u, color: sv.color }) });
            return;
          }
          s.spawn({ from: cl, to: b, dur: 0.5, r: 4 * s.u, color: cl.color, onDone: () => {
            b.hit = 1;
            const calls = cl.id === 'mob' ? SV : SV.slice(0, 2);
            let back = 0;
            calls.forEach((sv) => s.spawn({ from: b, to: sv, dur: 0.4, r: 2.6 * s.u, color: sv.color, onDone: () => s.spawn({ from: sv, to: b, dur: 0.35, r: 2.6 * s.u, color: sv.color, onDone: () => {
              if (++back === calls.length) { b.hit = 1; stats.ok++; s.spawn({ from: b, to: cl, dur: 0.5, r: 5.5 * s.u, color: '#22c55e', label: '1 response' }); }
            } }) }));
          } });
          return;
        }
        sendThroughStages(cl, 0, () => {
          const sv = s.pick(SV);
          s.spawn({ from: stages[stages.length - 1], to: sv, dur: 0.45, r: 3.6 * s.u, color: cl.color, onDone: () => { stats.ok++; s.spawn({ from: sv, to: cl, dur: 0.8, r: 2.6 * s.u, color: sv.color, trail: 0.12, alpha: 0.65 }); } });
        });
      });
      return {
        layout() {
          CL.forEach((cl) => { [cl.x, cl.y] = at(0.07, cl.v); });
          SV.forEach((sv) => { [sv.x, sv.y] = at(0.9, sv.v); });
          stages.forEach((st, i) => { [st.x, st.y] = at(0.32 + (i * 0.34) / Math.max(1, stages.length - 1), 0.5); });
          bffs.forEach((b) => { [b.x, b.y] = at(0.47, b.v); });
        },
        update(dt) {
          bucket = Math.min(6, bucket + dt * 3.2);
          stages.forEach((st) => (st.hit = Math.max(0, st.hit - dt * 3)));
          bffs.forEach((b) => (b.hit = Math.max(0, b.hit - dt * 2)));
          floats.forEach((f) => (f.t += dt));
          while (floats.length && floats[0].t > 1.1) floats.shift();
        },
        draw(c) {
          const C = s.C;
          if (stages.length) {
            const [x0, y0] = at(0.24, 0.5), [x1, y1] = at(0.74, 0.5);
            const w = s.portrait ? s.W * 0.4 : x1 - x0, h = s.portrait ? y1 - y0 : s.H * 0.3;
            s.box((x0 + x1) / 2, (y0 + y1) / 2, w, h, { color: mode === 'proxy' ? C.blue : C.violet, tint: 0.05, dash: [6, 5], lw: 1.2 });
            s.text(mode === 'proxy' ? 'REVERSE PROXY (nginx / Envoy)' : 'API GATEWAY', (x0 + x1) / 2, s.portrait ? y0 - s.fs(10) : y0 - h / 2 - s.fs(10), { size: 9.5, mono: true, weight: 700, color: C.text2 });
            stages.forEach((st, i) => { if (i) s.line(stages[i - 1].x, stages[i - 1].y, st.x, st.y, { color: C.faint }); });
          }
          s.drawMovers();
          CL.forEach((cl) => s.box(cl.x, cl.y, 62 * s.u, 32 * s.u, { label: cl.label, color: cl.color, size: 10.5 }));
          SV.forEach((sv) => s.box(sv.x, sv.y, (s.portrait ? 82 : 78) * s.u, 32 * s.u, { label: sv.label, color: sv.color, size: 10 }));
          stages.forEach((st) => s.box(st.x, st.y, (s.portrait ? 92 : 70) * s.u, 30 * s.u, { label: st.name, color: st.name === 'Rate limit' ? C.amber : st.name === 'AuthN' ? C.red : st.name === 'Cache' ? C.green : C.indigo, glow: st.hit * 16, size: 10.5 }));
          bffs.forEach((b) => s.box(b.x, b.y, 84 * s.u, 36 * s.u, { label: b.label, color: b.color, glow: b.hit * 18, size: 11 }));
          floats.forEach((f) => s.pill(f.txt, f.x, f.y - s.fs(16) - f.t * 26, { color: f.col, solid: true, size: 9, alpha: 1 - f.t / 1.1 }));
          // counters
          const items = mode === 'proxy' ? [['served', stats.ok, C.ok], ['cache hits', stats.hit, C.green]] : mode === 'gateway' ? [['served', stats.ok, C.ok], ['401 denied', stats.r401, C.bad], ['429 throttled', stats.r429, C.warn]] : [['aggregated responses', stats.ok, C.ok]];
          items.forEach(([k, v, col], i) => { const x = s.W * 0.05 + i * s.W * 0.3, y = s.H - s.fs(16); s.text(`${v}`, x, y - s.fs(14), { size: 16, align: 'left', weight: 700, color: col, display: true }); s.text(k, x, y, { size: 9.5, align: 'left', color: C.text3, mono: true }); });
        },
      };
    },
    caption: 'A <b>reverse proxy</b> terminates TLS, caches and routes. An <b>API gateway</b> adds API-aware policy at the edge: authentication (401) and rate limiting (429 when the partner bursts). A <b>BFF</b> gives each client its own gateway that fans out to several services and returns <i>one</i> tailored response, so a phone makes one round-trip instead of three.',
  },

  // ------------------------------------------------------------------------
  'ch10-concurrency-models': {
    title: 'Thread-per-request vs the event loop (C10k in one picture)',
    aspect: [0.56, 1.25],
    setup(s) {
      if (!s.state.model) s.state.model = 'threads';
      s.seg('model', [['threads', 'Thread per request'], ['loop', 'Event loop']], () => s.restart());
      s.slider('clients', { label: 'Concurrent clients', min: 4, max: 40, value: 16 }, () => s.restart());
      const threads = s.state.model === 'threads';
      const T = 6, IO = 1.6, CPU = 0.07;
      const N = s.state.clients;
      const reqs = Array.from({ length: N }, (_, i) => ({ i, phase: 'wait', t: 0, lane: -1, ang: (i / N) * TAU }));
      const lanes = Array.from({ length: T }, () => null);
      let cpuBusy = null; const cpuQ = []; let done = 0; const completions = [];
      const startReq = (r, tm) => { r.phase = 'cpu1'; r.t = 0; r.start = tm; };
      return {
        update(dt, tm) {
          if (threads) {
            // assign free threads in FIFO order
            for (let k = 0; k < T; k++) if (!lanes[k]) { const r = reqs.filter((x) => x.phase === 'wait').sort((a, b) => a.t - b.t)[0]; if (r) { lanes[k] = r; r.lane = k; startReq(r, tm); } }
            for (const r of reqs) {
              if (r.phase === 'wait') { r.t -= dt; continue; }
              r.t += dt;
              if (r.phase === 'cpu1' && r.t > CPU) { r.phase = 'io'; r.t = 0; }
              else if (r.phase === 'io' && r.t > IO) { r.phase = 'cpu2'; r.t = 0; }
              else if (r.phase === 'cpu2' && r.t > CPU) { lanes[r.lane] = null; r.lane = -1; r.phase = 'wait'; r.t = 0; done++; completions.push(tm); }
            }
          } else {
            for (const r of reqs) {
              if (r.phase === 'wait') { r.phase = 'ready'; cpuQ.push(r); }
              if (r.phase === 'io') { r.t += dt; if (r.t > IO) { r.phase = 'ready2'; cpuQ.push(r); } }
            }
            if (cpuBusy) { cpuBusy.t += dt; if (cpuBusy.t > CPU) { const r = cpuBusy; cpuBusy = null; if (r.phase === 'cpu1') { r.phase = 'io'; r.t = 0; } else { r.phase = 'wait'; done++; completions.push(tm); } } }
            if (!cpuBusy && cpuQ.length) { const r = cpuQ.shift(); r.phase = r.phase === 'ready' ? 'cpu1' : 'cpu2'; r.t = 0; cpuBusy = r; }
          }
          while (completions.length && completions[0] < tm - 4) completions.shift();
        },
        draw(c, tm) {
          const C = s.C, P = s.portrait;
          const thru = completions.length / 4;
          const waiting = reqs.filter((r) => r.phase === 'wait').length;
          const mem = threads ? T * 1.0 + 0.05 * N : 0.4 + N * 0.01;
          if (threads) {
            const x0 = P ? s.W * 0.22 : s.W * 0.3, x1 = P ? s.W * 0.95 : s.W * 0.95;
            const y0 = P ? s.H * 0.26 : s.H * 0.1, lh = (P ? s.H * 0.42 : s.H * 0.66) / T;
            // accept queue
            const wq = reqs.filter((r) => r.phase === 'wait');
            s.text('accept queue', P ? s.W * 0.08 : s.W * 0.04, P ? s.H * 0.07 : y0 - 4, { size: 9.5, mono: true, color: C.text3, align: 'left' });
            wq.forEach((r, k) => {
              const x = P ? s.W * 0.08 + (k % 16) * 13 * s.u + 5 : s.W * 0.06 + (k % 4) * 14 * s.u, y = P ? s.H * 0.12 + Math.floor(k / 16) * 13 * s.u : y0 + 14 + Math.floor(k / 4) * 14 * s.u;
              s.circle(x, y, 4.2 * s.u, { color: C.amber, fill: C.amber, stroke: false });
            });
            for (let k = 0; k < T; k++) {
              const y = y0 + k * lh + lh / 2;
              s.text(`thread ${k + 1}`, x0 - 8, y, { size: 9.5, mono: true, color: C.text3, align: 'right' });
              s.rr(x0, y - lh * 0.3, x1 - x0, lh * 0.6, 6); c.fillStyle = C.faint; c.fill();
              const r = lanes[k];
              if (r) {
                const total = CPU * 2 + IO;
                const prog = (r.phase === 'cpu1' ? r.t : r.phase === 'io' ? CPU + r.t : CPU + IO + r.t) / total;
                const io = r.phase === 'io';
                s.rr(x0, y - lh * 0.3, (x1 - x0) * prog, lh * 0.6, 6); c.fillStyle = io ? s.rgba(C.text3, 0.45) : C.ok; c.fill();
                s.text(io ? 'blocked on I/O… (1 MB stack, doing nothing)' : 'CPU', x0 + 10, y, { size: 9.5, align: 'left', color: io ? C.text : '#fff', weight: 600, maxW: x1 - x0 - 20 });
              } else s.text('idle', x0 + 10, y, { size: 9.5, align: 'left', color: C.text3 });
            }
          } else {
            const cx = P ? s.W / 2 : s.W * 0.42, cy = P ? s.H * 0.36 : s.H * 0.48;
            const R = Math.min(P ? s.W * 0.36 : s.H * 0.4, P ? s.H * 0.27 : s.W * 0.3);
            s.circle(cx, cy, R, { color: C.faint, fill: false, dash: [3, 6] });
            s.circle(cx, cy, R * 0.32, { color: C.pc, glow: cpuBusy ? 22 : 8, tint: 0.18, label: 'event loop', sub: '1 thread' });
            // spinning cursor
            const a = tm * 5;
            c.beginPath(); c.arc(cx, cy, R * 0.32 + 6, a, a + 1.1); c.strokeStyle = C.pc; c.lineWidth = 3; c.stroke();
            reqs.forEach((r) => {
              const ang = r.ang + tm * 0.15;
              const inCpu = r === cpuBusy;
              const ready = r.phase === 'ready' || r.phase === 'ready2';
              const rr = inCpu ? 0 : ready ? R * 0.55 : R;
              const x = cx + Math.cos(ang) * rr, y = cy + Math.sin(ang) * rr;
              if (r.phase === 'io') { c.beginPath(); c.arc(x, y, 7 * s.u, -Math.PI / 2, -Math.PI / 2 + TAU * (r.t / IO)); c.strokeStyle = s.rgba(C.cyan, 0.7); c.lineWidth = 2; c.stroke(); }
              s.circle(x, y, 3.8 * s.u, { color: inCpu ? C.ok : ready ? C.amber : C.cyan, fill: inCpu ? C.ok : ready ? C.amber : s.rgba(C.cyan, 0.25), stroke: !inCpu });
            });
            s.text('in-flight I/O (no thread held)', cx, cy + R + s.fs(16), { size: 9.5, mono: true, color: C.text3 });
          }
          // metrics
          const items = [['Throughput', `${thru.toFixed(1)} req/s`, C.text], ['Waiting for a thread', threads ? String(waiting) : '0', threads && waiting ? C.bad : C.ok], ['Memory', `${mem.toFixed(1)} MB`, threads ? C.warn : C.ok]];
          items.forEach(([k, v, col], i) => {
            const x = P ? s.W * 0.05 + i * s.W * 0.31 : s.W * 0.04, y = P ? s.H * 0.86 : s.H * 0.62 + i * s.fs(42);
            if (!threads || P || true) {
              s.text(k, x, y, { size: 9.5, align: 'left', mono: true, color: C.text3, maxW: P ? s.W * 0.3 : s.W * 0.22 });
              s.text(v, x, y + s.fs(19), { size: 16, align: 'left', weight: 700, display: true, color: col });
            }
          });
        },
      };
    },
    caption: 'Most requests spend their time <b>waiting on I/O</b>. With a thread per request, every waiting request pins a thread and its stack, so concurrency is capped by the pool and memory. An <b>event loop</b> parks waiting requests as cheap callbacks and only spends CPU when data arrives. Push the slider to 40 clients and compare the waiting line and memory.',
  },
};
