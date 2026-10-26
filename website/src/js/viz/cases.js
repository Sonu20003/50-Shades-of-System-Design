// Part XII — Architecture deep dives
const TAU = Math.PI * 2;

export default {
  // ------------------------------------------------------------------------
  reddit: {
    title: 'The front page: "hot" = log(votes) fighting time decay',
    aspect: [0.6, 1.3],
    setup(s) {
      const TITLES = ['TIL the first web server is still running', 'My cat learned to open the fridge', 'Postgres 18 is out — here\'s what changed', 'Ask: what\'s your worst outage?', 'I built a raft visualizer', 'This sunset over the Alps', 'Why is my query slow? (EXPLAIN inside)', 'Show: a tiny Redis clone in Go', 'Rate my homelab', 'Kafka vs RabbitMQ, again'];
      let n = 0;
      const posts = [];
      const add = (age = 0) => posts.push({ id: n, title: TITLES[n++ % TITLES.length], born: s.t - age, votes: s.randi(1, 6), rate: Math.random() < 0.25 ? s.rand(6, 14) : s.rand(0.3, 3), y: 6, flash: 0, sub: ['r/programming', 'r/aww', 'r/databases', 'r/sysadmin', 'r/pics'][n % 5] });
      for (let i = 0; i < 6; i++) add(i * 9);
      const HOUR = 6; // seconds of animation per "hour"
      const hot = (p) => Math.log10(Math.max(1, p.votes)) - (s.t - p.born) / (HOUR * 12.5) * 1.0;
      s.every(4, () => { add(); if (posts.length > 9) { posts.sort((a, b) => hot(a) - hot(b)); posts.shift(); } });
      let queued = 0, applied = 0;
      s.every(0.08, () => {
        const total = posts.reduce((a, p) => a + p.rate, 0);
        let r = Math.random() * total; const p = posts.find((x) => (r -= x.rate) < 0) || posts[0];
        queued++;
        s.after(0.6, () => { p.votes++; p.flash = 1; applied++; });
      });
      return {
        update(dt) {
          const ranked = posts.slice().sort((a, b) => hot(b) - hot(a));
          ranked.forEach((p, i) => { p.rank = i; p.y += (i - p.y) * (1 - Math.exp(-dt * 4)); p.flash = Math.max(0, p.flash - dt * 2); });
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const lx = s.W * 0.04, lw = s.W * (P ? 0.92 : 0.66), y0 = s.H * 0.08, rh = Math.min(s.fs(44), (s.H * 0.8) / 8);
          s.text('r/all — sorted by hot', lx, y0 - s.fs(10), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          posts.filter((p) => p.y < 7.5).forEach((p) => {
            const y = y0 + p.y * rh;
            const age = (s.t - p.born) / HOUR;
            s.rr(lx, y + 2, lw, rh - 6, 10); c.fillStyle = C.panel; c.fill(); c.strokeStyle = p.flash > 0 ? s.rgba('#ff4500', 0.8) : C.faint; c.lineWidth = 1.2; c.stroke();
            // vote column
            s.text('▲', lx + 18, y + rh * 0.3, { size: 11, color: p.flash > 0 ? '#ff4500' : C.text3 });
            s.text(p.votes >= 1000 ? (p.votes / 1000).toFixed(1) + 'k' : String(p.votes), lx + 18, y + rh * 0.62, { size: 10, mono: true, weight: 700, color: p.flash > 0 ? '#ff4500' : C.text });
            s.text(`${p.rank + 1}.`, lx + 40, y + rh * 0.36, { size: 10, mono: true, color: C.text3, align: 'left' });
            s.text(p.title, lx + 58, y + rh * 0.36, { size: P ? 10 : 11.5, weight: 650, align: 'left', maxW: lw - 70 });
            s.text(`${p.sub} · ${age < 1 ? Math.round(age * 60) + 'm' : age.toFixed(1) + 'h'} ago · hot ${hot(p).toFixed(2)}`, lx + 58, y + rh * 0.68, { size: 9, mono: true, align: 'left', color: C.text3, maxW: lw - 70 });
          });
          if (!P) {
            const x = s.W * 0.73, w = s.W * 0.24;
            s.text('write path', x, y0, { size: 9.5, mono: true, align: 'left', color: C.text3 });
            [['vote → API', '#a78bfa'], ['→ queue (async)', '#f59e0b'], ['→ vote store', '#10b981'], ['→ recompute hot', '#ff4500'], ['→ cached listing', '#22d3ee']].forEach(([l, col], i) => s.box(x + w / 2, y0 + s.fs(26) + i * s.fs(42), w, s.fs(30), { label: l, color: col, size: 10, glow: (t * 2 + i) % 5 < 0.6 ? 12 : 0 }));
            s.text(`votes queued ${queued} · applied ${applied}`, x, y0 + s.fs(26) + 5 * s.fs(42), { size: 9.5, mono: true, align: 'left', color: C.text2 });
          }
          s.text('hot ≈ log10(net votes) − age / 12.5h : the 10th vote counts as much as the next 90', s.W / 2, s.H - s.fs(12), { size: 10, mono: true, color: C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'Reddit ranks by <b>hot</b>: the log of net votes pushes a post up, and age pulls it down at a fixed rate. Early votes matter most, and fresh posts get a fair shot. Votes are written asynchronously through a queue, and listings are precomputed and cached, because the front page is read millions of times more often than any one vote changes it.',
  },

  // ------------------------------------------------------------------------
  'twitter-x': {
    title: 'Timelines: fan-out on write, on read, or both',
    aspect: [0.6, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'hybrid';
      s.seg('mode', [['write', 'Fan-out on write'], ['read', 'Fan-out on read'], ['hybrid', 'Hybrid (celebs on read)']], () => s.restart());
      const mode = s.state.mode;
      const FOL = 24;
      const tls = Array.from({ length: FOL }, (_, i) => ({ i, x: 0, y: 0, items: [], glow: 0 }));
      const normal = { x: 0, y: 0, name: '@dev_dana', followers: '320' }, celeb = { x: 0, y: 0, name: '@megastar', followers: '120M' };
      let writes = 0, reads = 0, readCost = 0, msg = '';
      const pushTo = (author, color) => tls.forEach((tl, k) => s.spawn({ from: author, to: tl, dur: 0.5 + k * 0.012, r: 2 * s.u, color, onDone: () => { tl.items.unshift(color); tl.items = tl.items.slice(0, 5); tl.glow = 1; writes++; } }));
      s.every(1.4, () => {
        const isCeleb = Math.random() < 0.4;
        const a = isCeleb ? celeb : normal, col = isCeleb ? '#f59e0b' : '#22d3ee';
        if (mode === 'write' || (mode === 'hybrid' && !isCeleb)) { pushTo(a, col); msg = isCeleb ? 'Celebrity tweet → 120M timeline writes (the hot-key explosion)' : 'Tweet pushed into every follower\'s cached timeline'; }
        else { a.pending = (a.pending || 0) + 1; a.glow = 1; msg = isCeleb && mode === 'hybrid' ? 'Celebrity tweet stored once; merged in at read time' : 'Tweet stored once; followers pull at read time'; }
      }, { now: true });
      s.every(0.9, () => {
        const tl = s.pick(tls); reads++;
        if (mode === 'write') { readCost += 1; tl.glow = 1; return; }
        const srcs = mode === 'read' ? [normal, celeb] : [celeb];
        readCost += mode === 'read' ? 8 : 2;
        srcs.forEach((a) => s.spawn({ from: a, to: tl, dur: 0.45, r: 3 * s.u, color: '#a78bfa', onDone: () => { if (a.pending) { tl.items.unshift(a === celeb ? '#f59e0b' : '#22d3ee'); tl.items = tl.items.slice(0, 5); } tl.glow = 1; } }));
      });
      return {
        layout() {
          const P = s.portrait;
          [normal.x, normal.y] = P ? [s.W * 0.28, s.H * 0.07] : [s.W * 0.1, s.H * 0.28];
          [celeb.x, celeb.y] = P ? [s.W * 0.72, s.H * 0.07] : [s.W * 0.1, s.H * 0.62];
          const cols = P ? 6 : 8;
          tls.forEach((tl, i) => { const col = i % cols, row = Math.floor(i / cols); tl.x = P ? s.W * (0.1 + col * 0.16) : s.W * (0.36 + col * 0.08); tl.y = P ? s.H * (0.3 + row * 0.13) : s.H * (0.12 + row * 0.25); });
        },
        update(dt) { tls.forEach((tl) => (tl.glow = Math.max(0, tl.glow - dt * 2))); [normal, celeb].forEach((a) => (a.glow = Math.max(0, (a.glow || 0) - dt))); },
        draw(c) {
          const C = s.C;
          s.drawMovers();
          [[normal, '#22d3ee'], [celeb, '#f59e0b']].forEach(([a, col]) => s.box(a.x, a.y, 104 * s.u, 44 * s.u, { label: a.name, sub: `${a.followers} followers`, color: col, glow: (a.glow || 0) * 14, size: 11 }));
          tls.forEach((tl) => {
            const w = 26 * s.u, h = 36 * s.u;
            s.rr(tl.x - w / 2, tl.y - h / 2, w, h, 4); c.fillStyle = C.panel; c.fill(); c.strokeStyle = tl.glow > 0 ? C.pc : C.faint; c.lineWidth = 1; c.stroke();
            tl.items.forEach((col, k) => { c.fillStyle = col; c.fillRect(tl.x - w / 2 + 3, tl.y - h / 2 + 3 + k * (h - 6) / 5, w - 6, (h - 6) / 5 - 1.5); });
          });
          s.text('follower home timelines (Redis lists)', s.portrait ? s.W / 2 : s.W * 0.66, s.portrait ? s.H * 0.26 : s.H * 0.06, { size: 9.5, mono: true, color: C.text3 });
          const y = s.H - s.fs(34);
          s.text(msg, s.W / 2, y, { size: 11, weight: 650, color: msg.includes('120M') ? C.bad : C.text, maxW: s.W * 0.94 });
          s.text(`timeline writes ${writes} · read work ${readCost} units for ${reads} reads`, s.W / 2, y + s.fs(19), { size: 10, mono: true, color: C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'Reads outnumber writes by 100× or more, so Twitter precomputes: <b>fan-out on write</b> pushes each tweet into every follower\'s cached timeline, making reads a single lookup. But a celebrity with 100M+ followers turns one tweet into 100M writes. <b>Fan-out on read</b> stores tweets once and makes reads expensive. The <b>hybrid</b> pushes normal users\' tweets and merges celebrity tweets in at read time.',
  },

  // ------------------------------------------------------------------------
  instagram: {
    title: 'Upload pipeline: one photo, many sizes, served from the edge',
    aspect: [0.6, 1.35],
    setup(s) {
      const at = (u, v) => (s.portrait ? [s.W * v, s.H * u] : [s.W * u, s.H * v]);
      const N = {
        phone: { label: '📱 App', color: '#dd2a7b' }, api: { label: 'Upload API', color: '#a78bfa' }, s3: { label: 'Object store', color: '#84cc16', cyl: true },
        pg: { label: 'Postgres (shard)', sub: 'photo metadata', color: '#10b981', cyl: true }, q: { label: 'Queue', color: '#f59e0b' },
        w1: { label: 'thumb 150px', color: '#22d3ee' }, w2: { label: 'feed 640px', color: '#22d3ee' }, w3: { label: 'full 1080px', color: '#22d3ee' },
        cdn: { label: 'CDN edge', color: '#06b6d4' }, feed: { label: 'Feed (Cassandra)', color: '#3b82f6', cyl: true }, viewer: { label: '👀 Followers', color: '#f58529' },
      };
      const POS = { phone: [0.06, 0.2], api: [0.24, 0.2], s3: [0.45, 0.12], pg: [0.45, 0.36], q: [0.24, 0.55], w1: [0.45, 0.58], w2: [0.45, 0.72], w3: [0.45, 0.86], cdn: [0.72, 0.58], feed: [0.72, 0.22], viewer: [0.92, 0.42] };
      let stage = '', n = 0;
      const go = (a, b, col, d, then, label) => s.spawn({ from: N[a], to: N[b], dur: d || 0.5, r: 4 * s.u, color: col || N[a].color, label, onDone: () => { N[b].glow = 1; then?.(); } });
      const upload = () => {
        n++;
        stage = '1 · upload original bytes';
        go('phone', 'api', '#dd2a7b', 0.6, () => {
          go('api', 's3', '#84cc16', 0.5, () => {
            stage = '2 · write metadata row, enqueue processing';
            go('api', 'pg', '#10b981', 0.45, () => go('api', 'q', '#f59e0b', 0.45, () => {
              stage = '3 · workers resize in parallel → store variants';
              ['w1', 'w2', 'w3'].forEach((w, i) => go('q', w, '#22d3ee', 0.45 + i * 0.1, () => go(w, 'cdn', '#06b6d4', 0.6, i === 1 ? () => {
                stage = '4 · fan out to followers\' feeds; images served from the CDN';
                go('api', 'feed', '#3b82f6', 0.6, () => { go('feed', 'viewer', '#3b82f6', 0.5); go('cdn', 'viewer', '#06b6d4', 0.5); });
              } : null)));
            }));
          }, 'original.jpg');
        }, 'POST /media');
      };
      s.every(6.5, upload, { now: true });
      return {
        layout() {
          const PP = { phone: [0.18, 0.06], api: [0.5, 0.06], s3: [0.82, 0.06], pg: [0.82, 0.24], q: [0.5, 0.24], w1: [0.2, 0.42], w2: [0.5, 0.42], w3: [0.8, 0.42], cdn: [0.5, 0.62], feed: [0.2, 0.62], viewer: [0.5, 0.82] };
          for (const k in N) { if (s.portrait) { N[k].x = s.W * PP[k][0]; N[k].y = s.H * PP[k][1] + 14; } else [N[k].x, N[k].y] = at(...POS[k]); N[k].glow = N[k].glow || 0; }
        },
        update(dt) { for (const k in N) N[k].glow = Math.max(0, N[k].glow - dt * 1.5); },
        draw(c) {
          const C = s.C;
          [['phone', 'api'], ['api', 's3'], ['api', 'pg'], ['api', 'q'], ['q', 'w1'], ['q', 'w2'], ['q', 'w3'], ['w1', 'cdn'], ['w2', 'cdn'], ['w3', 'cdn'], ['api', 'feed'], ['feed', 'viewer'], ['cdn', 'viewer']].forEach(([a, b]) => s.line(N[a].x, N[a].y, N[b].x, N[b].y, { color: C.faint }));
          s.drawMovers();
          const bw = (s.portrait ? 82 : 100) * s.u;
          for (const k in N) { const o = N[k]; if (o.cyl) s.cyl(o.x, o.y, bw, 42 * s.u, { label: o.label, sub: o.sub, color: o.color, glow: o.glow * 16, size: 9.5 }); else s.box(o.x, o.y, bw, 32 * s.u, { label: o.label, color: o.color, glow: o.glow * 16, size: 10 }); }
          s.text(stage, s.W / 2, s.H - s.fs(12), { size: 11, weight: 650, color: C.text, maxW: s.W * 0.94 });
          void n;
        },
      };
    },
    caption: 'Instagram\'s famously lean stack: the original image goes to <b>object storage</b>, a metadata row goes to sharded <b>Postgres</b>, and a <b>queue</b> hands resizing to workers that write each variant once. Every view is then a cheap <b>CDN</b> hit. Feeds are precomputed per follower, so posting does the work and scrolling stays fast.',
  },

  // ------------------------------------------------------------------------
  youtube: {
    title: 'Transcode once into a ladder, then adapt bitrate per viewer',
    aspect: [0.6, 1.35],
    setup(s) {
      s.slider('bw', { label: 'Viewer bandwidth', min: 1, max: 30, value: 12, fmt: (v) => `${v} Mbps` });
      const LADDER = [['2160p', 20, '#ef4444'], ['1080p', 8, '#f97316'], ['720p', 5, '#f59e0b'], ['480p', 2.5, '#eab308'], ['240p', 0.7, '#84cc16']];
      const chunks = Array.from({ length: 8 }, (_, i) => ({ i, done: new Set() }));
      let buffer = 6, q = 1, stall = 0, played = 0, history = [];
      // transcode farm: each chunk × rung is a job
      s.every(0.12, () => {
        const c2 = chunks.find((ch) => ch.done.size < LADDER.length);
        if (!c2) { chunks.forEach((ch) => ch.done.clear()); return; }
        const r = [...LADDER.keys()].find((k) => !c2.done.has(k));
        c2.done.add(r);
      });
      return {
        update(dt) {
          const bw = s.state.bw;
          // ABR: pick the highest rung that fits 80% of bandwidth, step down fast if buffer low
          const fit = LADDER.findIndex(([, rate]) => rate <= bw * 0.8);
          let target = fit < 0 ? LADDER.length - 1 : fit;
          if (buffer < 2) target = Math.min(LADDER.length - 1, target + 1);
          if (target !== q) { if (target > q || Math.random() < dt * 1.5) q = target; }
          const rate = LADDER[q][1];
          buffer += dt * (bw / rate) - (stall > 0 ? 0 : dt);
          if (buffer <= 0) { buffer = 0; stall = 1; } else if (stall > 0 && buffer > 1.5) stall = 0;
          buffer = Math.min(buffer, 12);
          if (!stall) played += dt;
          history.push(q); if (history.length > 240) history.shift();
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          // left/top: upload → chunks → transcode ladder
          const tx = s.W * 0.04, ty = s.H * 0.07, tw = P ? s.W * 0.92 : s.W * 0.46;
          s.text('upload → split into chunks → transcode each chunk into every rung (in parallel)', tx, ty, { size: 9.5, mono: true, align: 'left', color: C.text3, maxW: tw });
          const cw = (tw - 60) / chunks.length, rh = s.fs(16);
          LADDER.forEach(([name, , col], r) => {
            const y = ty + s.fs(16) + r * (rh + 3);
            s.text(name, tx, y + rh / 2, { size: 9, mono: true, align: 'left', color: col, weight: 700 });
            chunks.forEach((ch, k) => { s.rr(tx + 48 + k * cw, y, cw - 3, rh, 3); c.fillStyle = ch.done.has(r) ? col : C.faint; c.fill(); });
          });
          // player
          const px = P ? s.W * 0.04 : s.W * 0.55, py = P ? s.H * 0.4 : s.H * 0.08, pw = P ? s.W * 0.92 : s.W * 0.41, ph = pw * 0.5625;
          s.rr(px, py, pw, ph, 12); c.fillStyle = '#05050a'; c.fill();
          const [qn, , qc] = LADDER[q];
          // pseudo-video: blocky gradient whose block size reflects quality
          const blocks = [40, 24, 16, 10, 6][q];
          for (let yy = 0; yy < ph; yy += ph / blocks * 1.0) for (let xx = 0; xx < pw; xx += pw / (blocks * 1.78)) {
            const v = Math.sin(xx * 0.02 + t * 0.8) + Math.cos(yy * 0.03 - t * 0.6);
            c.fillStyle = `hsl(${200 + v * 40}, 70%, ${28 + v * 12}%)`; c.fillRect(px + xx, py + yy, pw / (blocks * 1.78) + 1, ph / blocks + 1);
          }
          if (stall) { c.fillStyle = 'rgba(0,0,0,.55)'; c.fillRect(px, py, pw, ph); s.circle(px + pw / 2, py + ph / 2, 16 * s.u, { color: '#fff', fill: false, dash: [6, 6], lw: 3 }); s.text('buffering…', px + pw / 2, py + ph / 2 + 30 * s.u, { size: 11, color: '#fff', weight: 700 }); }
          s.pill(qn, px + pw - 40, py + 18, { color: qc, solid: true, size: 9.5 });
          // buffer bar
          s.bar(px, py + ph + 8, pw, 6, played % 60 / 60, { color: '#ef4444', bg: C.faint });
          s.bar(px + (played % 60 / 60) * pw, py + ph + 8, pw * Math.min(1 - (played % 60) / 60, buffer / 60), 6, 1, { color: s.rgba('#ffffff', 0.4), bg: 'transparent' });
          s.text(`buffer ${buffer.toFixed(1)} s`, px, py + ph + s.fs(26), { size: 10, mono: true, align: 'left', color: buffer < 2 ? C.bad : C.text2 });
          // quality history
          const hx = px, hy = py + ph + s.fs(40), hw = pw, hh = s.fs(40);
          c.beginPath(); history.forEach((v, i) => { const x = hx + (i / 239) * hw, y = hy + (v / 4) * hh; i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.strokeStyle = qc; c.lineWidth = 2; c.stroke();
          s.text('quality over time ↑ better', hx + hw, hy - 4, { size: 8.5, mono: true, align: 'right', color: C.text3 });
        },
      };
    },
    caption: 'An upload is split into <b>chunks</b>, and a transcoding farm encodes each chunk into a whole <b>bitrate ladder</b> in parallel, a DAG of thousands of jobs. Playback uses <b>adaptive bitrate streaming</b>: the player keeps a buffer and, chunk by chunk, picks the highest rung its bandwidth can sustain. Drag the bandwidth down and watch it step down instead of stalling.',
  },
};
