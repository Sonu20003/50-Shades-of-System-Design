// Part V — Caching
export default {
  // ------------------------------------------------------------------------
  'ch23-caching-fundamentals': {
    title: 'Hit ratio is everything: the latency math of a cache',
    aspect: [0.56, 1.25],
    setup(s) {
      s.slider('hit', { label: 'Cache hit ratio', min: 0, max: 99, value: 80, fmt: (v) => v + '%' });
      s.legend([['#22c55e', 'hit — served from Redis (~1 ms)'], ['#f59e0b', 'miss — goes to the database (~20 ms)']]);
      const app = { x: 0, y: 0 }, cache = { x: 0, y: 0 }, db = { x: 0, y: 0 };
      let hits = 0, misses = 0, dbLoad = [];
      s.every(0.13, () => {
        const hit = Math.random() * 100 < s.state.hit;
        s.spawn({ from: app, to: cache, dur: 0.35, r: 3.6 * s.u, color: '#a78bfa', onDone: () => {
          cache.glow = 1;
          if (hit) { hits++; s.spawn({ from: cache, to: app, dur: 0.35, r: 3.6 * s.u, color: '#22c55e' }); }
          else { misses++; dbLoad.push(s.t); s.spawn({ from: cache, to: db, dur: 0.6, r: 3.6 * s.u, color: '#f59e0b', onDone: () => { db.glow = 1; s.spawn({ from: db, to: app, dur: 0.9, r: 3.6 * s.u, color: '#f59e0b', arc: 0.15 }); } }); }
        } });
      });
      const LAD = [['L1 cache', 1e-9], ['RAM', 1e-7], ['In-process cache', 1e-6], ['Redis (same AZ)', 5e-4], ['SSD read', 1.6e-5], ['DB query', 0.02], ['Cross-region', 0.15]];
      LAD.sort((a, b) => a[1] - b[1]);
      return {
        layout() {
          if (s.portrait) { [app.x, app.y] = [s.W * 0.18, s.H * 0.1]; [cache.x, cache.y] = [s.W * 0.18, s.H * 0.3]; [db.x, db.y] = [s.W * 0.18, s.H * 0.5]; }
          else { [app.x, app.y] = [s.W * 0.08, s.H * 0.42]; [cache.x, cache.y] = [s.W * 0.3, s.H * 0.42]; [db.x, db.y] = [s.W * 0.52, s.H * 0.42]; }
          cache.glow = 0; db.glow = 0;
        },
        update(dt) { cache.glow = Math.max(0, cache.glow - dt * 3); db.glow = Math.max(0, db.glow - dt * 3); while (dbLoad.length && dbLoad[0] < s.t - 3) dbLoad.shift(); },
        draw(c) {
          const C = s.C, P = s.portrait, h = s.state.hit / 100;
          s.line(app.x, app.y, cache.x, cache.y, { color: C.faint }); s.line(cache.x, cache.y, db.x, db.y, { color: C.faint });
          s.drawMovers();
          s.box(app.x, app.y, 70 * s.u, 34 * s.u, { label: 'App', color: C.violet, size: 11 });
          s.box(cache.x, cache.y, 74 * s.u, 40 * s.u, { label: 'Redis', sub: '~1 ms', color: C.red, glow: cache.glow * 18, size: 11 });
          s.cyl(db.x, db.y, 78 * s.u, 48 * s.u, { label: 'Database', sub: '~20 ms', color: C.green, glow: db.glow * 18 + dbLoad.length * 0.6, size: 11 });
          // formula + numbers
          const avg = 1 + (1 - h) * 20;
          const fx = P ? s.W * 0.4 : s.W * 0.06, fy = P ? s.H * 0.12 : s.H * 0.72;
          s.text('avg = hit × 1 ms + miss × (1 + 20) ms', fx, fy, { size: 10.5, mono: true, align: 'left', color: C.text2, maxW: P ? s.W * 0.58 : s.W * 0.55 });
          s.text(`${avg.toFixed(1)} ms`, fx, fy + s.fs(28), { size: 26, weight: 700, display: true, align: 'left', color: avg < 3 ? C.ok : avg < 8 ? C.warn : C.bad });
          s.text(`DB load: ${(dbLoad.length / 3 * 10).toFixed(0)} q/s per 77 req/s`, fx, fy + s.fs(50), { size: 10, mono: true, align: 'left', color: C.text3 });
          // hit-ratio curve
          const gx = P ? s.W * 0.42 : s.W * 0.64, gy = P ? s.H * 0.32 : s.H * 0.1, gw = P ? s.W * 0.52 : s.W * 0.32, gh = P ? s.H * 0.22 : s.H * 0.36;
          s.line(gx, gy + gh, gx + gw, gy + gh, { color: C.line }); s.line(gx, gy, gx, gy + gh, { color: C.line });
          c.beginPath(); for (let i = 0; i <= 99; i++) { const x = gx + (i / 99) * gw, y = gy + gh - ((21 - (1 + (1 - i / 100) * 20)) / 20) * gh; i ? c.lineTo(x, y) : c.moveTo(x, y); } c.strokeStyle = C.pc; c.lineWidth = 2; c.stroke();
          s.circle(gx + (s.state.hit / 99) * gw, gy + gh - ((21 - avg) / 20) * gh, 6 * s.u, { color: C.amber, fill: C.amber, glow: 14 });
          s.text('speed-up vs hit ratio', gx, gy - s.fs(9), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          s.text('90%→99% = 2.5× faster', gx + gw, gy + gh + s.fs(13), { size: 9, mono: true, align: 'right', color: C.text3 });
          // memory hierarchy ladder (log scale)
          const lx = P ? s.W * 0.06 : s.W * 0.64, ly = P ? s.H * 0.64 : s.H * 0.6, lw = P ? s.W * 0.88 : s.W * 0.32, lh = P ? s.H * 0.3 : s.H * 0.36;
          s.text('where caches live (log latency)', lx, ly - s.fs(9), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          const rh = lh / LAD.length;
          LAD.forEach(([name, t], i) => {
            const f = (Math.log10(t) + 9.5) / 9;
            const y = ly + i * rh;
            s.bar(lx + lw * 0.42, y + rh * 0.2, lw * 0.58, rh * 0.6, f, { color: f < 0.4 ? C.ok : f < 0.7 ? C.warn : C.bad, r: 3 });
            s.text(name, lx, y + rh / 2, { size: 9.5, align: 'left', color: C.text2, maxW: lw * 0.4 });
          });
        },
      };
    },
    caption: 'A cache helps exactly as much as its <b>hit ratio</b> allows. Every miss pays the cache lookup and the slow path. Going from 90% to 99% hits cuts both average latency and database load dramatically, which is why tuning TTLs and key design matters more than which cache you buy. The ladder shows why: each layer is orders of magnitude faster than the next.',
  },

  // ------------------------------------------------------------------------
  'ch24-cache-strategies': {
    title: 'Cache-aside, read-through, write-through, write-back',
    aspect: [0.56, 1.2],
    setup(s) {
      const MODES = [['aside', 'Cache-aside'], ['rthru', 'Read-through'], ['wthru', 'Write-through'], ['wback', 'Write-back']];
      if (!s.state.m) s.state.m = 'aside';
      s.seg('m', MODES, () => s.restart());
      const m = s.state.m;
      if (m === 'wback') s.button('💥 Crash cache before flush', () => crash(), { cls: 'danger' });
      const N = { app: { label: 'App', color: '#a78bfa' }, cache: { label: 'Cache', color: '#ef4444' }, db: { label: 'Database', color: '#10b981' } };
      let log = [], dirty = 0, lost = 0, cacheVal = null, dbVal = 7;
      const step = (from, to, label, col, d, then) => s.spawn({ from: N[from], to: N[to], dur: d || 0.55, r: 4.5 * s.u, color: col, label, arc: from === 'db' || to === 'db' ? 0.14 : 0, onDone: () => { N[to].glow = 1; log.unshift(label); log = log.slice(0, 5); then?.(); } });
      const seqs = {
        aside: [
          () => step('app', 'cache', '1 GET k', '#a78bfa', 0, () => (cacheVal == null ? step('cache', 'app', '2 miss', '#f59e0b', 0, () => step('app', 'db', '3 SELECT', '#a78bfa', 0, () => step('db', 'app', '4 row', '#10b981', 0, () => step('app', 'cache', '5 SET k (TTL)', '#22c55e', 0, () => (cacheVal = dbVal))))) : step('cache', 'app', '2 HIT', '#22c55e'))),
          () => step('app', 'db', 'W1 UPDATE', '#f472b6', 0, () => { dbVal++; step('app', 'cache', 'W2 DELETE k', '#f472b6', 0, () => (cacheVal = null)); }),
        ],
        rthru: [
          () => step('app', 'cache', '1 GET k', '#a78bfa', 0, () => (cacheVal == null ? step('cache', 'db', '2 cache loads', '#f59e0b', 0, () => step('db', 'cache', '3 row', '#10b981', 0, () => { cacheVal = dbVal; step('cache', 'app', '4 value', '#22c55e'); })) : step('cache', 'app', '2 HIT', '#22c55e'))),
          () => step('app', 'db', 'W UPDATE + invalidate', '#f472b6', 0, () => { dbVal++; cacheVal = null; }),
        ],
        wthru: [
          () => step('app', 'cache', 'W1 SET k', '#f472b6', 0, () => { cacheVal = dbVal + 1; step('cache', 'db', 'W2 write (sync)', '#f472b6', 0, () => { dbVal++; step('db', 'cache', 'W3 ack', '#10b981', 0, () => step('cache', 'app', 'W4 ack', '#22c55e')); }); }),
          () => step('app', 'cache', '1 GET k', '#a78bfa', 0, () => step('cache', 'app', '2 HIT (always fresh)', '#22c55e')),
        ],
        wback: [
          () => step('app', 'cache', 'W1 SET k', '#f472b6', 0, () => { cacheVal = (cacheVal ?? dbVal) + 1; dirty++; step('cache', 'app', 'W2 ack (fast!)', '#22c55e'); }),
          () => step('app', 'cache', 'W1 SET k', '#f472b6', 0, () => { cacheVal = (cacheVal ?? dbVal) + 1; dirty++; step('cache', 'app', 'W2 ack', '#22c55e'); }),
          () => { if (dirty) step('cache', 'db', `flush ${dirty} writes (batched)`, '#f59e0b', 0.8, () => { dbVal = cacheVal; dirty = 0; }); },
        ],
      }[m];
      let i = 0;
      s.every(m === 'wback' ? 1.6 : 2.6, () => { seqs[i++ % seqs.length](); }, { now: true });
      function crash() { lost += dirty; dirty = 0; cacheVal = null; N.cache.crash = 1.5; log.unshift(`💥 cache lost ${lost ? 'unflushed writes' : 'nothing'}`); }
      return {
        layout() {
          const at = s.portrait ? { app: [0.5, 0.12], cache: [0.22, 0.48], db: [0.78, 0.48] } : { app: [0.12, 0.38], cache: [0.45, 0.18], db: [0.78, 0.38] };
          for (const k in N) { N[k].x = s.W * at[k][0]; N[k].y = s.H * at[k][1]; N[k].glow = N[k].glow || 0; }
        },
        update(dt) { for (const k in N) { N[k].glow = Math.max(0, N[k].glow - dt * 2.5); if (N[k].crash) N[k].crash = Math.max(0, N[k].crash - dt); } },
        draw(c) {
          const C = s.C;
          s.line(N.app.x, N.app.y, N.cache.x, N.cache.y, { color: C.faint }); s.line(N.cache.x, N.cache.y, N.db.x, N.db.y, { color: C.faint }); s.line(N.app.x, N.app.y, N.db.x, N.db.y, { color: C.faint, dash: [3, 5] });
          s.drawMovers();
          s.box(N.app.x, N.app.y, 80 * s.u, 38 * s.u, { label: 'App', color: N.app.color, glow: N.app.glow * 16 });
          s.box(N.cache.x, N.cache.y, 92 * s.u, 50 * s.u, { label: N.cache.crash ? 'CRASHED' : 'Cache', sub: cacheVal == null ? 'k: (empty)' : `k = ${cacheVal}${dirty ? ` · ${dirty} dirty` : ''}`, color: N.cache.crash ? C.bad : N.cache.color, glow: N.cache.glow * 16 });
          s.cyl(N.db.x, N.db.y, 92 * s.u, 58 * s.u, { label: 'Database', sub: `k = ${dbVal}`, color: N.db.color, glow: N.db.glow * 16 });
          const lx = s.W * 0.05, ly = s.portrait ? s.H * 0.66 : s.H * 0.64;
          log.forEach((l, k) => s.text(l, lx, ly + k * s.fs(16), { size: 10.5, mono: true, align: 'left', color: k ? C.text3 : C.text, alpha: 1 - k * 0.17 }));
          if (lost) s.pill(`${lost} acknowledged write(s) LOST`, s.W * 0.95 - 100, ly, { color: C.bad, solid: true, size: 9 });
          if (m === 'wback' && dirty && !lost) s.pill('DB is behind the cache', s.W * 0.95 - 80, ly, { color: C.warn, size: 9 });
        },
      };
    },
    caption: '<b>Cache-aside</b>: the app reads the cache, falls back to the DB on a miss, fills the cache, and deletes the key on writes. It is the safe default. <b>Read-through</b> moves the loading into the cache layer. <b>Write-through</b> writes both synchronously, so reads stay fresh but writes are slower. <b>Write-back</b> acknowledges from the cache and flushes later: blazing writes, until the cache dies holding unflushed data.',
  },

  // ------------------------------------------------------------------------
  'ch25-distributed-caching': {
    title: 'Cache stampedes and hot keys at scale',
    aspect: [0.56, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'stampede';
      s.seg('mode', [['stampede', 'Stampede on expiry'], ['hot', 'Hot key on one shard']], () => s.restart());
      if (s.state.mode === 'stampede') {
        if (!s.state.fix) s.state.fix = 'none';
        s.seg('fix', [['none', 'No protection'], ['lock', 'Single-flight lock'], ['early', 'Early refresh']], () => s.restart());
        const TTL = 5;
        let ttl = TTL, refreshing = false, dbHist = [], dbNow = 0;
        const clients = Array.from({ length: 14 }, (_, i) => ({ i, x: 0, y: 0 }));
        const cache = { x: 0, y: 0 }, db = { x: 0, y: 0 };
        s.every(0.07, () => {
          const cl = s.pick(clients);
          s.spawn({ from: cl, to: cache, dur: 0.3, r: 3 * s.u, color: '#a78bfa', onDone: () => {
            const fix = s.state.fix;
            if (fix === 'early' && ttl < 1.4 && !refreshing) { refreshing = true; dbNow++; s.spawn({ from: cache, to: db, dur: 0.4, r: 4 * s.u, color: '#22d3ee', label: 'refresh', onDone: () => s.spawn({ from: db, to: cache, dur: 0.4, r: 4 * s.u, color: '#22d3ee', onDone: () => { ttl = TTL; refreshing = false; } }) }); }
            if (ttl > 0) { s.spawn({ from: cache, to: cl, dur: 0.3, r: 3 * s.u, color: '#22c55e' }); return; }
            // expired
            if (fix === 'lock' && refreshing) { s.spawn({ from: cache, to: cl, dur: 0.3, r: 3 * s.u, color: '#eab308' }); return; } // served stale / waits
            if (fix === 'lock') refreshing = true;
            dbNow++;
            s.spawn({ from: cache, to: db, dur: 0.45, r: 3 * s.u, color: '#ef4444', onDone: () => s.spawn({ from: db, to: cache, dur: 0.45, r: 3 * s.u, color: '#ef4444', onDone: () => { ttl = TTL; refreshing = false; } }) });
          } });
        });
        s.every(0.25, () => { dbHist.push(dbNow); dbNow = 0; if (dbHist.length > 80) dbHist.shift(); });
        return {
          layout() {
            clients.forEach((cl, i) => { if (s.portrait) { cl.x = s.W * (0.06 + (i % 7) * 0.148); cl.y = s.H * (0.06 + Math.floor(i / 7) * 0.06); } else { cl.x = s.W * 0.06; cl.y = s.H * (0.07 + i * 0.062); } });
            [cache.x, cache.y] = s.portrait ? [s.W * 0.5, s.H * 0.34] : [s.W * 0.36, s.H * 0.36];
            [db.x, db.y] = s.portrait ? [s.W * 0.5, s.H * 0.56] : [s.W * 0.7, s.H * 0.36];
          },
          update(dt) { ttl = Math.max(0, ttl - dt); },
          draw(c) {
            const C = s.C;
            s.drawMovers();
            clients.forEach((cl) => s.user(cl.x, cl.y, { color: C.violet, size: 0.65 }));
            s.box(cache.x, cache.y, 96 * s.u, 50 * s.u, { label: 'hot key', sub: ttl > 0 ? `TTL ${ttl.toFixed(1)}s` : 'EXPIRED', color: ttl > 0 ? C.red : C.bad, glow: ttl > 0 ? 6 : 20 });
            s.bar(cache.x - 48 * s.u, cache.y + 30 * s.u, 96 * s.u, 6 * s.u, ttl / TTL, { color: ttl > 1.4 ? C.ok : C.warn });
            const last = dbHist[dbHist.length - 1] || 0;
            s.cyl(db.x, db.y, 96 * s.u, 60 * s.u, { label: 'Database', sub: `${last * 4} q/s`, color: last > 4 ? C.bad : C.green, glow: last * 5, level: Math.min(1, last / 12), levelColor: last > 4 ? C.bad : C.green });
            const gx = s.portrait ? s.W * 0.06 : s.W * 0.22, gy = s.portrait ? s.H * 0.72 : s.H * 0.72, gw = s.portrait ? s.W * 0.88 : s.W * 0.72, gh = s.portrait ? s.H * 0.2 : s.H * 0.2;
            s.text('database queries over time', gx, gy - s.fs(8), { size: 9.5, mono: true, align: 'left', color: C.text3 });
            const mx = Math.max(6, ...dbHist);
            dbHist.forEach((v, i) => { const bw = gw / 80; c.fillStyle = v > 4 ? C.bad : C.ok; c.fillRect(gx + i * bw, gy + gh - (v / mx) * gh, bw - 1, (v / mx) * gh); });
          },
        };
      }
      // ---- hot key ----
      if (!s.state.hk) s.state.hk = 'none';
      s.seg('hk', [['none', 'Celebrity key on one shard'], ['split', 'Replicate key + local cache']], () => s.restart());
      const split = s.state.hk === 'split';
      const shards = Array.from({ length: 4 }, (_, i) => ({ i, x: 0, y: 0, load: 0, hits: 0 }));
      const app = { x: 0, y: 0 };
      let local = 0;
      s.every(0.05, () => {
        const hot = Math.random() < 0.6;
        if (hot && split && Math.random() < 0.5) { local++; return; }
        const sh = hot ? (split ? shards[s.randi(0, 3)] : shards[1]) : shards[s.randi(0, 3)];
        s.spawn({ from: app, to: sh, dur: 0.4, r: (hot ? 3.4 : 2.4) * s.u, color: hot ? '#f59e0b' : '#22d3ee', onDone: () => { sh.hits++; } });
      });
      s.every(0.5, () => shards.forEach((sh) => { sh.load = sh.load * 0.5 + sh.hits * 0.5; sh.hits = 0; }));
      return {
        layout() {
          [app.x, app.y] = s.portrait ? [s.W / 2, s.H * 0.1] : [s.W * 0.1, s.H * 0.44];
          shards.forEach((sh, i) => { [sh.x, sh.y] = s.portrait ? [s.W * (0.14 + i * 0.24), s.H * 0.55] : [s.W * 0.66, s.H * (0.12 + i * 0.22)]; });
        },
        draw(c) {
          const C = s.C;
          shards.forEach((sh) => s.line(app.x, app.y, sh.x, sh.y, { color: C.faint, curve: s.portrait ? 'v' : true }));
          s.drawMovers();
          s.box(app.x, app.y, 84 * s.u, 40 * s.u, { label: 'App fleet', sub: split ? `local hits ${local}` : '', color: C.violet });
          const maxL = 12;
          shards.forEach((sh) => {
            const f = Math.min(1, sh.load / maxL), col = f > 0.7 ? C.bad : f > 0.45 ? C.warn : C.ok;
            s.box(sh.x, sh.y, (s.portrait ? 74 : 92) * s.u, 44 * s.u, { label: `Redis shard ${sh.i + 1}`, sub: `${Math.round(sh.load * 2)} ops/s`, color: col, glow: f * 22, progress: f, progressColor: col, size: 10 });
          });
          s.text(split ? 'celebrity:42 → celebrity:42#0…#3 spread over shards; app keeps a 1s local copy' : 'every read of celebrity:42 hashes to shard 2', s.W / 2, s.H - s.fs(16), { size: 10.5, mono: true, color: split ? C.ok : C.bad, maxW: s.W * 0.94 });
        },
      };
    },
    caption: '<b>Stampede</b>: when a hot key expires, every concurrent request misses at once and hammers the database. A <b>single-flight lock</b> lets one request rebuild while others wait or get stale data. <b>Early refresh</b> renews the key before it expires. <b>Hot keys</b>: one celebrity key always hashes to the same shard. Replicate it under several suffixes and add a short local cache to spread the heat.',
  },
};
