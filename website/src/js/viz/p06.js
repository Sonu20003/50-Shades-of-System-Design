// Part VI — Scaling the Data Tier
const TAU = Math.PI * 2;

// small deterministic hash for keys (FNV-1a → [0,1))
const h01 = (str) => { let h = 2166136261; for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return ((h >>> 0) % 100000) / 100000; };

export default {
  // ------------------------------------------------------------------------
  'ch26-replication': {
    title: 'Leader–follower replication: lag, stale reads and failover',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'async';
      s.seg('mode', [['async', 'Async'], ['semi', 'Semi-sync (1 ack)'], ['sync', 'Sync (all acks)']], () => s.restart());
      s.slider('lag', { label: 'Replication delay', min: 2, max: 20, value: 8, fmt: (v) => `${v * 25} ms` });
      s.button('💥 Kill the leader', () => killLeader(), { cls: 'danger' });
      const mode = s.state.mode;
      const nodes = [0, 1, 2].map((i) => ({ i, name: ['db-1', 'db-2', 'db-3'][i], v: 0, up: true, role: i === 0 ? 'leader' : 'follower', x: 0, y: 0, tx: 0, ty: 0, glow: 0 }));
      const client = { x: 0, y: 0 }, reader = { x: 0, y: 0 };
      let lost = 0, failing = 0, lastRead = null, writeLat = [], msg = '';
      const leader = () => nodes.find((n) => n.role === 'leader' && n.up);
      const followers = () => nodes.filter((n) => n.role === 'follower' && n.up);
      s.every(0.9, () => {
        const L = leader(); if (!L) return;
        const t0 = s.t;
        s.spawn({ from: client, to: L, dur: 0.3, r: 4 * s.u, color: '#a78bfa', label: 'write', onDone: () => {
          if (!L.up) return;
          L.v++; L.glow = 1; const v = L.v;
          const fs = followers(); let acks = 0;
          const need = mode === 'async' ? 0 : mode === 'semi' ? Math.min(1, fs.length) : fs.length;
          const ack = () => { writeLat.push(s.t - t0 + 0.3); if (writeLat.length > 12) writeLat.shift(); s.spawn({ from: L, to: client, dur: 0.3, r: 3 * s.u, color: '#22c55e' }); };
          if (need === 0) ack();
          fs.forEach((f) => s.spawn({ from: L, to: f, dur: (s.state.lag / 10) * (f.i === 2 ? 1.5 : 1), r: 3 * s.u, color: '#22d3ee', onDone: () => {
            if (!f.up) return;
            f.v = Math.max(f.v, v); f.glow = 1;
            if (need) { acks++; if (acks === need) ack(); }
          } }));
        } });
      });
      s.every(0.75, () => {
        const fs = followers(); if (!fs.length) return;
        const f = s.pick(fs);
        s.spawn({ from: reader, to: f, dur: 0.3, r: 3 * s.u, color: '#f472b6', onDone: () => { const L = leader(); lastRead = { node: f.name, v: f.v, lv: L ? L.v : f.v, t: 2 }; s.spawn({ from: f, to: reader, dur: 0.3, r: 3 * s.u, color: lastRead.v < lastRead.lv ? '#f59e0b' : '#22c55e' }); } });
      });
      function killLeader() {
        const L = leader(); if (!L) return;
        L.up = false; failing = 1; msg = 'Leader down — writes fail until a follower is promoted…';
        s.after(1.3, () => {
          const fs = followers(); if (!fs.length) return;
          const best = fs.reduce((a, b) => (b.v > a.v ? b : a));
          const gap = L.v - best.v; lost += gap;
          best.role = 'leader'; L.role = 'follower';
          msg = gap ? `Promoted ${best.name}. ${gap} acknowledged write(s) never reached it — LOST.` : `Promoted ${best.name}. No data lost.`;
          failing = 0; place();
          s.after(3, () => { L.up = true; L.v = best.v; msg = `${L.name} rejoins as a follower (diverged writes discarded).`; });
        });
      }
      function place() {
        const P = s.portrait;
        let k = 0;
        nodes.forEach((n) => {
          if (n.role === 'leader') { n.tx = s.W * 0.5; n.ty = P ? s.H * 0.26 : s.H * 0.24; }
          else { n.tx = s.W * (k++ ? 0.75 : 0.25); n.ty = P ? s.H * 0.52 : s.H * 0.62; }
        });
      }
      return {
        layout() { place(); nodes.forEach((n) => { n.x = n.tx; n.y = n.ty; }); [client.x, client.y] = s.portrait ? [s.W * 0.18, s.H * 0.07] : [s.W * 0.1, s.H * 0.18]; [reader.x, reader.y] = s.portrait ? [s.W * 0.82, s.H * 0.07] : [s.W * 0.9, s.H * 0.86]; },
        update(dt) { nodes.forEach((n) => { n.x += (n.tx - n.x) * (1 - Math.exp(-dt * 4)); n.y += (n.ty - n.y) * (1 - Math.exp(-dt * 4)); n.glow = Math.max(0, n.glow - dt * 2); }); if (lastRead) lastRead.t -= dt; },
        draw(c) {
          const C = s.C;
          const L = leader();
          nodes.forEach((n) => { if (L && n !== L) s.line(L.x, L.y, n.x, n.y, { color: C.faint, dash: [4, 4], flow: 20 }); });
          s.drawMovers();
          s.box(client.x, client.y, 64 * s.u, 30 * s.u, { label: 'Writer', color: C.violet, size: 10.5 });
          s.box(reader.x, reader.y, 64 * s.u, 30 * s.u, { label: 'Reader', color: C.pink, size: 10.5 });
          nodes.forEach((n) => {
            const isL = n.role === 'leader';
            const lagBy = L && !isL ? L.v - n.v : 0;
            s.cyl(n.x, n.y, 98 * s.u, 62 * s.u, { label: n.up ? `${n.name} · v${n.v}` : `${n.name} · DOWN`, sub: isL ? 'LEADER (writes)' : lagBy ? `follower · ${lagBy} behind` : 'follower · caught up', color: !n.up ? C.bad : isL ? C.amber : lagBy ? C.warn : C.green, glow: n.glow * 16 + (isL ? 8 : 0), size: 11 });
          });
          const avgW = writeLat.length ? (writeLat.reduce((a, b) => a + b, 0) / writeLat.length) * 1000 / 3 : 0;
          const y = s.H - s.fs(36);
          s.text(`write latency ≈ ${Math.round(avgW)} ms`, s.W * 0.04, y, { size: 13, weight: 700, align: 'left', display: true, color: mode === 'async' ? C.ok : C.warn });
          if (lastRead && lastRead.t > 0) s.text(`read from ${lastRead.node}: v${lastRead.v}${lastRead.v < lastRead.lv ? ` — STALE (leader at v${lastRead.lv})` : ' — fresh'}`, s.W * 0.04, y + s.fs(19), { size: 10.5, mono: true, align: 'left', color: lastRead.v < lastRead.lv ? C.warn : C.ok });
          if (msg) s.text(msg, s.W / 2, s.portrait ? s.H * 0.72 : s.H * 0.42, { size: 10.5, weight: 650, color: failing ? C.bad : lost ? C.warn : C.ok, maxW: s.W * 0.9 });
          if (lost) s.pill(`${lost} write(s) lost in failover`, s.W * 0.96 - 76, y, { color: C.bad, solid: true, size: 9 });
        },
      };
    },
    caption: 'The leader takes every write and streams its log to followers. <b>Async</b> keeps writes fast, but followers lag, so reads from them can be <b>stale</b>, and a failover loses whatever had not replicated yet. <b>Sync</b> loses nothing, but every write waits for the slowest replica. <b>Semi-sync</b> is the usual compromise. Raise the delay, then kill the leader in each mode.',
  },

  // ------------------------------------------------------------------------
  'ch27-partitioning-and-sharding': {
    title: 'Range vs hash partitioning: hot shards and scatter-gather',
    aspect: [0.56, 1.25],
    setup(s) {
      if (!s.state.part) s.state.part = 'range';
      s.seg('part', [['range', 'Range (by order id)'], ['hash', 'Hash (by order id)']], () => s.restart());
      s.button('🔍 Query: last 50 orders', () => query(), { cls: 'primary' });
      const range = s.state.part === 'range';
      const shards = [0, 1, 2, 3].map((i) => ({ i, x: 0, y: 0, load: 0, hits: 0, keys: [], glow: 0 }));
      const router = { x: 0, y: 0 };
      let id = 1000, qmsg = '';
      // ids are time-ordered: under range partitioning every new id falls in the newest range
      const owner = (k) => (range ? 3 : Math.floor(h01('o' + k) * 4));
      s.every(0.12, () => {
        id++;
        const sh = shards[owner(id)];
        s.spawn({ from: router, to: sh, dur: 0.4, r: 3 * s.u, color: '#a78bfa', onDone: () => { sh.hits++; sh.keys.push(id); if (sh.keys.length > 40) sh.keys.shift(); sh.glow = 0.6; } });
      });
      s.every(0.5, () => shards.forEach((sh) => { sh.load = sh.load * 0.4 + sh.hits * 0.6; sh.hits = 0; }));
      function query() {
        const targets = range ? [shards[3]] : shards;
        qmsg = range ? 'one shard owns the range → 1 query' : 'ids are scattered → fan out to ALL shards, merge, sort';
        targets.forEach((sh) => s.spawn({ from: router, to: sh, dur: 0.45, r: 5 * s.u, color: '#f59e0b', label: 'scan', onDone: () => s.spawn({ from: sh, to: router, dur: 0.45, r: 5 * s.u, color: '#22c55e' }) }));
      }
      s.every(4.5, query);
      return {
        layout() {
          [router.x, router.y] = s.portrait ? [s.W / 2, s.H * 0.08] : [s.W * 0.1, s.H * 0.42];
          shards.forEach((sh, i) => { [sh.x, sh.y] = s.portrait ? [s.W * (0.14 + i * 0.24), s.H * 0.5] : [s.W * 0.6, s.H * (0.12 + i * 0.22)]; });
        },
        update(dt) { shards.forEach((sh) => (sh.glow = Math.max(0, sh.glow - dt * 2))); },
        draw(c) {
          const C = s.C;
          shards.forEach((sh) => s.line(router.x, router.y, sh.x, sh.y, { color: C.faint, curve: s.portrait ? 'v' : true }));
          s.drawMovers();
          s.box(router.x, router.y, 84 * s.u, 40 * s.u, { label: 'Router', sub: range ? 'id → range' : 'hash(id) mod 4', color: C.violet, size: 11 });
          const labels = range ? ['ids 1000–1399', '1400–1799', '1800–2199', '2200+ (newest)'] : ['hash 0–¼', '¼–½', '½–¾', '¾–1'];
          shards.forEach((sh, i) => {
            const f = Math.min(1, sh.load / 8), col = f > 0.65 ? C.bad : f > 0.4 ? C.warn : C.ok;
            const w = (s.portrait ? 76 : 110) * s.u;
            s.cyl(sh.x, sh.y, w, 58 * s.u, { label: `shard ${i + 1}`, sub: labels[i], color: col, glow: sh.glow * 14 + f * 18, level: f, levelColor: col, size: 11 });
            if (!s.portrait) sh.keys.slice(-5).forEach((k, j) => s.text(k, sh.x + w / 2 + 10 + j * 34, sh.y, { size: 9, mono: true, color: C.text3, align: 'left' }));
          });
          s.text(range ? 'Sequential ids → every new write hits the last shard (HOT)' : 'Writes spread evenly — but range queries must ask everyone', s.W / 2, s.H - s.fs(34), { size: 11, weight: 650, color: range ? C.warn : C.ok, maxW: s.W * 0.94 });
          if (qmsg) s.text(qmsg, s.W / 2, s.H - s.fs(14), { size: 10, mono: true, color: C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'Partitioning splits data across shards, and the <b>shard key</b> decides everything. <b>Range</b> partitioning keeps nearby keys together, so range scans hit one shard, but monotonically increasing keys (ids, timestamps) send every new write to the last shard. <b>Hash</b> partitioning spreads writes evenly, but a range query becomes a scatter-gather across all shards.',
  },

  // ------------------------------------------------------------------------
  'ch28-consistent-hashing': {
    title: 'The hash ring: add a node, move only ~1/N of the keys',
    aspect: [0.6, 1.25],
    setup(s) {
      if (!s.state.algo) s.state.algo = 'ring';
      if (!s.state.v) s.state.v = 1;
      s.seg('algo', [['ring', 'Consistent hashing'], ['mod', 'hash mod N']], () => s.restart());
      s.seg('v', [[1, '1 token / node'], [8, '8 virtual nodes']], () => recompute(true));
      const COLORS = ['#a78bfa', '#22d3ee', '#f59e0b', '#34d399', '#f472b6', '#60a5fa', '#facc15'];
      let names = ['A', 'B', 'C', 'D'];
      const keys = Array.from({ length: 48 }, (_, i) => ({ k: `user:${i * 37 + 11}`, p: h01(`user:${i * 37 + 11}`), owner: null, flash: 0, x: 0, y: 0 }));
      let tokens = [], moved = 0, lastMoved = 0;
      s.button('＋ Add node', () => { if (names.length < 7) { names.push('ABCDEFG'[names.length]); recompute(); } }, { cls: 'primary' });
      s.button('− Remove node', () => { if (names.length > 2) { names.splice(s.randi(0, names.length - 1), 1); recompute(); } });
      const ring = s.state.algo === 'ring';
      function recompute(silent) {
        tokens = [];
        names.forEach((n) => { for (let v = 0; v < s.state.v; v++) tokens.push({ n, p: h01(`${n}#${v}#node`) }); });
        tokens.sort((a, b) => a.p - b.p);
        moved = 0;
        keys.forEach((key) => {
          let o;
          if (ring) { const t = tokens.find((tk) => tk.p >= key.p) || tokens[0]; o = t.n; }
          else o = names[Math.floor(key.p * 1e5) % names.length];
          if (key.owner && key.owner !== o) { moved++; if (!silent) key.flash = 1.4; }
          key.owner = o;
        });
        if (!silent) lastMoved = moved;
      }
      recompute(true);
      return {
        update(dt) { keys.forEach((k) => (k.flash = Math.max(0, k.flash - dt))); },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const col = (n) => COLORS['ABCDEFG'.indexOf(n)];
          if (ring) {
            const cx = P ? s.W / 2 : s.W * 0.36, cy = P ? s.H * 0.36 : s.H * 0.5, R = Math.min(P ? s.W * 0.36 : s.H * 0.38, P ? s.H * 0.3 : s.W * 0.3);
            // arcs coloured by owning node
            tokens.forEach((tk, i) => {
              const prev = tokens[(i - 1 + tokens.length) % tokens.length];
              let a0 = prev.p * TAU - Math.PI / 2, a1 = tk.p * TAU - Math.PI / 2;
              if (a1 <= a0) a1 += TAU;
              c.beginPath(); c.arc(cx, cy, R, a0, a1); c.strokeStyle = s.rgba(col(tk.n), 0.55); c.lineWidth = 10 * s.u; c.stroke();
            });
            keys.forEach((k) => {
              const a = k.p * TAU - Math.PI / 2, r = R - 20 * s.u;
              const x = cx + Math.cos(a) * r, y = cy + Math.sin(a) * r;
              s.circle(x, y, (3.2 + k.flash * 3) * s.u, { color: col(k.owner), fill: col(k.owner), stroke: false, glow: k.flash * 16 });
              if (k.flash > 0) s.line(x, y, cx + Math.cos(a) * (R - 6), cy + Math.sin(a) * (R - 6), { color: col(k.owner), alpha: k.flash });
            });
            tokens.forEach((tk) => {
              const a = tk.p * TAU - Math.PI / 2;
              const x = cx + Math.cos(a) * (R + 14 * s.u), y = cy + Math.sin(a) * (R + 14 * s.u);
              if (s.state.v === 1) s.circle(x, y, 11 * s.u, { color: col(tk.n), fill: s.rgba(col(tk.n), 0.25), label: tk.n, size: 10, glow: 8 });
              else s.circle(x, y, 4 * s.u, { color: col(tk.n), fill: col(tk.n), stroke: false });
            });
            s.text('keys walk clockwise to the next node', cx, cy, { size: 9.5, mono: true, color: C.text3, maxW: R * 1.4 });
            // rotating sweep for flair
            const a = t * 0.5;
            s.line(cx, cy, cx + Math.cos(a) * R * 0.5, cy + Math.sin(a) * R * 0.5, { color: s.rgba(C.pc, 0.25) });
          } else {
            const n = names.length, gx = s.W * 0.05, gw = P ? s.W * 0.9 : s.W * 0.6, gy = s.H * 0.12, gh = P ? s.H * 0.48 : s.H * 0.7;
            const bw = gw / n;
            names.forEach((nm, i) => { s.rr(gx + i * bw + 3, gy, bw - 6, gh, 10); c.fillStyle = s.rgba(col(nm), 0.08); c.fill(); c.strokeStyle = s.rgba(col(nm), 0.5); c.stroke(); s.text(`node ${nm}`, gx + i * bw + bw / 2, gy - s.fs(9), { size: 10, weight: 700, color: col(nm) }); });
            const per = {}; names.forEach((nm) => (per[nm] = 0));
            keys.forEach((k) => {
              const i = names.indexOf(k.owner), j = per[k.owner]++;
              const tx = gx + i * bw + 12 + (j % 3) * ((bw - 24) / 3) + (bw - 24) / 6, ty = gy + 16 + Math.floor(j / 3) * 15 * s.u;
              k.x = k.x ? k.x + (tx - k.x) * 0.12 : tx; k.y = k.y ? k.y + (ty - k.y) * 0.12 : ty;
              s.circle(k.x, k.y, (3.2 + k.flash * 3) * s.u, { color: col(k.owner), fill: col(k.owner), stroke: false, glow: k.flash * 16 });
            });
          }
          // load distribution
          const lx = P ? s.W * 0.06 : s.W * 0.7, ly = P ? s.H * 0.74 : s.H * 0.14, lw = P ? s.W * 0.88 : s.W * 0.27;
          s.text('keys per node', lx, ly - s.fs(8), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          const counts = names.map((nm) => keys.filter((k) => k.owner === nm).length);
          const mx = Math.max(...counts);
          names.forEach((nm, i) => {
            const y = ly + i * s.fs(P ? 14 : 22);
            s.text(nm, lx, y + 4, { size: 10, weight: 700, color: col(nm), align: 'left' });
            s.bar(lx + 16, y - 2, lw - 46, s.fs(P ? 8 : 11), counts[i] / Math.max(mx, 1), { color: col(nm) });
            s.text(String(counts[i]), lx + lw, y + 4, { size: 9.5, mono: true, align: 'right', color: C.text2 });
          });
          const y2 = P ? s.H - s.fs(14) : s.H * 0.86;
          s.text(`last change moved ${lastMoved}/${keys.length} keys (${Math.round((lastMoved / keys.length) * 100)}%)`, P ? s.W / 2 : lx, y2, { size: 12, weight: 700, align: P ? 'center' : 'left', color: lastMoved > keys.length * 0.4 ? C.bad : C.ok });
        },
      };
    },
    caption: 'With <b>hash mod N</b>, adding one node changes N, so almost every key moves and your cache is cold. On a <b>hash ring</b> each key belongs to the next node clockwise, so adding or removing a node only moves the keys in one arc, about 1/N. With one token per node the arcs are uneven. <b>Virtual nodes</b> scatter many tokens per node so load evens out.',
  },

  // ------------------------------------------------------------------------
  'ch29-polyglot-and-federation': {
    title: 'One shared database vs the right store per job',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'fed';
      s.seg('mode', [['shared', 'Shared database'], ['fed', 'Polyglot / federated']], () => s.restart());
      const fed = s.state.mode === 'fed';
      const SV = [['Users', '#a78bfa', 'Postgres', '#10b981'], ['Sessions', '#22d3ee', 'Redis', '#ef4444'], ['Search', '#f59e0b', 'Elasticsearch', '#f59e0b'], ['Feed', '#f472b6', 'Cassandra', '#3b82f6'], ['Analytics', '#60a5fa', 'Warehouse', '#14b8a6'], ['Media', '#facc15', 'Object store', '#84cc16']];
      const svcs = SV.map(([name, color, store, scol], i) => ({ i, name, color, store, scol, x: 0, y: 0, sx: 0, sy: 0, glow: 0 }));
      const shared = { x: 0, y: 0, load: 0 };
      let hits = 0, lockWait = 0;
      s.every(0.08, () => {
        const sv = s.pick(svcs);
        if (fed) s.spawn({ from: sv, to: () => [sv.sx, sv.sy], dur: 0.35, r: 2.8 * s.u, color: sv.color, onDone: () => (sv.glow = 1) });
        else s.spawn({ from: sv, to: shared, dur: 0.45, r: 2.8 * s.u, color: sv.color, onDone: () => { hits++; } });
      });
      if (fed) s.every(1.2, () => { const a = svcs[0]; [2, 3, 4].forEach((k) => s.spawn({ from: () => [a.sx, a.sy], to: () => [svcs[k].sx, svcs[k].sy], dur: 0.9, r: 2.5 * s.u, color: '#94a3b8', label: k === 2 ? 'CDC/events' : '', arc: 0.2 })); });
      s.every(0.5, () => { shared.load = shared.load * 0.5 + hits * 0.5; hits = 0; lockWait = Math.max(0, shared.load - 9); });
      return {
        layout() {
          const P = s.portrait, n = svcs.length;
          svcs.forEach((sv, i) => {
            if (P) { sv.x = s.W * (0.1 + (i % 3) * 0.4); sv.y = s.H * (0.08 + Math.floor(i / 3) * 0.12); sv.x = s.W * (0.17 + (i % 3) * 0.33); sv.sx = sv.x; sv.sy = s.H * (0.5 + Math.floor(i / 3) * 0.14); }
            else { sv.x = s.W * 0.1; sv.y = s.H * (0.08 + (i * 0.84) / (n - 1)); sv.sx = s.W * 0.72; sv.sy = sv.y; }
          });
          [shared.x, shared.y] = s.portrait ? [s.W / 2, s.H * 0.6] : [s.W * 0.66, s.H * 0.5];
        },
        update(dt) { svcs.forEach((sv) => (sv.glow = Math.max(0, sv.glow - dt * 3))); },
        draw(c) {
          const C = s.C;
          if (!fed) svcs.forEach((sv) => s.line(sv.x, sv.y, shared.x, shared.y, { color: C.faint, curve: s.portrait ? 'v' : true }));
          else svcs.forEach((sv) => s.line(sv.x, sv.y, sv.sx, sv.sy, { color: C.faint }));
          s.drawMovers();
          svcs.forEach((sv) => s.box(sv.x, sv.y, (s.portrait ? 92 : 96) * s.u, 30 * s.u, { label: `${sv.name} svc`, color: sv.color, size: 10.5 }));
          if (fed) svcs.forEach((sv) => s.cyl(sv.sx, sv.sy, (s.portrait ? 96 : 116) * s.u, 40 * s.u, { label: sv.store, color: sv.scol, glow: sv.glow * 14, size: 10.5 }));
          else {
            const f = Math.min(1, shared.load / 14), col = f > 0.7 ? C.bad : f > 0.45 ? C.warn : C.ok;
            s.cyl(shared.x, shared.y, (s.portrait ? 200 : 170) * s.u, 120 * s.u, { label: 'ONE big database', sub: `${Math.round(shared.load * 2)} q/s · ${lockWait > 0 ? 'lock contention!' : 'shared schema'}`, color: col, glow: f * 26, level: f, levelColor: col, size: 13 });
          }
          s.text(fed ? 'Each store fits its access pattern · consistency across stores now flows through events' : 'Every team shares one schema: coupled deploys, one hot spot, one blast radius', s.W / 2, s.H - s.fs(14), { size: 10.5, weight: 600, color: fed ? C.ok : C.warn, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'A shared database couples every team: schema changes need everyone\'s sign-off, one bad query hurts all services, and the database becomes the scaling ceiling. <b>Federation</b> gives each service its own store, and <b>polyglot persistence</b> picks the right engine for each: Redis for sessions, a search engine for search, a warehouse for analytics. The cost: no cross-store transactions, so data syncs through events and CDC.',
  },

  // ------------------------------------------------------------------------
  'ch30-cdc-and-outbox': {
    title: 'The dual-write problem, and how the outbox fixes it',
    aspect: [0.6, 1.1],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'dual';
      s.seg('mode', [['dual', 'Dual write: DB then Kafka'], ['outbox', 'Transactional outbox + CDC']], () => s.restart());
      const dual = s.state.mode === 'dual';
      let crashNext = false;
      s.button('💥 Crash after the DB commit', () => { crashNext = true; }, { cls: 'danger' });
      const N = { app: { label: 'Order service' }, db: { label: 'Database' }, relay: { label: 'CDC / relay' }, kafka: { label: 'Kafka' }, search: { label: 'Search index' }, email: { label: 'Email' } };
      const dbRows = [], outbox = [], log = [], idx = [], mails = [];
      let id = 100, appDown = 0, relayDown = 0, note = '';
      const lostIds = [];
      const at = (u, v) => (s.portrait ? [s.W * v, s.H * u] : [s.W * u, s.H * v]);
      s.every(1.6, () => {
        if (appDown > 0) return;
        const k = ++id;
        s.spawn({ from: N.app, to: N.db, dur: 0.5, r: 4 * s.u, color: '#a78bfa', label: dual ? `INSERT #${k}` : `TX: #${k} + outbox`, onDone: () => {
          dbRows.push(k); if (!dual) outbox.push({ k, sent: false });
          if (dual) {
            if (crashNext) { crashNext = false; appDown = 2; lostIds.push(k); note = `Crashed before publishing #${k} → DB has it, Kafka never will`; return; }
            s.spawn({ from: N.app, to: N.kafka, dur: 0.6, r: 4 * s.u, color: '#f59e0b', label: `publish #${k}`, onDone: () => deliver(k) });
          } else if (crashNext) { crashNext = false; relayDown = 2; note = `Crash! But #${k} is safely in the outbox table → relay will publish it`; }
        } });
      });
      if (!dual) s.every(0.5, () => {
        if (relayDown > 0) return;
        const pending = outbox.find((o) => !o.sent && !o.inflight);
        if (!pending) return;
        pending.inflight = true;
        s.spawn({ from: N.db, to: N.relay, dur: 0.4, r: 3.5 * s.u, color: '#22d3ee', label: 'tail WAL', onDone: () => s.spawn({ from: N.relay, to: N.kafka, dur: 0.4, r: 4 * s.u, color: '#f59e0b', label: `#${pending.k}`, onDone: () => { pending.sent = true; deliver(pending.k); } }) });
      });
      function deliver(k) {
        log.push(k);
        s.spawn({ from: N.kafka, to: N.search, dur: 0.5, r: 3.5 * s.u, color: '#34d399', onDone: () => { if (!idx.includes(k)) idx.push(k); } });
        s.spawn({ from: N.kafka, to: N.email, dur: 0.5, r: 3.5 * s.u, color: '#f472b6', onDone: () => { if (!mails.includes(k)) mails.push(k); } });
      }
      return {
        layout() {
          const pos = { app: [0.08, 0.2], db: [0.38, 0.2], relay: [0.38, 0.62], kafka: [0.64, 0.42], search: [0.9, 0.22], email: [0.9, 0.62] };
          for (const k in N) { [N[k].x, N[k].y] = at(...pos[k]); }
        },
        update(dt) { appDown = Math.max(0, appDown - dt); relayDown = Math.max(0, relayDown - dt); },
        draw(c) {
          const C = s.C;
          const edges = dual ? [['app', 'db'], ['app', 'kafka'], ['kafka', 'search'], ['kafka', 'email']] : [['app', 'db'], ['db', 'relay'], ['relay', 'kafka'], ['kafka', 'search'], ['kafka', 'email']];
          edges.forEach(([a, b]) => s.line(N[a].x, N[a].y, N[b].x, N[b].y, { color: C.faint }));
          s.drawMovers();
          const bw = (s.portrait ? 96 : 110) * s.u;
          s.box(N.app.x, N.app.y, bw, 40 * s.u, { label: N.app.label, sub: appDown > 0 ? 'CRASHED' : 'ok', color: appDown > 0 ? C.bad : C.violet, size: 10.5 });
          s.cyl(N.db.x, N.db.y, bw, 54 * s.u, { label: `orders: ${dbRows.length}`, sub: dual ? 'Postgres' : `outbox pending: ${outbox.filter((o) => !o.sent).length}`, color: C.green, size: 10.5 });
          if (!dual) s.box(N.relay.x, N.relay.y, bw, 36 * s.u, { label: N.relay.label, sub: relayDown > 0 ? 'restarting…' : 'Debezium', color: relayDown > 0 ? C.bad : C.cyan, size: 10.5 });
          s.box(N.kafka.x, N.kafka.y, bw, 44 * s.u, { label: 'Kafka', sub: `${log.length} events`, color: C.amber, size: 11 });
          s.box(N.search.x, N.search.y, bw * 0.9, 36 * s.u, { label: 'Search', sub: `${idx.length} docs`, color: C.green, size: 10.5 });
          s.box(N.email.x, N.email.y, bw * 0.9, 36 * s.u, { label: 'Email', sub: `${mails.length} sent`, color: C.pink, size: 10.5 });
          const missing = lostIds;
          const y = s.H - s.fs(32);
          s.text(missing.length ? `${missing.length} order(s) in the DB that downstream will NEVER see` : 'Database and downstream agree ✓', s.W / 2, y, { size: 12, weight: 700, color: missing.length ? C.bad : C.ok, maxW: s.W * 0.94 });
          if (note) s.text(note, s.W / 2, y + s.fs(18), { size: 10, mono: true, color: C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'Writing to the database <i>and</i> publishing to Kafka are two separate writes, and no ordering makes them atomic. Crash between them and the systems disagree forever. The <b>transactional outbox</b> writes the event into an outbox table in the <i>same</i> transaction as the order. A relay or CDC connector tails the log and publishes it, at least once, so consumers must be idempotent.',
  },

  // ------------------------------------------------------------------------
  'ch31-search-at-scale': {
    title: 'Building an inverted index, then querying it',
    aspect: [0.6, 1.15],
    setup(s) {
      const DOCS = ['Fast cache for reads', 'Cache invalidation is hard', 'Fast reads need indexes', 'Hard problems in distributed systems'];
      const STOP = new Set(['for', 'is', 'in', 'need']);
      const Q = { a: ['fast', 'reads'], b: ['cache'], c: ['hard', 'systems'] };
      if (!s.state.q) s.state.q = 'a';
      s.seg('q', [['a', 'query: "fast reads"'], ['b', '"cache"'], ['c', '"hard systems"']], () => { phase = 'query'; qt = 0; });
      const index = new Map(); // term → [doc ids]
      const flying = [];
      let phase = 'build', di = 0, qt = 0;
      const order = [];
      DOCS.forEach((d, i) => d.toLowerCase().split(/\s+/).forEach((w) => order.push({ w, i, stop: STOP.has(w) })));
      let oi = 0;
      s.every(0.28, () => {
        if (phase !== 'build') return;
        if (oi >= order.length) { phase = 'query'; qt = 0; return; }
        const t = order[oi++]; di = t.i;
        flying.push({ ...t, k: 0 });
      });
      const terms = () => [...index.keys()].sort();
      return {
        update(dt) {
          flying.forEach((f) => (f.k += dt * 1.8));
          for (let i = flying.length - 1; i >= 0; i--) if (flying[i].k >= 1) { const f = flying.splice(i, 1)[0]; if (!f.stop) { if (!index.has(f.w)) index.set(f.w, []); const l = index.get(f.w); if (!l.includes(f.i)) l.push(f.i); } }
          if (phase === 'query') { qt += dt; if (qt > 9) { index.clear(); oi = 0; phase = 'build'; } }
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const dx = s.W * 0.04, dy = P ? s.H * 0.05 : s.H * 0.08, dw = P ? s.W * 0.92 : s.W * 0.36, dh = s.fs(26);
          const q = Q[s.state.q];
          const lists = q.map((w) => index.get(w) || []);
          const hits = phase === 'query' && qt > 1.6 ? [0, 1, 2, 3].filter((d) => lists.every((l) => l.includes(d))) : [];
          DOCS.forEach((d, i) => {
            const y = dy + i * (dh + 8);
            const on = phase === 'build' && di === i, hit = hits.includes(i);
            s.box(dx + dw / 2, y + dh / 2, dw, dh, { label: `doc ${i}: ${d}`, color: hit ? C.ok : on ? C.pc : C.line, glow: hit ? 16 : on ? 8 : 0, tint: hit ? 0.25 : 0.05, size: 10, mono: true });
            if (hit) { const score = q.reduce((a, w) => a + (index.get(w)?.length ? Math.log(1 + 4 / index.get(w).length) : 0), 0); s.bar(dx + dw - 46, y + dh + 1, 44, 4, score / 3, { color: C.ok }); }
          });
          // index table
          const ix = P ? s.W * 0.04 : s.W * 0.46, iy = P ? s.H * 0.36 : s.H * 0.08, iw = P ? s.W * 0.92 : s.W * 0.5;
          s.text('term → postings (doc ids)', ix, iy - s.fs(4), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          const ts = terms(), rh = Math.min(s.fs(19), ((P ? s.H * 0.5 : s.H * 0.84) - 10) / Math.max(10, ts.length));
          ts.forEach((term, i) => {
            const y = iy + 8 + i * rh;
            const inQ = phase === 'query' && q.includes(term);
            if (inQ) { s.rr(ix - 4, y, iw, rh - 2, 5); c.fillStyle = s.rgba(C.amber, 0.18); c.fill(); }
            s.text(term, ix + 4, y + rh / 2, { size: 10, mono: true, align: 'left', color: inQ ? C.amber : C.text, weight: inQ ? 700 : 500 });
            index.get(term).forEach((d, k) => s.pill(String(d), ix + iw * 0.45 + k * s.fs(22), y + rh / 2, { color: hits.includes(d) && inQ ? C.ok : C.cyan, size: 8.5, solid: hits.includes(d) && inQ }));
          });
          // flying tokens
          flying.forEach((f) => {
            const sx = dx + dw * 0.5, sy = dy + f.i * (dh + 8) + dh / 2;
            const tx = ix + 30, ty = iy + 8 + Math.max(0, ts.indexOf(f.w)) * rh + rh / 2;
            const e = s.ease.io(f.k), x = sx + (tx - sx) * e, y = sy + (ty - sy) * e - Math.sin(e * Math.PI) * 30;
            s.pill(f.stop ? `${f.w} ✕` : f.w, x, y, { color: f.stop ? C.bad : C.pc, solid: !f.stop, size: 8.5, alpha: f.stop ? 1 - f.k : 1 });
          });
          const stage = phase === 'build' ? 'analyze: tokenize → lowercase → drop stopwords → index' : qt < 1.6 ? `look up postings for ${q.map((w) => `"${w}"`).join(' and ')}` : `intersect → ${hits.length ? hits.map((h) => 'doc ' + h).join(', ') : 'no match'} (ranked by BM25-ish score)`;
          s.text(stage, s.W / 2, s.H - s.fs(14), { size: 10.5, mono: true, color: phase === 'build' ? C.text2 : C.ok, maxW: s.W * 0.94 });
          void t;
        },
      };
    },
    caption: '<code>LIKE \'%term%\'</code> must read every row. A search engine analyzes text once, at index time, and builds an <b>inverted index</b>: for each term, the sorted list of documents containing it. A query becomes a few posting-list lookups and an intersection, ranked by relevance. Watch stopwords get dropped and terms fly into the index, then try the queries.',
  },
};
