// Part III — The Edge & The Network
const TAU = Math.PI * 2;
const flow = (s) => (u, v) => (s.portrait ? [v * s.W, u * s.H] : [u * s.W, v * s.H]);

// A stylised dotted world map (continents as soft ellipses), shared by the DNS + CDN scenes.
const CONT = [
  [0.2, 0.34, 0.13, 0.15], [0.29, 0.68, 0.055, 0.15], [0.5, 0.29, 0.065, 0.085], [0.53, 0.6, 0.075, 0.16],
  [0.7, 0.33, 0.16, 0.14], [0.66, 0.5, 0.05, 0.06], [0.84, 0.73, 0.06, 0.055],
];
const inLand = (x, y) => CONT.some(([cx, cy, rx, ry]) => ((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1);
function worldMap(s, box) {
  const c = s.ctx, step = Math.max(6, box.w / 70);
  c.fillStyle = s.C.dark ? 'rgba(160,170,220,0.18)' : 'rgba(60,60,110,0.18)';
  for (let y = box.y; y < box.y + box.h; y += step) {
    for (let x = box.x; x < box.x + box.w; x += step) {
      if (inLand((x - box.x) / box.w, (y - box.y) / box.h)) { c.beginPath(); c.arc(x, y, step * 0.22, 0, TAU); c.fill(); }
    }
  }
}
function landPoint() { for (;;) { const x = 0.06 + Math.random() * 0.88, y = 0.12 + Math.random() * 0.72; if (inLand(x, y)) return [x, y]; } }
function mapBox(s) {
  const w = s.W * 0.96, h = Math.min(s.H * (s.portrait ? 0.5 : 0.78), w * 0.55);
  return { x: (s.W - w) / 2, y: s.portrait ? s.H * 0.06 : (s.H - h) / 2 - s.H * 0.04, w, h };
}
const arcPath = (lift) => (e, a, b) => { const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2 - Math.hypot(b[0] - a[0], b[1] - a[1]) * lift; const u = 1 - e; return [u * u * a[0] + 2 * u * e * mx + e * e * b[0], u * u * a[1] + 2 * u * e * my + e * e * b[1]]; };

export default {
  // ------------------------------------------------------------------------
  'ch11-dns-anycast-discovery': {
    title: 'DNS resolution, caching TTLs, and anycast failover',
    aspect: [0.56, 1.15],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'resolve';
      s.seg('mode', [['resolve', 'Recursive resolution'], ['anycast', 'Anycast routing']], () => s.restart());
      if (s.state.mode === 'resolve') {
        const at = flow(s);
        const N = { stub: { label: 'Your device', sub: 'stub resolver', color: '#a78bfa' }, res: { label: 'Recursive', sub: 'ISP / 1.1.1.1', color: '#22d3ee' }, root: { label: 'Root  .', sub: '13 anycast IPs', color: '#f59e0b' }, tld: { label: '.com TLD', sub: 'Verisign', color: '#f472b6' }, auth: { label: 'example.com', sub: 'authoritative', color: '#34d399' } };
        let ttl = 0, total = 0, log = [], busy = false, hits = 0, misses = 0;
        const TTL = 7;
        const hop = (a, b, ms, label, col, then) => s.spawn({ from: N[a], to: N[b], dur: 0.38 + ms / 140, r: 4.5 * s.u, color: col, arc: 0.12, label, onDone: () => { N[b].glow = 1; total += ms; then?.(); } });
        const query = () => {
          if (busy) return; busy = true; total = 0;
          hop('stub', 'res', 2, 'A?', '#a78bfa', () => {
            if (ttl > 0) { hits++; log.unshift(['cache HIT at resolver', 2, '#22c55e']); hop('res', 'stub', 2, '93.184…', '#22c55e', () => { busy = false; }); return; }
            misses++; log.unshift(['cache MISS → walk the hierarchy', 0, '#ef4444']);
            hop('res', 'root', 25, '.com?', '#f59e0b', () => hop('root', 'res', 25, 'ask TLD', '#f59e0b', () =>
              hop('res', 'tld', 20, 'example?', '#f472b6', () => hop('tld', 'res', 20, 'ask NS', '#f472b6', () =>
                hop('res', 'auth', 30, 'A?', '#34d399', () => hop('auth', 'res', 30, 'TTL 60s', '#34d399', () => { ttl = TTL; hop('res', 'stub', 2, '93.184…', '#22c55e', () => { busy = false; }); }))))));
          });
        };
        s.button('🔎 Resolve example.com', query, { cls: 'primary' });
        s.every(2.6, query, { now: true });
        return {
          layout() {
            const pos = s.portrait ? { stub: [0.08, 0.5], res: [0.3, 0.5], root: [0.55, 0.18], tld: [0.55, 0.5], auth: [0.55, 0.82] } : { stub: [0.08, 0.45], res: [0.36, 0.45], root: [0.78, 0.13], tld: [0.78, 0.42], auth: [0.78, 0.71] };
            for (const k in pos) { [N[k].x, N[k].y] = at(...pos[k]); N[k].glow = N[k].glow || 0; }
          },
          update(dt) { ttl = Math.max(0, ttl - dt); for (const k in N) N[k].glow = Math.max(0, N[k].glow - dt * 2); },
          draw(c) {
            const C = s.C;
            for (const k of ['root', 'tld', 'auth']) s.line(N.res.x, N.res.y, N[k].x, N[k].y, { color: C.faint, dash: [3, 5] });
            s.line(N.stub.x, N.stub.y, N.res.x, N.res.y, { color: C.faint });
            s.drawMovers();
            const bw = (s.portrait ? 98 : 104) * s.u, bh = 42 * s.u;
            for (const k in N) s.box(N[k].x, N[k].y, bw, bh, { label: N[k].label, sub: N[k].sub, color: N[k].color, glow: N[k].glow * 20, size: 11 });
            // resolver cache TTL
            const r = N.res, tw = bw;
            s.text('cache TTL', r.x, r.y + bh / 2 + s.fs(13), { size: 9, mono: true, color: C.text3 });
            s.bar(r.x - tw / 2, r.y + bh / 2 + s.fs(21), tw, s.fs(6), ttl / TTL, { color: ttl > 0 ? C.ok : C.bad });
            // stats
            const y = s.H - s.fs(34);
            s.text(`Lookup time: ${total} ms`, s.W * 0.05, y, { size: 15, weight: 700, display: true, align: 'left', color: total > 50 ? C.warn : C.ok });
            s.text(`hits ${hits} · misses ${misses}`, s.W * 0.05, y + s.fs(19), { size: 10, mono: true, align: 'left', color: C.text3 });
            if (log[0]) s.pill(log[0][0], s.W * 0.04, s.fs(16), { color: log[0][2], align: 'left', size: 9 });
          },
        };
      }
      // ---- anycast ----
      const POPS = [['SFO', 0.13, 0.36], ['IAD', 0.26, 0.37], ['GRU', 0.31, 0.67], ['FRA', 0.5, 0.29], ['JNB', 0.55, 0.72], ['BOM', 0.65, 0.47], ['SIN', 0.75, 0.56], ['SYD', 0.85, 0.73]].map(([id, x, y]) => ({ id, nx: x, ny: y, up: true, hits: 0, glow: 0 }));
      const users = Array.from({ length: 26 }, () => { const [x, y] = landPoint(); return { nx: x, ny: y }; });
      let box;
      const P = (o) => [box.x + o.nx * box.w, box.y + o.ny * box.h];
      const nearest = (u) => POPS.filter((p) => p.up).reduce((a, b) => (Math.hypot(b.nx - u.nx, b.ny - u.ny) < Math.hypot(a.nx - u.nx, a.ny - u.ny) ? b : a));
      s.button('💥 Withdraw FRA (BGP)', (b) => { const f = POPS[3]; f.up = !f.up; b.textContent = f.up ? '💥 Withdraw FRA (BGP)' : '♻ Re-announce FRA'; }, { cls: 'danger' });
      s.every(0.09, () => {
        const u = s.pick(users), p = nearest(u);
        s.spawn({ from: P(u), to: P(p), dur: 0.5 + Math.hypot(p.nx - u.nx, p.ny - u.ny) * 2.5, r: 2.6 * s.u, color: p.id === 'FRA' || !POPS[3].up && (u.nx > 0.4 && u.nx < 0.62 && u.ny < 0.45) ? '#f59e0b' : '#22d3ee', path: arcPath(0.2), onDone: () => { p.glow = 1; p.hits++; } });
      });
      return {
        layout() { box = mapBox(s); },
        update(dt) { POPS.forEach((p) => (p.glow = Math.max(0, p.glow - dt * 3))); },
        draw(c) {
          const C = s.C;
          worldMap(s, box);
          users.forEach((u) => { const [x, y] = P(u); s.circle(x, y, 2.4 * s.u, { color: C.violet, fill: C.violet, stroke: false, alpha: 0.8 }); });
          s.drawMovers();
          POPS.forEach((p) => {
            const [x, y] = P(p);
            if (p.up) { s.circle(x, y, (7 + p.glow * 4) * s.u, { color: C.cyan, glow: 10 + p.glow * 14, tint: 0.3 }); }
            else s.circle(x, y, 7 * s.u, { color: C.bad, dash: [2, 2], tint: 0.1 });
            s.text(p.id, x, y - 14 * s.u, { size: 9.5, weight: 800, mono: true, color: p.up ? C.text : C.bad });
          });
          s.text('Every PoP announces the same IP: 1.1.1.1', s.W / 2, s.portrait ? box.y + box.h + s.fs(22) : s.H - s.fs(18), { size: 11.5, weight: 650, color: C.text2 });
          if (!POPS[3].up) s.pill('FRA withdrawn → Europe re-routes to the next-nearest PoP', s.W / 2, s.portrait ? box.y + box.h + s.fs(48) : s.fs(18), { color: C.warn, size: 9 });
        },
      };
    },
    caption: '<b>Recursive resolution</b>: on a cache miss the resolver walks root → TLD → authoritative, then caches the answer for its TTL, so the next lookups cost ~2 ms instead of ~150 ms. <b>Anycast</b>: many sites announce one IP and BGP delivers each user to the nearest. Withdraw a site and traffic silently flows to the next-nearest.',
  },

  // ------------------------------------------------------------------------
  'ch12-cdn-and-edge': {
    title: 'With and without a CDN: distance is latency',
    aspect: [0.58, 0.9],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'cdn';
      s.seg('mode', [['origin', 'Origin only'], ['cdn', 'CDN edge caches']], () => s.restart());
      const cdn = s.state.mode === 'cdn';
      const ORIGIN = { nx: 0.25, ny: 0.37 };
      const POPS = [['SFO', 0.13, 0.36], ['GRU', 0.31, 0.67], ['LHR', 0.47, 0.27], ['FRA', 0.52, 0.31], ['JNB', 0.55, 0.72], ['BOM', 0.65, 0.47], ['SIN', 0.75, 0.56], ['NRT', 0.85, 0.36], ['SYD', 0.85, 0.73]].map(([id, x, y]) => ({ id, nx: x, ny: y, cache: new Set(), glow: 0 }));
      const users = Array.from({ length: 30 }, () => { const [x, y] = landPoint(); return { nx: x, ny: y }; });
      const OBJ = 12;
      let box, lat = [], originHits = [], hit = 0, miss = 0;
      const P = (o) => [box.x + o.nx * box.w, box.y + o.ny * box.h];
      const dist = (a, b) => Math.hypot(a.nx - b.nx, a.ny - b.ny);
      const ms = (d) => Math.round(8 + d * 260);
      if (cdn) s.button('🧹 Purge all caches', () => POPS.forEach((p) => p.cache.clear()), { cls: 'danger' });
      s.every(0.12, () => {
        const u = s.pick(users);
        const obj = Math.floor(Math.pow(Math.random(), 2.2) * OBJ); // popular objects dominate
        if (!cdn) {
          const d = dist(u, ORIGIN);
          originHits.push(s.t);
          s.spawn({ from: P(u), to: P(ORIGIN), dur: 0.35 + d * 2.2, r: 2.6 * s.u, color: '#a78bfa', path: arcPath(0.18), onDone: () => s.spawn({ from: P(ORIGIN), to: P(u), dur: 0.35 + d * 2.2, r: 2.6 * s.u, color: d > 0.3 ? '#ef4444' : '#f59e0b', path: arcPath(-0.18) }) });
          lat.push(ms(d) * 2); if (lat.length > 60) lat.shift();
          return;
        }
        const p = POPS.reduce((a, b) => (dist(b, u) < dist(a, u) ? b : a));
        const d1 = dist(u, p);
        s.spawn({ from: P(u), to: P(p), dur: 0.3 + d1 * 2.2, r: 2.6 * s.u, color: '#a78bfa', onDone: () => {
          p.glow = 1;
          if (p.cache.has(obj)) { hit++; lat.push(ms(d1) * 2); s.spawn({ from: P(p), to: P(u), dur: 0.3 + d1 * 2.2, r: 2.6 * s.u, color: '#22c55e' }); }
          else {
            miss++; const d2 = dist(p, ORIGIN); originHits.push(s.t);
            lat.push(ms(d1) * 2 + ms(d2) * 2);
            s.spawn({ from: P(p), to: P(ORIGIN), dur: 0.3 + d2 * 2.2, r: 2.6 * s.u, color: '#f59e0b', path: arcPath(0.2), onDone: () => s.spawn({ from: P(ORIGIN), to: P(p), dur: 0.3 + d2 * 2.2, r: 2.6 * s.u, color: '#f59e0b', path: arcPath(-0.2), onDone: () => { p.cache.add(obj); s.spawn({ from: P(p), to: P(u), dur: 0.3 + d1 * 2.2, r: 2.6 * s.u, color: '#22c55e' }); } }) });
          }
          if (lat.length > 60) lat.shift();
        } });
      });
      return {
        layout() { box = mapBox(s); },
        update(dt) { POPS.forEach((p) => (p.glow = Math.max(0, p.glow - dt * 3))); while (originHits.length && originHits[0] < s.t - 3) originHits.shift(); },
        draw(c) {
          const C = s.C;
          worldMap(s, box);
          users.forEach((u) => { const [x, y] = P(u); s.circle(x, y, 2.4 * s.u, { color: C.violet, fill: C.violet, stroke: false, alpha: 0.85 }); });
          s.drawMovers();
          if (cdn) POPS.forEach((p) => {
            const [x, y] = P(p), fill = p.cache.size / OBJ;
            s.circle(x, y, 8 * s.u, { color: C.cyan, glow: 6 + p.glow * 14, tint: 0.15 });
            c.beginPath(); c.arc(x, y, 8 * s.u, -Math.PI / 2, -Math.PI / 2 + TAU * fill); c.strokeStyle = C.ok; c.lineWidth = 3 * s.u; c.stroke();
            s.text(p.id, x, y - 15 * s.u, { size: 9, weight: 800, mono: true });
          });
          const [ox, oy] = P(ORIGIN);
          s.box(ox, oy, 58 * s.u, 30 * s.u, { label: 'Origin', color: C.pink, glow: 14 + originHits.length * 0.6, size: 10.5 });
          const avg = lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : 0;
          const y = s.portrait ? box.y + box.h + s.fs(30) : s.H - s.fs(30);
          const cells = [['Avg latency', `${Math.round(avg)} ms`, avg > 150 ? C.bad : avg > 80 ? C.warn : C.ok], ['Origin load', `${(originHits.length / 3).toFixed(1)} req/s`, cdn ? C.ok : C.bad], ['Cache hit ratio', cdn ? `${Math.round((hit / Math.max(1, hit + miss)) * 100)}%` : '—', C.text]];
          cells.forEach(([k, v, col], i) => {
            const x = s.W * 0.05 + i * s.W * 0.32;
            s.text(k, x, y, { size: 9.5, mono: true, color: C.text3, align: 'left' });
            s.text(v, x, y + s.fs(20), { size: 17, weight: 700, display: true, align: 'left', color: col });
          });
        },
      };
    },
    caption: 'Without a CDN every user pays the full round-trip to one origin, and the far side of the world pays 200 ms+. With edge caches, popular objects are served from a PoP a few milliseconds away. The ring around each PoP fills as its cache warms, and origin load falls to the trickle of misses. <b>Purge</b> to see the miss storm.',
  },

  // ------------------------------------------------------------------------
  'ch13-web-protocols': {
    title: 'Head-of-line blocking: HTTP/1.1 vs HTTP/2 vs HTTP/3',
    aspect: [0.56, 1.25],
    setup(s) {
      if (!s.state.proto) s.state.proto = 'h2';
      s.seg('proto', [['h1', 'HTTP/1.1 · 6 conns'], ['h2', 'HTTP/2 · 1 TCP conn'], ['h3', 'HTTP/3 · QUIC']], () => s.restart());
      const proto = s.state.proto;
      s.button('📉 Drop a packet', () => { pendingLoss = true; }, { cls: 'danger' });
      const RES = [['index.html', 3, '#a78bfa'], ['app.css', 2, '#22d3ee'], ['app.js', 4, '#f59e0b'], ['hero.jpg', 5, '#34d399'], ['font.woff2', 2, '#f472b6'], ['api.json', 2, '#60a5fa'], ['logo.svg', 1, '#facc15'], ['chart.js', 3, '#fb923c']];
      const res = RES.map(([name, frames, color], i) => ({ i, name, frames, color, got: 0, sent: 0, stalled: 0, lane: 0, start: null, done: null }));
      let pendingLoss = false, t0 = 0, laneStall = [0, 0, 0, 0, 0, 0], history = [], autoLoss = 0;
      const LANES = proto === 'h1' ? 6 : 1;
      const lanes = Array.from({ length: LANES }, (_, k) => ({ k, cur: null, ready: 0 }));
      let rrIdx = 0, emit = 0;
      const cli = { x: 0, y: 0 }, srv = { x: 0, y: 0 };
      const laneY = (k) => (LANES === 1 ? 0.5 : 0.12 + (k * 0.76) / (LANES - 1));
      const sendFrame = (r, lane) => {
        r.sent++;
        const lost = pendingLoss || (autoLoss <= 0 && Math.random() < 0.05);
        if (lost) { pendingLoss = false; autoLoss = 2.5; }
        const ly = laneY(lane);
        const from = () => (s.portrait ? [s.W * (0.15 + ly * 0.7), srv.y] : [srv.x, s.H * (0.08 + ly * 0.5)]);
        const to = () => (s.portrait ? [s.W * (0.15 + ly * 0.7), cli.y] : [cli.x, s.H * (0.08 + ly * 0.5)]);
        s.spawn({ from, to, dur: 0.7, r: 4 * s.u, color: lost ? '#ef4444' : r.color, trail: 0.15, ease: (e) => (lost ? Math.min(e, 0.5) : e), onDone: () => {
          if (lost) {
            // TCP (h1/h2): the whole connection waits for the retransmit. QUIC (h3): only this stream.
            if (proto === 'h3') r.stalled = 0.9; else laneStall[lane] = 0.9;
            r.sent--; return;
          }
          r.got++;
          if (r.got >= r.frames && !r.done) r.done = s.t;
        } });
      };
      return {
        layout() { [cli.x, cli.y] = s.portrait ? [s.W / 2, s.H * 0.62] : [s.W * 0.22, s.H * 0.33]; [srv.x, srv.y] = s.portrait ? [s.W / 2, s.H * 0.05] : [s.W * 0.92, s.H * 0.33]; },
        update(dt) {
          autoLoss -= dt;
          laneStall = laneStall.map((v) => Math.max(0, v - dt));
          res.forEach((r) => (r.stalled = Math.max(0, r.stalled - dt)));
          emit -= dt;
          if (emit > 0) return;
          if (proto === 'h1') {
            lanes.forEach((L) => {
              if (laneStall[L.k] > 0) return;
              if (!L.cur || L.cur.sent >= L.cur.frames) { const own = res.find((r) => r.claimed && r.lane === L.k && r.sent < r.frames); L.cur = own || res.find((r) => !r.claimed) || null; if (L.cur && !own) { L.cur.claimed = true; L.cur.lane = L.k; L.cur.start = s.t; L.ready = s.t + 0.35; } }
              if (L.cur && s.t >= L.ready && L.cur.sent < L.cur.frames) sendFrame(L.cur, L.k);
            });
            emit = 0.22;
          } else {
            if (laneStall[0] > 0) return;
            const open = res.filter((r) => r.sent < r.frames && r.stalled <= 0);
            if (open.length) { const r = open[rrIdx++ % open.length]; if (r.start == null) r.start = s.t; sendFrame(r, 0); }
            emit = 0.1;
          }
          if (res.every((r) => r.done)) {
            history.unshift(s.t - t0); history = history.slice(0, 4);
            res.forEach((r) => { r.got = 0; r.sent = 0; r.done = null; r.start = null; r.claimed = false; });
            lanes.forEach((L) => (L.cur = null));
            t0 = s.t + 0.6; emit = 0.6;
          }
        },
        draw(c) {
          const C = s.C;
          // lanes (pipes)
          for (let k = 0; k < LANES; k++) {
            const ly = laneY(k);
            const stalled = laneStall[k] > 0;
            if (s.portrait) { const x = s.W * (0.15 + ly * 0.7); s.line(x, srv.y + 20, x, cli.y - 20, { color: stalled ? C.bad : C.faint, width: LANES === 1 ? 26 * s.u : 10 * s.u, alpha: 0.6 }); }
            else { const y = s.H * (0.08 + ly * 0.5); s.line(srv.x - 30, y, cli.x + 10, y, { color: stalled ? s.rgba(C.bad, 0.6) : C.faint, width: LANES === 1 ? 26 * s.u : 10 * s.u }); }
            if (stalled) { const [x, y] = s.portrait ? [s.W * (0.15 + ly * 0.7), (srv.y + cli.y) / 2] : [(srv.x + cli.x) / 2, s.H * (0.08 + ly * 0.5)]; s.pill(proto === 'h1' ? 'conn stalled' : 'HOL BLOCKED — every stream waits', x, y - 18 * s.u, { color: C.bad, solid: true, size: 9 }); }
          }
          s.drawMovers();
          s.box(srv.x, srv.y, s.portrait ? 120 * s.u : 64 * s.u, s.portrait ? 30 * s.u : s.H * 0.58, { label: 'Server', color: C.indigo, size: 11 });
          // page assembling on the client
          const pw = s.portrait ? s.W * 0.86 : s.W * 0.2, ph = s.portrait ? s.H * 0.26 : s.H * 0.62;
          const px = s.portrait ? (s.W - pw) / 2 : s.W * 0.02, py = s.portrait ? s.H * 0.66 : (s.H - ph) / 2 - s.H * 0.05;
          s.rr(px, py, pw, ph, 10); c.fillStyle = C.panel; c.fill(); c.strokeStyle = C.line; c.lineWidth = 1; c.stroke();
          const rh = (ph - 16) / res.length;
          res.forEach((r, i) => {
            const y = py + 8 + i * rh;
            s.text(r.name, px + 8, y + rh / 2, { size: 9.5, mono: true, align: 'left', color: r.done ? C.text : C.text2, maxW: pw * 0.5 });
            s.bar(px + pw * 0.55, y + rh * 0.3, pw * 0.4, rh * 0.4, r.got / r.frames, { color: r.stalled > 0 ? C.bad : r.color });
          });
          const t = res.some((r) => r.got) ? s.t - t0 : 0;
          const hy = s.portrait ? s.H - s.fs(14) : py + ph + s.fs(22);
          s.text(`page load: ${Math.max(0, t).toFixed(1)}s`, px, hy, { size: 12, weight: 700, align: 'left', display: true });
          if (history.length) s.text('last: ' + history.map((h) => h.toFixed(1) + 's').join(' · '), s.portrait ? s.W - 10 : px, s.portrait ? hy : hy + s.fs(16), { size: 9.5, mono: true, align: s.portrait ? 'right' : 'left', color: C.text3 });
        },
      };
    },
    caption: '<b>HTTP/1.1</b> needs a connection per in-flight request, so browsers open ~6 and queue the rest. <b>HTTP/2</b> multiplexes every stream over one TCP connection, but one lost packet stalls them all because TCP delivers in order. That is head-of-line blocking. <b>HTTP/3</b> runs streams over QUIC, where a loss only stalls the stream it belongs to. Drop a packet in each mode.',
  },

  // ------------------------------------------------------------------------
  'ch14-tls-and-connections': {
    title: 'Handshake round-trips: what you pay before the first byte',
    aspect: [0.62, 1.4],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'tls13';
      s.seg('mode', [['tls12', 'TCP + TLS 1.2'], ['tls13', 'TCP + TLS 1.3'], ['zero', 'TLS 1.3 0-RTT'], ['quic', 'QUIC (HTTP/3)']], () => s.restart());
      const M = {
        tls12: [['SYN', 'c', '#64748b'], ['SYN-ACK', 's', '#64748b'], ['ACK + ClientHello', 'c', '#94a3b8'], ['ServerHello, Cert, Done', 's', '#94a3b8'], ['KeyExchange, Finished', 'c', '#a78bfa'], ['Finished', 's', '#a78bfa'], ['GET /', 'c', '#22d3ee'], ['200 OK  ← first byte', 's', '#22c55e']],
        tls13: [['SYN', 'c', '#64748b'], ['SYN-ACK', 's', '#64748b'], ['ACK + ClientHello (key share)', 'c', '#a78bfa'], ['ServerHello, Cert, Finished', 's', '#a78bfa'], ['Finished + GET /', 'c', '#22d3ee'], ['200 OK  ← first byte', 's', '#22c55e']],
        zero: [['SYN', 'c', '#64748b'], ['SYN-ACK', 's', '#64748b'], ['ClientHello + PSK + GET / (early data)', 'c', '#f59e0b'], ['ServerHello… + 200 OK  ← first byte', 's', '#22c55e']],
        quic: [['Initial: ClientHello (QUIC + TLS 1.3)', 'c', '#a78bfa'], ['Handshake: ServerHello, Cert, Finished', 's', '#a78bfa'], ['Finished + GET /', 'c', '#22d3ee'], ['200 OK  ← first byte', 's', '#22c55e']],
      }[s.state.mode];
      const RTT = 100;
      const msgs = M.map(([label, dir, color], i) => ({ label, dir, color, i, t: -1 }));
      let k = 0, done = false, elapsed = 0;
      const STEP = 0.95;
      s.every(STEP, () => { if (k < msgs.length) { msgs[k].t = 0; k++; } else if (!done) { done = true; s.after(2.5, () => s.restart()); } }, { now: true });
      return {
        update(dt) { msgs.forEach((m) => { if (m.t >= 0) m.t = Math.min(1, m.t + dt / STEP); }); const last = msgs[Math.min(k, msgs.length) - 1]; elapsed = k ? ((k - 1) + (last ? last.t : 0)) * RTT / 2 : 0; },
        draw(c) {
          const C = s.C;
          const xl = s.W * (s.portrait ? 0.14 : 0.2), xr = s.W * (s.portrait ? 0.86 : 0.8);
          const y0 = s.H * 0.13, y1 = s.H * 0.86;
          const stepH = (y1 - y0) / 9;
          s.box(xl, y0 - s.fs(22), 76 * s.u, 30 * s.u, { label: 'Client', color: C.violet, size: 11 });
          s.box(xr, y0 - s.fs(22), 76 * s.u, 30 * s.u, { label: 'Server', color: C.indigo, size: 11 });
          s.line(xl, y0, xl, y1, { color: C.line, dash: [4, 5] }); s.line(xr, y0, xr, y1, { color: C.line, dash: [4, 5] });
          // RTT ticks on the left
          for (let r = 0; r <= 4; r++) { const y = y0 + r * stepH * 2; if (y > y1) break; s.text(`${r * RTT} ms`, xl - 10, y, { size: 9, mono: true, color: C.text3, align: 'right' }); s.line(xl - 6, y, xl, y, { color: C.text3 }); }
          msgs.forEach((m) => {
            if (m.t < 0) return;
            const ya = y0 + m.i * stepH, yb = ya + stepH;
            const [xa, xb] = m.dir === 'c' ? [xl, xr] : [xr, xl];
            const e = s.ease.io(m.t);
            const x = xa + (xb - xa) * e, y = ya + (yb - ya) * e;
            s.line(xa, ya, x, y, { color: m.color, width: 2.2, arrow: m.t >= 1, head: 9 });
            s.circle(x, y, 4 * s.u, { color: m.color, fill: m.color, glow: 12, stroke: false });
            const lx = (xa + xb) / 2, ly = (ya + yb) / 2 - s.fs(9);
            s.text(m.label, lx, ly, { size: s.portrait ? 9.5 : 11, weight: 650, color: m.label.includes('first byte') ? C.ok : C.text, alpha: Math.min(1, m.t * 2), maxW: xr - xl - 10 });
          });
          const rtts = (msgs.length) / 2;
          s.text(`Time to first byte: ${Math.round(elapsed)} ms`, s.W / 2, s.H - s.fs(18), { size: 15, weight: 700, display: true, color: done ? C.ok : C.text });
          s.text(`${rtts} round-trip${rtts > 1 ? 's' : ''} at ${RTT} ms RTT`, s.W / 2, s.H - s.fs(2), { size: 9.5, mono: true, color: C.text3 });
        },
      };
    },
    caption: 'Every handshake is paid in <b>round-trips</b>, and round-trips are where distance hurts. TCP + TLS 1.2 costs 3 RTTs before your first byte. TLS 1.3 needs 2. Resumed sessions can send early data in the first flight. QUIC folds transport and crypto into a single round-trip. This is why connection reuse and pooling matter so much.',
  },
};
