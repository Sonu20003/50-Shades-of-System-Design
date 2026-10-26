// Appendices
const TAU = Math.PI * 2;

function wrap(s, text, x, y, maxW, lh, o = {}) {
  const c = s.ctx; c.save();
  c.font = `${o.weight || 500} ${s.fs(o.size || 11)}px Inter, sans-serif`;
  const words = String(text).split(/\s+/); let line = '', yy = y, lines = 0;
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (c.measureText(test).width > maxW && line) { s.text(line, x, yy, { ...o, align: o.align || 'left' }); line = w; yy += lh; lines++; if (o.maxLines && lines >= o.maxLines) { c.restore(); return yy; } }
    else line = test;
  }
  if (line) s.text(line, x, yy, { ...o, align: o.align || 'left' });
  c.restore();
  return yy + lh;
}

export default {
  // ------------------------------------------------------------------------
  'a-numbers-to-know': {
    title: 'Latency numbers, felt: if an L1 hit took one second…',
    aspect: [0.62, 1.4],
    setup(s) {
      if (!s.state.scale) s.state.scale = 'log';
      s.seg('scale', [['log', 'Log scale'], ['linear', 'Linear scale (the honest one)']], () => {});
      const ROWS = [['L1 cache reference', 1, '1 s'], ['L2 cache reference', 4, '4 s'], ['Main memory reference', 100, '1.5 min'], ['Compress 1 KB', 2e3, '33 min'], ['Read 1 MB from RAM', 5e3, '1.5 h'], ['SSD random read', 1.6e4, '4.5 h'], ['Datacenter round-trip', 5e5, '6 days'], ['HDD seek', 1e7, '4 months'], ['CA ↔ Netherlands round-trip', 1.5e8, '5 years']];
      const disp = ROWS.map(() => 0);
      let t0 = 0;
      return {
        update(dt, t) {
          if (!t0) t0 = t;
          const lin = s.state.scale === 'linear';
          ROWS.forEach(([, ns], i) => {
            const target = lin ? ns / 1.5e8 : (Math.log10(ns) + 0.3) / 8.5;
            const started = t - t0 > i * 0.25;
            disp[i] += ((started ? target : 0) - disp[i]) * (1 - Math.exp(-dt * 5));
          });
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const x0 = s.W * 0.04, labelW = P ? s.W * 0.92 : s.W * 0.3, bx = P ? x0 : x0 + labelW, bw = P ? s.W * 0.92 : s.W * 0.6;
          const y0 = s.H * 0.06, rh = (s.H * 0.86) / ROWS.length;
          ROWS.forEach(([name, ns, human], i) => {
            const y = y0 + i * rh;
            const col = `hsl(${140 - i * 17}, 75%, 55%)`;
            const ly = P ? y + rh * 0.24 : y + rh / 2;
            s.text(name, x0, ly, { size: P ? 10 : 11, weight: 600, align: 'left', maxW: labelW - 10 });
            const by = P ? y + rh * 0.48 : y + rh * 0.25, bh = P ? rh * 0.36 : rh * 0.5;
            s.rr(bx, by, bw, bh, 5); c.fillStyle = C.faint; c.fill();
            if (disp[i] > 0.001) { s.rr(bx, by, Math.max(2, bw * disp[i]), bh, 5); c.fillStyle = col; c.fill(); }
            const lab = `${ns >= 1e6 ? ns / 1e6 + ' ms' : ns >= 1e3 ? ns / 1e3 + ' µs' : ns + ' ns'}  ≈  ${human}`;
            s.text(lab, bx + Math.min(bw - 4, bw * disp[i] + 8), by + bh / 2, { size: 9.5, mono: true, align: bw * disp[i] + 8 > bw - 150 ? 'right' : 'left', color: bw * disp[i] + 8 > bw - 150 ? '#000' : C.text2, weight: 700 });
          });
          if (s.state.scale === 'linear') s.pill('on a linear scale everything but the network is invisible', s.W / 2, s.H - s.fs(12), { color: C.warn, size: 9 });
          else s.text('human time = real time × 10⁹', s.W / 2, s.H - s.fs(12), { size: 10, mono: true, color: C.text3 });
          void t;
        },
      };
    },
    caption: 'Multiply every latency by a billion and the hierarchy becomes visceral: an L1 hit is a heartbeat, RAM is a coffee break, an SSD read is an afternoon, a datacenter round-trip is most of a week, and crossing an ocean is five years. Flip to the <b>linear</b> scale and only the network remains visible. That is why caching, locality and fewer round-trips win.',
  },

  // ------------------------------------------------------------------------
  'b-interview-playbook': {
    title: 'Same prompt, two candidates: what the rubric actually rewards',
    aspect: [0.62, 1.35],
    setup(s) {
      if (!s.state.who) s.state.who = 'strong';
      s.seg('who', [['strong', 'Strong candidate'], ['weak', 'Weak candidate']], () => s.restart());
      const DIM = ['Requirements', 'Estimation', 'High-level design', 'Deep dive', 'Trade-offs', 'Communication'];
      const STRONG = [
        [1, 'Before drawing: read-heavy? how many URLs/day? custom aliases?', { 0: 0.5, 5: 0.3 }],
        [4, 'Non-functional: p99 redirect < 50 ms, 99.9% available, links live 5 years.', { 0: 0.4 }],
        [8, '100M new URLs/month ≈ 40 writes/s; 100:1 reads ≈ 4k/s; ~5 TB.', { 1: 0.8 }],
        [14, 'API: POST /urls, GET /{code} → 301. Table: code PK, long_url, created_at.', { 2: 0.3 }],
        [20, 'Start simple: one service + Postgres. Walk the read path and the write path.', { 2: 0.6, 5: 0.3 }],
        [28, 'Hard part is ID generation: base62 of a counter vs hash + collision check.', { 3: 0.8 }],
        [36, 'Counter is a hot spot → pre-allocate ranges per server. Cost: gaps in IDs.', { 3: 0.2, 4: 0.6 }],
        [41, 'Reads dominate → cache hot codes, then replicas. Shard by code only if writes demand it.', { 4: 0.4, 5: 0.3 }],
      ];
      const WEAK = [
        [1, 'OK so we need Kafka, Kubernetes and microservices — let me draw.', { 2: 0.2, 0: -0.2 }],
        [9, '…', {}],
        [15, 'And Cassandra, because it scales. And a cache. Maybe two caches.', { 2: 0.2, 4: -0.2 }],
        [23, '(silently draws boxes for 6 minutes)', { 5: -0.3 }],
        [30, 'Interviewer: what is the expected traffic? — Uh, a lot?', { 1: 0.05 }],
        [38, 'Interviewer: how do you generate short codes? — Random, it\'s fine.', { 3: 0.1 }],
        [44, 'Out of time. (No trade-offs named, no numbers, no deep dive.)', {}],
      ];
      const script = s.state.who === 'strong' ? STRONG : WEAK;
      const score = DIM.map(() => 0);
      let minute = 0, k = 0;
      return {
        update(dt) {
          minute += dt * 3.2;
          while (k < script.length && script[k][0] <= minute) { for (const [d, v] of Object.entries(script[k][2])) score[d] = Math.max(0, Math.min(1, score[d] + v)); k++; }
          if (minute > 52) { minute = 0; k = 0; score.fill(0); }
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          const tx = s.W * 0.04, tw = P ? s.W * 0.92 : s.W * 0.52, ty = s.H * 0.07;
          s.text(`⏱ ${Math.min(45, Math.floor(minute))} / 45 min — "Design a URL shortener"`, tx, ty, { size: 11, weight: 700, align: 'left', color: C.text });
          s.bar(tx, ty + s.fs(12), tw, 5, Math.min(1, minute / 45), { color: s.state.who === 'strong' ? C.ok : C.bad });
          let y = ty + s.fs(34);
          script.slice(0, k).slice(P ? -4 : -7).forEach(([m, line]) => {
            s.text(`${String(m).padStart(2, '0')}′`, tx, y, { size: 9.5, mono: true, align: 'left', color: C.text3 });
            y = wrap(s, line, tx + 30, y, tw - 34, s.fs(15), { size: 10.5, color: line.startsWith('Interviewer') ? C.warn : C.text, maxLines: 3 }) + 4;
          });
          // rubric
          const rx = P ? s.W * 0.04 : s.W * 0.6, ry = P ? s.H * 0.6 : s.H * 0.12, rw = P ? s.W * 0.92 : s.W * 0.36;
          s.text('rubric', rx, ry - s.fs(10), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          DIM.forEach((d, i) => {
            const yy = ry + i * s.fs(P ? 24 : 34);
            s.text(d, rx, yy + 4, { size: 10.5, align: 'left', color: C.text2 });
            s.bar(rx + rw * 0.48, yy - 2, rw * 0.52, s.fs(10), score[i], { color: score[i] > 0.6 ? C.ok : score[i] > 0.3 ? C.warn : C.bad });
          });
          const total = score.reduce((a, b) => a + b, 0) / DIM.length;
          s.text(total > 0.6 ? 'Hire signal' : total > 0.35 ? 'Borderline' : 'No hire signal', rx, ry + DIM.length * s.fs(P ? 24 : 34) + s.fs(8), { size: 15, weight: 700, display: true, align: 'left', color: total > 0.6 ? C.ok : total > 0.35 ? C.warn : C.bad });
        },
      };
    },
    caption: 'There is no "right answer" to a design interview. The rubric rewards <b>process</b>: clarify before drawing, put numbers on it, start simple, go deep on the genuinely hard part, and say what each choice costs. The weak candidate draws an impressive pile of technology and scores almost nothing, because nothing was justified.',
  },

  // ------------------------------------------------------------------------
  'c-performance-and-cost': {
    title: 'Tail at scale: why p99 dominates once you fan out',
    aspect: [0.6, 1.3],
    setup(s) {
      s.slider('n', { label: 'Backends per request', min: 1, max: 100, value: 20 });
      const lat = () => (Math.random() < 0.01 ? s.rand(150, 400) : Math.exp(Math.log(12) + 0.35 * (Math.random() + Math.random() + Math.random() - 1.5) * 2)); // ms
      let round = null; const results = [];
      const fire = () => { const n = s.state.n; const ls = Array.from({ length: n }, lat); round = { ls, t: 0, max: Math.max(...ls) }; results.push(round.max); if (results.length > 60) results.shift(); };
      s.every(1.6, fire, { now: true });
      const sample = Array.from({ length: 3000 }, lat).sort((a, b) => a - b);
      const p = (q) => sample[Math.floor(q * (sample.length - 1))];
      return {
        update(dt) { if (round) round.t += dt; },
        draw(c) {
          const C = s.C, P = s.portrait, n = s.state.n;
          // histogram (log x)
          const hx = s.W * 0.05, hy = s.H * 0.08, hw = P ? s.W * 0.9 : s.W * 0.42, hh = s.H * (P ? 0.22 : 0.4);
          const bins = 40, X = (ms) => hx + ((Math.log10(ms) - 0.5) / 2.3) * hw;
          const counts = new Array(bins).fill(0); sample.forEach((v) => { const b = Math.floor(((Math.log10(v) - 0.5) / 2.3) * bins); if (b >= 0 && b < bins) counts[b]++; });
          const mx = Math.max(...counts);
          counts.forEach((v, i) => { const bh = Math.max(v ? 2 : 0, (Math.sqrt(v) / Math.sqrt(mx)) * hh); c.fillStyle = s.rgba(C.pc, 0.75); c.fillRect(hx + (i / bins) * hw, hy + hh - bh, hw / bins - 1, bh); });
          [['p50', 0.5, C.ok], ['p99', 0.99, C.bad]].forEach(([l, q, col]) => { const x = X(p(q)); s.line(x, hy - 6, x, hy + hh, { color: col, width: 2, dash: [4, 3] }); s.pill(`${l} ${Math.round(p(q))}ms`, x, hy - s.fs(8), { color: col, solid: true, size: 8.5 }); });
          s.text('one backend\'s latency (log scale)', hx, hy + hh + s.fs(14), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          // fan-out round
          const fx = P ? s.W * 0.5 : s.W * 0.76, fy = P ? s.H * 0.5 : s.H * 0.34, R = Math.min(P ? s.W * 0.36 : s.W * 0.18, P ? s.H * 0.14 : s.H * 0.28);
          s.circle(fx, fy, 14 * s.u, { color: C.violet, tint: 0.3, label: 'req', size: 9 });
          if (round) round.ls.forEach((l, i) => {
            const a = (i / round.ls.length) * TAU - Math.PI / 2, x = fx + Math.cos(a) * R, y = fy + Math.sin(a) * R;
            const slow = l > 100, done = round.t * 140 > l;
            s.line(fx, fy, x, y, { color: slow ? s.rgba(C.bad, 0.6) : C.faint, width: slow ? 2 : 1 });
            s.circle(x, y, (n > 50 ? 3 : 5) * s.u, { color: slow ? C.bad : done ? C.ok : C.text3, fill: slow ? C.bad : done ? C.ok : 'transparent', glow: slow ? 12 : 0 });
          });
          const pSlow = 1 - Math.pow(0.99, n);
          const ty = P ? s.H * 0.76 : s.H * 0.68;
          s.text(`P(request hits ≥1 p99-slow backend) = 1 − 0.99^${n} = ${(pSlow * 100).toFixed(0)}%`, s.W * 0.05, ty, { size: 12, weight: 700, align: 'left', color: pSlow > 0.5 ? C.bad : pSlow > 0.15 ? C.warn : C.ok, maxW: s.W * 0.9 });
          // recent request latencies
          const gx = s.W * 0.05, gy = ty + s.fs(16), gw = s.W * 0.9, gh = s.H - gy - s.fs(10);
          results.forEach((v, i) => { const h = Math.min(1, v / 400) * gh; c.fillStyle = v > 100 ? C.bad : C.ok; c.fillRect(gx + (i / 60) * gw, gy + gh - h, gw / 60 - 2, h); });
        },
      };
    },
    caption: 'A request that fans out to N backends is only as fast as the <b>slowest</b> one. If each backend is slow just 1% of the time (its p99), a request touching 100 of them hits a slow one about 63% of the time. That is why tail latency, not the average, sets user experience at scale, and why hedged requests and tight p99s matter.',
  },

  // ------------------------------------------------------------------------
  'd-glossary': {
    title: 'The glossary as a constellation — tap a term',
    aspect: [0.62, 1.3],
    setup(s) {
      let terms = [], sel = null, ready = false;
      const COLORS = {};
      Promise.all([fetch('data/glossary.json').then((r) => r.json()), fetch('data/manifest.json').then((r) => r.json())]).then(([g, m]) => {
        const partColor = (slug) => { const d = m.docs.find((x) => x.slug === slug); if (!d) return '#94a3b8'; return typeof d.part === 'number' ? m.parts[d.part - 1].color : d.color; };
        terms = g.map((x) => ({ ...x, col: partColor(x.home), x: Math.random(), y: Math.random(), vx: (Math.random() - 0.5) * 0.02, vy: (Math.random() - 0.5) * 0.02, r: 0 }));
        m.parts.forEach((p) => (COLORS[p.color] = p.name));
        ready = true; sel = terms.find((x) => x.term === 'Consistent hashing') || terms[0];
      }).catch(() => {});
      const strip = (h) => h.replace(/<[^>]+>/g, '');
      return {
        update(dt) {
          terms.forEach((p) => {
            p.x += p.vx * dt; p.y += p.vy * dt;
            if (p.x < 0.03 || p.x > 0.97) p.vx *= -1; if (p.y < 0.03 || p.y > 0.97) p.vy *= -1;
            p.r += ((p === sel ? 1 : 0) - p.r) * (1 - Math.exp(-dt * 6));
          });
        },
        tap(x, y) {
          if (!ready) return;
          const area = this.area;
          let best = null, bd = 1e9;
          terms.forEach((p) => { const px = area.x + p.x * area.w, py = area.y + p.y * area.h; const d = Math.hypot(px - x, py - y); if (d < bd) { bd = d; best = p; } });
          if (best && bd < 40) sel = best;
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          if (!ready) { s.text('loading glossary…', s.W / 2, s.H / 2, { size: 12, color: C.text3 }); return; }
          const area = this.area = { x: 10, y: 10, w: s.W - 20, h: s.H * (P ? 0.62 : 0.66) };
          // links between terms of the same chapter
          for (let i = 0; i < terms.length; i++) for (let j = i + 1; j < terms.length; j++) if (terms[i].home && terms[i].home === terms[j].home) { const a = terms[i], b = terms[j]; s.line(area.x + a.x * area.w, area.y + a.y * area.h, area.x + b.x * area.w, area.y + b.y * area.h, { color: s.rgba(a.col, 0.18 + (a === sel || b === sel ? 0.5 : 0)) }); }
          terms.forEach((p) => {
            const x = area.x + p.x * area.w, y = area.y + p.y * area.h;
            s.circle(x, y, (3 + p.r * 5) * s.u, { color: p.col, fill: p.col, stroke: false, glow: 6 + p.r * 16 });
            if (!P || p.r > 0.5) s.text(p.term.length > 22 ? p.term.slice(0, 20) + '…' : p.term, x, y - (8 + p.r * 6) * s.u, { size: 8.5 + p.r * 3, weight: p.r > 0.5 ? 800 : 500, color: p.r > 0.5 ? C.text : C.text3, alpha: 0.55 + p.r * 0.45 });
          });
          if (sel) {
            const bx = s.W * 0.04, by = area.y + area.h + 10, bw = s.W * 0.92;
            s.rr(bx, by, bw, s.H - by - 8, 12); c.fillStyle = C.panel; c.fill(); c.strokeStyle = sel.col; c.lineWidth = 1.5; c.stroke();
            s.text(sel.term, bx + 14, by + s.fs(18), { size: 14, weight: 800, align: 'left', color: sel.col, display: true });
            const ey = wrap(s, strip(sel.def).replace(/\s*Ch \d+\s*$/, ''), bx + 14, by + s.fs(40), bw - 28, s.fs(16), { size: 11, color: C.text, maxLines: P ? 4 : 3 });
            if (sel.homeLabel) s.text(`deep dive: ${sel.homeLabel} · ${sel.homeTitle}`, bx + 14, ey + 2, { size: 9.5, mono: true, align: 'left', color: C.text3, maxW: bw - 28 });
          }
        },
      };
    },
    caption: 'Every term in the book, floating as a constellation and coloured by the part that explains it; lines join terms taught in the same chapter. <b>Tap any star</b> to read its definition. Inside the chapters, these terms are underlined: tap one while reading to get the same definition without losing your place.',
  },

  // ------------------------------------------------------------------------
  'e-further-reading': {
    title: 'Fifty years of ideas this book stands on',
    aspect: [0.6, 1.5],
    setup(s) {
      const PAPERS = [[1970, 'Codd — A Relational Model of Data', 'the relational model'], [1978, 'Lamport — Time, Clocks, and the Ordering of Events', 'happens-before'], [1985, 'Fischer, Lynch & Paterson — FLP', 'consensus impossibility'], [1987, 'Garcia-Molina & Salem — Sagas', 'compensation'], [1995, 'Berenson et al. — A Critique of ANSI SQL Isolation', 'isolation anomalies'], [1996, "O'Neil et al. — The LSM-Tree", 'write-optimized storage'], [1997, 'Karger et al. — Consistent Hashing', 'the ring'], [2001, 'Lamport — Paxos Made Simple', 'consensus'], [2002, 'Gilbert & Lynch — CAP proof', 'CAP'], [2004, 'Dean & Ghemawat — MapReduce', 'batch at scale'], [2006, 'Chang et al. — Bigtable', 'wide-column'], [2007, 'DeCandia et al. — Dynamo', 'leaderless, quorums'], [2011, 'Shapiro et al. — CRDTs', 'conflict-free merge'], [2012, 'Corbett et al. — Spanner', 'TrueTime'], [2013, 'Dean & Barroso — The Tail at Scale', 'p99 matters'], [2013, 'Nishtala et al. — Scaling Memcache at Facebook', 'caching at scale'], [2014, 'Ongaro & Ousterhout — Raft', 'understandable consensus'], [2016, 'Athanassoulis et al. — The RUM Conjecture', 'read/update/memory'], [2017, 'Kleppmann — Designing Data-Intensive Applications', 'the textbook']];
      let head = 1968;
      return {
        update(dt) { head += dt * 4.2; if (head > 2032) head = 1968; },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          const Y0 = 1968, Y1 = 2020;
          if (P) {
            const x = s.W * 0.18, y0 = s.H * 0.04, y1 = s.H * 0.96;
            const Y = (yr) => y0 + ((yr - Y0) / (Y1 - Y0)) * (y1 - y0);
            s.line(x, y0, x, y1, { color: C.line, width: 2 });
            for (let yr = 1970; yr <= 2020; yr += 10) s.text(String(yr), x - 10, Y(yr), { size: 9, mono: true, align: 'right', color: C.text3 });
            s.line(x - 8, Y(Math.min(head, Y1)), s.W * 0.96, Y(Math.min(head, Y1)), { color: s.rgba(C.pc, 0.6), dash: [4, 4] });
            const used = [];
            PAPERS.forEach(([yr, title, tag], i) => {
              if (yr > head) return;
              let y = Y(yr); while (used.some((u) => Math.abs(u - y) < s.fs(17))) y += s.fs(17); used.push(y);
              const fresh = head - yr < 1.5;
              s.circle(x, Y(yr), (fresh ? 7 : 4.5) * s.u, { color: C.pc, fill: C.pc, glow: fresh ? 18 : 4 });
              s.line(x, Y(yr), x + 14, y, { color: C.faint });
              s.text(`${yr} · ${title}`, x + 18, y, { size: 9.5, align: 'left', weight: fresh ? 750 : 500, color: fresh ? C.text : C.text2, maxW: s.W * 0.76 });
              void tag; void i;
            });
            return;
          }
          const y = s.H * 0.5, x0 = s.W * 0.04, x1 = s.W * 0.96;
          const X = (yr) => x0 + ((yr - Y0) / (Y1 - Y0)) * (x1 - x0);
          s.line(x0, y, x1, y, { color: C.line, width: 2 });
          for (let yr = 1970; yr <= 2020; yr += 10) { s.line(X(yr), y - 5, X(yr), y + 5, { color: C.text3 }); s.text(String(yr), X(yr), y + s.fs(18), { size: 9.5, mono: true, color: C.text3 }); }
          s.line(X(Math.min(head, Y1)), y - s.H * 0.42, X(Math.min(head, Y1)), y + s.H * 0.42, { color: s.rgba(C.pc, 0.5), dash: [4, 4] });
          PAPERS.forEach(([yr, title, tag], i) => {
            if (yr > head) return;
            const up = i % 2 === 0, lvl = Math.floor(i / 2) % 4;
            const ly = up ? y - s.fs(40) - lvl * s.fs(38) : y + s.fs(44) + lvl * s.fs(38);
            const fresh = head - yr < 1.5;
            s.line(X(yr), y, X(yr), ly + (up ? 8 : -8), { color: C.faint });
            s.circle(X(yr), y, (fresh ? 7 : 4.5) * s.u, { color: C.pc, fill: C.pc, glow: fresh ? 18 : 4 });
            const short = title.split(' — ');
            s.text(`${yr} ${short[0]}`, X(yr), ly - 6, { size: 9, mono: true, color: C.text3 });
            s.text(short[1] || title, X(yr), ly + 8, { size: 10, weight: fresh ? 750 : 600, color: fresh ? C.text : C.text2, maxW: s.W * 0.16 });
            void tag;
          });
          void t;
        },
      };
    },
    caption: 'Almost every chapter in this book rests on a handful of papers. Watch them land in order: logical time in 1978, the impossibility of consensus in 1985, Dynamo and Bigtable in the mid-2000s, Spanner, Raft, and the tail at scale. Appendix E tells you which ones to read first. Starred entries are the best starting points.',
  },
};
