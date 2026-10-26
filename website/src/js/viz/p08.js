// Part VIII — Asynchronous & Event-Driven Systems
const TAU = Math.PI * 2;

export default {
  // ------------------------------------------------------------------------
  'ch37-message-queues-and-brokers': {
    title: 'Queues: buffering bursts, competing consumers, retries and the DLQ',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.ack) s.state.ack = 'manual';
      s.seg('ack', [['manual', 'Ack after processing (at-least-once)'], ['auto', 'Auto-ack on delivery (at-most-once)']], () => s.restart());
      const manual = s.state.ack === 'manual';
      s.button('🌊 Burst of 20', () => { for (let i = 0; i < 20; i++) s.after(i * 0.04, produce); }, { cls: 'primary' });
      s.button('💥 Kill a busy consumer', () => { const c2 = consumers.find((c) => c.job && c.up); if (c2) { c2.up = false; const j = c2.job; c2.job = null; if (manual) { j.tries++; queue.unshift(j); note = `Consumer died mid-job → #${j.id} un-acked → redelivered`; } else { lost++; note = `Consumer died mid-job → #${j.id} was auto-acked → LOST`; } s.after(2.5, () => (c2.up = true)); } }, { cls: 'danger' });
      const queue = []; const dlq = []; let id = 0, done = 0, lost = 0, note = '';
      const prod = { x: 0, y: 0 }, qbox = { x: 0, y: 0 };
      const consumers = [0, 1, 2].map((i) => ({ i, x: 0, y: 0, job: null, left: 0, up: true }));
      function produce() { const m = { id: ++id, poison: Math.random() < 0.08, tries: 0, color: `hsl(${(id * 47) % 360} 80% 62%)` }; s.spawn({ from: prod, to: qbox, dur: 0.4, r: 3.5 * s.u, color: m.poison ? '#ef4444' : '#a78bfa', onDone: () => queue.push(m) }); }
      s.every(0.55, produce);
      return {
        layout() {
          const P = s.portrait;
          [prod.x, prod.y] = P ? [s.W / 2, s.H * 0.07] : [s.W * 0.07, s.H * 0.42];
          [qbox.x, qbox.y] = P ? [s.W / 2, s.H * 0.27] : [s.W * 0.36, s.H * 0.42];
          consumers.forEach((c, i) => { [c.x, c.y] = P ? [s.W * (0.18 + i * 0.32), s.H * 0.5] : [s.W * 0.7, s.H * (0.15 + i * 0.27)]; });
        },
        update(dt) {
          consumers.forEach((c) => {
            if (!c.up) return;
            if (!c.job && queue.length) { c.job = queue.shift(); c.left = c.job.poison ? 0.8 : s.rand(0.7, 1.4); s.spawn({ from: qbox, to: c, dur: 0.3, r: 3.5 * s.u, color: c.job.poison ? '#ef4444' : '#a78bfa' }); }
            if (c.job) {
              c.left -= dt;
              if (c.left <= 0) {
                const j = c.job; c.job = null;
                if (j.poison) {
                  j.tries++;
                  if (j.tries >= 3) { dlq.push(j); note = `#${j.id} failed 3× → moved to the dead-letter queue`; s.spawn({ from: c, to: () => [s.portrait ? s.W * 0.5 : s.W * 0.36, s.portrait ? s.H * 0.73 : s.H * 0.86], dur: 0.6, r: 4 * s.u, color: '#ef4444' }); }
                  else { queue.push(j); note = `#${j.id} threw → nack → redelivered (attempt ${j.tries + 1})`; s.spawn({ from: c, to: qbox, dur: 0.4, r: 3.5 * s.u, color: '#f59e0b', arc: 0.25 }); }
                } else done++;
              }
            }
          });
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          consumers.forEach((cn) => s.line(qbox.x, qbox.y, cn.x, cn.y, { color: C.faint, curve: P ? 'v' : true }));
          s.line(prod.x, prod.y, qbox.x, qbox.y, { color: C.faint });
          s.drawMovers();
          s.box(prod.x, prod.y, 78 * s.u, 32 * s.u, { label: 'Producer', color: C.violet, size: 10.5 });
          // queue as a tube of messages
          const qw = (P ? 200 : 170) * s.u, qh = 40 * s.u;
          s.box(qbox.x, qbox.y, qw, qh, { color: C.amber, tint: 0.06, label: '' });
          const cap = 14, shown = queue.slice(0, cap);
          shown.forEach((m, i) => { const x = qbox.x + qw / 2 - 10 * s.u - i * ((qw - 20 * s.u) / cap); s.rr(x - 5 * s.u, qbox.y - 12 * s.u, 9 * s.u, 24 * s.u, 3); c.fillStyle = m.poison ? C.bad : m.color; c.fill(); });
          s.text(`queue depth ${queue.length}`, qbox.x, qbox.y + qh / 2 + s.fs(12), { size: 10, mono: true, color: queue.length > 10 ? C.warn : C.text2, weight: 700 });
          consumers.forEach((cn) => {
            s.box(cn.x, cn.y, (P ? 92 : 104) * s.u, 42 * s.u, { label: cn.up ? `Consumer ${cn.i + 1}` : 'DEAD', sub: cn.job ? `working #${cn.job.id}` : cn.up ? 'idle' : 'restarting…', color: !cn.up ? C.bad : cn.job ? (cn.job.poison ? C.bad : C.ok) : C.cyan, dash: cn.up ? null : [4, 3], progress: cn.job ? 1 - cn.left / 1.4 : null, size: 10.5 });
          });
          const dx = P ? s.W * 0.5 : s.W * 0.36, dy = P ? s.H * 0.73 : s.H * 0.86;
          s.box(dx, dy, (P ? 150 : 130) * s.u, 30 * s.u, { label: `DLQ: ${dlq.length} poison`, color: C.bad, tint: 0.1, size: 10.5 });
          const y = s.H - s.fs(30);
          s.text(`processed ${done} · lost ${lost}`, s.W * 0.04, y, { size: 13, weight: 700, align: 'left', color: lost ? C.bad : C.ok, display: true });
          if (note) s.text(note, s.W * 0.04, y + s.fs(18), { size: 10, mono: true, align: 'left', color: C.text2, maxW: s.W * 0.92 });
        },
      };
    },
    caption: 'A queue <b>decouples</b> producer speed from consumer speed: bursts pile up and drain later. Consumers <b>compete</b> for messages, so you scale by adding workers. Acking only after the work is done gives <b>at-least-once</b> delivery, which means redeliveries happen and handlers must be idempotent. Messages that keep failing go to a <b>dead-letter queue</b> instead of poisoning the line.',
  },

  // ------------------------------------------------------------------------
  'ch38-the-log-kafka': {
    title: 'Kafka: partitions, offsets, consumer groups and replay',
    aspect: [0.6, 1.3],
    setup(s) {
      if (!s.state.n) s.state.n = 2;
      s.seg('n', [[1, '1 consumer'], [2, '2 consumers'], [3, '3 consumers'], [4, '4 consumers']], () => rebalance());
      s.button('⏪ Replay: new group from offset 0', () => { replay = { offs: [0, 0, 0], t: 0 }; }, { cls: 'primary' });
      const PARTS = 3, COLORS = ['#a78bfa', '#22d3ee', '#f59e0b', '#f472b6'];
      const logs = [[], [], []];
      let offs = [0, 0, 0], assign = [], rebalancing = 0, replay = null;
      const KEYS = ['user-17', 'user-42', 'user-08', 'user-99', 'user-23'];
      function rebalance() { rebalancing = 1.2; assign = []; s.after(1.2, () => { assign = Array.from({ length: PARTS }, (_, p) => p % s.state.n); }); }
      assign = Array.from({ length: PARTS }, (_, p) => p % s.state.n);
      s.every(0.32, () => {
        const key = s.pick(KEYS); const p = KEYS.indexOf(key) % PARTS;
        logs[p].push({ key, t: 0 });
      });
      let acc = 0;
      return {
        update(dt) {
          logs.forEach((l) => l.forEach((m) => (m.t = Math.min(1, m.t + dt * 3))));
          acc += dt;
          if (acc > 0.42) {
            acc = 0;
            if (!rebalancing) for (let p = 0; p < PARTS; p++) if (assign[p] != null && offs[p] < logs[p].length) offs[p]++;
            if (replay) for (let p = 0; p < PARTS; p++) if (replay.offs[p] < logs[p].length) replay.offs[p] += 2;
          }
          rebalancing = Math.max(0, rebalancing - dt);
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          const lx = s.W * (P ? 0.04 : 0.16), lw = s.W * (P ? 0.92 : 0.6), y0 = s.H * (P ? 0.14 : 0.18), gap = s.H * (P ? 0.17 : 0.22);
          const cell = Math.max(10, Math.min(24 * s.u, lw / 26));
          for (let p = 0; p < PARTS; p++) {
            const y = y0 + p * gap;
            if (P) s.text(`partition ${p}`, lx, y - cell - s.fs(18), { size: 9.5, mono: true, align: 'left', color: C.text3 }); else s.text(`partition ${p}`, lx - 10, y, { size: 9.5, mono: true, align: 'right', color: C.text3 });
            s.rr(lx, y - cell * 0.6, lw, cell * 1.2, 6); c.fillStyle = C.faint; c.fill();
            const L = logs[p], maxShow = Math.floor(lw / cell) - 1, start = Math.max(0, L.length - maxShow);
            for (let i = start; i < L.length; i++) {
              const x = lx + 4 + (i - start) * cell, m = L[i];
              const read = i < offs[p];
              s.rr(x, y - cell * 0.45, cell - 3, cell * 0.9, 3); c.fillStyle = s.rgba(COLORS[KEYS.indexOf(m.key) % 4], read ? 0.35 : 0.95); c.globalAlpha = m.t; c.fill(); c.globalAlpha = 1;
              if (cell > 16 && (i % 5 === 0)) s.text(String(i), x + cell / 2 - 1, y + cell * 0.95, { size: 7.5, mono: true, color: C.text3 });
            }
            // consumer offset pointer
            const ox = lx + 4 + (offs[p] - start) * cell;
            if (assign[p] != null && !rebalancing) { s.line(ox, y - cell, ox, y + cell, { color: COLORS[assign[p]], width: 2.5 }); s.pill(`C${assign[p] + 1} @${offs[p]}`, ox, y - cell - s.fs(6), { color: COLORS[assign[p]], solid: true, size: 8 }); }
            if (replay) { const rx = lx + 4 + (Math.min(replay.offs[p], L.length) - start) * cell; s.line(rx, y - cell * 0.8, rx, y + cell * 0.8, { color: C.ok, width: 2, dash: [3, 2] }); }
            const lag = L.length - offs[p];
            s.text(`lag ${lag}`, lx + lw, y + cell + s.fs(8), { size: 9, mono: true, align: 'right', color: lag > 8 ? C.bad : C.text3 });
          }
          // consumers
          const cy = P ? s.H * 0.68 : s.H * 0.14;
          for (let k = 0; k < s.state.n; k++) {
            const x = P ? s.W * (0.15 + k * 0.23) : s.W * 0.88, y = P ? cy : cy + k * s.H * 0.2;
            const owned = assign.map((a, p) => (a === k ? p : -1)).filter((p) => p >= 0);
            s.box(x, y, (P ? 74 : 92) * s.u, 40 * s.u, { label: `Consumer ${k + 1}`, sub: rebalancing ? 'rebalancing…' : owned.length ? `p${owned.join(', p')}` : 'IDLE', color: rebalancing ? C.warn : owned.length ? COLORS[k] : C.text3, size: 10 });
          }
          s.text('Producer: same key → same partition (order per key)', s.W * 0.04, s.H - s.fs(34), { size: 10, mono: true, align: 'left', color: C.text2, maxW: s.W * 0.92 });
          s.text(rebalancing ? 'Rebalance: consumption pauses while partitions are reassigned' : s.state.n > PARTS ? 'More consumers than partitions → the extra consumer sits idle' : replay ? 'A second consumer group re-reads the retained log from offset 0, independently' : 'Each partition is consumed by exactly one member of the group', s.W * 0.04, s.H - s.fs(16), { size: 10.5, weight: 650, align: 'left', color: rebalancing || s.state.n > PARTS ? C.warn : C.ok, maxW: s.W * 0.92 });
        },
      };
    },
    caption: 'A Kafka topic is an <b>append-only log</b> split into partitions. Messages with the same key always land in the same partition, so they stay in order. Inside a <b>consumer group</b> each partition belongs to one consumer, which tracks its own <b>offset</b>, so partitions cap parallelism. Because the log is retained, a new group can <b>replay</b> history from offset 0 without disturbing anyone.',
  },

  // ------------------------------------------------------------------------
  'ch39-eda-event-sourcing-cqrs': {
    title: 'Event sourcing + CQRS: state is a fold over the log',
    aspect: [0.6, 1.3],
    setup(s) {
      s.button('⏪ Rebuild projections from scratch', () => rebuild(), { cls: 'primary' });
      s.button('➕ Add a new projection (replay history)', () => { if (!proj.find((p) => p.id === 'big')) { proj.push({ id: 'big', name: 'Large withdrawals', val: 0, applied: 0, fn: (v, e) => v + (e.type === 'Withdrew' && e.amt >= 40 ? 1 : 0), fmt: (v) => `${v} found`, color: '#f472b6' }); } });
      const events = [];
      const proj = [
        { id: 'bal', name: 'Balance view', val: 0, applied: 0, fn: (v, e) => v + (e.type === 'Deposited' ? e.amt : e.type === 'Withdrew' ? -e.amt : 0), fmt: (v) => `$${v}`, color: '#22c55e' },
        { id: 'cnt', name: 'Statement (tx count)', val: 0, applied: 0, fn: (v, e) => v + (e.type === 'AccountOpened' ? 0 : 1), fmt: (v) => `${v} txns`, color: '#22d3ee' },
      ];
      let bal = 0;
      const cmd = () => {
        if (!events.length) return { type: 'AccountOpened', amt: 0 };
        if (bal < 40 || Math.random() < 0.55) { const amt = 10 * s.randi(2, 9); return { type: 'Deposited', amt }; }
        const amt = 10 * s.randi(1, Math.min(6, Math.floor(bal / 10))); return { type: 'Withdrew', amt };
      };
      s.every(1.1, () => {
        const e = cmd();
        if (e.type === 'Deposited') bal += e.amt; if (e.type === 'Withdrew') bal -= e.amt;
        e.n = events.length; e.t = 0; events.push(e);
        if (events.length > 40) { events.shift(); events.forEach((x, i) => (x.n = i)); proj.forEach((p) => (p.applied = Math.max(0, p.applied - 1))); }
      }, { now: true });
      function rebuild() { proj.forEach((p) => { p.val = 0; p.applied = 0; p.rebuild = true; }); }
      let acc = 0;
      return {
        update(dt) {
          events.forEach((e) => (e.t = Math.min(1, e.t + dt * 2.5)));
          acc += dt;
          if (acc > 0.12) {
            acc = 0;
            proj.forEach((p) => {
              const lag = p.rebuild || p.id === 'big' ? 0 : 1; // live projections trail by one event (async)
              if (p.applied < events.length - lag) { const e = events[p.applied]; p.val = p.fn(p.val, e); p.applied++; p.flash = 1; }
              else p.rebuild = false;
            });
          }
          proj.forEach((p) => (p.flash = Math.max(0, (p.flash || 0) - dt * 3)));
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          // write side
          const wx = s.W * 0.04, wy = s.H * (P ? 0.05 : 0.08);
          s.text('WRITE SIDE · commands → append-only event store', wx, wy, { size: 9.5, mono: true, align: 'left', color: C.violet, weight: 700 });
          const ew = P ? s.W * 0.92 : s.W * 0.55, rows = P ? 7 : 8, show = events.slice(-rows * (P ? 2 : 2));
          const colw = ew / 2, rh = s.fs(19);
          show.forEach((e, i) => {
            const col = Math.floor(i / rows), row = i % rows;
            const x = wx + col * colw, y = wy + s.fs(14) + row * rh;
            const ccol = e.type === 'Deposited' ? C.ok : e.type === 'Withdrew' ? C.warn : C.violet;
            s.rr(x, y, colw - 8, rh - 3, 5); c.fillStyle = s.rgba(ccol, 0.12 + (1 - e.t) * 0.4); c.fill();
            s.text(`${String(e.n).padStart(2, '0')} ${e.type}${e.amt ? ' ' + e.amt : ''}`, x + 6, y + rh / 2 - 1, { size: 9.5, mono: true, align: 'left', color: ccol, weight: 650, maxW: colw - 16 });
          });
          s.text(`current state = fold(events) → balance $${bal}`, wx, wy + s.fs(18) + rows * rh, { size: 10.5, mono: true, align: 'left', color: C.text });
          // read side
          const rx = P ? s.W * 0.04 : s.W * 0.64, ry = P ? s.H * 0.58 : s.H * 0.08;
          s.text('READ SIDE · projections', rx, ry, { size: 9.5, mono: true, align: 'left', color: C.cyan, weight: 700 });
          proj.forEach((p, i) => {
            const bw = P ? s.W * 0.92 : s.W * 0.32, y = ry + s.fs(16) + i * s.fs(56);
            s.box(rx + bw / 2, y + s.fs(22), bw, s.fs(46), { label: `${p.name}: ${p.fmt(p.val)}`, sub: `applied ${p.applied}/${events.length}${p.rebuild ? ' · replaying…' : ''}`, color: p.color, glow: p.flash * 14, size: 11.5 });
          });
          s.text('Projections are disposable: delete and rebuild them from the log anytime', s.W / 2, s.H - s.fs(14), { size: 10.5, weight: 600, color: C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'With <b>event sourcing</b> you store facts ("Deposited 50"), never overwrite state, and current state is a fold over the log. <b>CQRS</b> splits that write model from read models (projections), each shaped for its query and updated asynchronously, so reads can lag slightly. Because history is kept, you can rebuild projections or add a brand-new one by replaying the log.',
  },

  // ------------------------------------------------------------------------
  'ch40-stream-processing': {
    title: 'Event time, windows, watermarks and late data',
    aspect: [0.6, 1.2],
    setup(s) {
      if (!s.state.late) s.state.late = 'drop';
      s.seg('late', [['drop', 'Drop late events'], ['allow', 'Allowed lateness (update result)']], () => s.restart());
      const W = 10; // window size in event-time seconds
      let pt = 0; // processing time (event-time units)
      const evs = [];
      const fired = new Map(); // window → count at fire
      const lateDrops = [];
      s.every(0.18, () => {
        // event time trails processing time by a random delay; some very late
        const delay = Math.random() < 0.08 ? s.rand(9, 16) : s.rand(0, 3.5);
        evs.push({ et: pt - delay, at: pt, late: false, k: 0 });
      });
      return {
        update(dt) {
          pt += dt * 3;
          const wm = pt - 4; // watermark: "we believe all events ≤ wm have arrived"
          evs.forEach((e) => {
            e.k = Math.min(1, e.k + dt * 2.5);
            const w = Math.floor(e.et / W);
            if (e.classified) return;
            e.classified = true;
            if (fired.has(w)) { e.late = true; if (s.state.late === 'allow') { fired.set(w, fired.get(w) + 1); e.updated = true; } else lateDrops.push(e); }
          });
          // fire windows whose end has passed the watermark
          const wEnd = Math.floor(wm / W);
          for (let w = wEnd - 1; w >= wEnd - 6; w--) if (!fired.has(w)) fired.set(w, evs.filter((e) => Math.floor(e.et / W) === w && !e.late).length);
          while (evs.length && evs[0].at < pt - 70) evs.shift();
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          const x0 = s.W * 0.05, x1 = s.W * 0.95, span = 60; // event-time span shown
          const tR = pt + 2, tL = tR - span;
          const X = (t) => x0 + ((t - tL) / span) * (x1 - x0);
          const y0 = s.H * 0.18, h = s.H * (P ? 0.46 : 0.52);
          // windows
          for (let w = Math.floor(tL / W); w <= Math.floor(tR / W); w++) {
            const xa = X(w * W), xb = X((w + 1) * W);
            const done = fired.has(w);
            s.rr(Math.max(x0, xa) + 2, y0, Math.min(x1, xb) - Math.max(x0, xa) - 4, h, 8);
            c.fillStyle = done ? s.rgba(C.ok, 0.08) : s.rgba(C.pc, 0.05); c.fill(); c.strokeStyle = done ? s.rgba(C.ok, 0.4) : C.faint; c.stroke();
            if (xa > x0 && xb < x1) {
              s.text(`[${w * W}s, ${(w + 1) * W}s)`, (xa + xb) / 2, y0 + h + s.fs(12), { size: 8.5, mono: true, color: C.text3 });
              if (done) s.pill(`count ${fired.get(w)}`, (xa + xb) / 2, y0 - s.fs(10), { color: C.ok, solid: true, size: 8.5 });
            }
          }
          // events placed at their EVENT time; they drop in from the top as they ARRIVE
          evs.forEach((e, i) => {
            const x = X(e.et); if (x < x0 || x > x1) return;
            const yy = y0 + 12 + ((i * 37) % 100) / 100 * (h - 24);
            const y = y0 - 20 + (yy - y0 + 20) * s.ease.out(e.k);
            const col = e.late ? (e.updated ? C.warn : C.bad) : C.cyan;
            s.circle(x, y, 3.6 * s.u, { color: col, fill: col, stroke: false, glow: e.late ? 10 : 0 });
          });
          // watermark + processing-time line
          const wx = X(pt - 4), px = X(pt);
          s.line(wx, y0 - 8, wx, y0 + h + 4, { color: C.amber, width: 2.5 });
          s.pill('watermark', wx, y0 + h + s.fs(28), { color: C.amber, solid: true, size: 8.5 });
          s.line(px, y0 - 8, px, y0 + h + 4, { color: C.text3, dash: [3, 4] });
          s.text('now', px, y0 - s.fs(16), { size: 8.5, mono: true, color: C.text3 });
          const lates = evs.filter((e) => e.late).length;
          s.text(`late events: ${lates} ${s.state.late === 'drop' ? 'dropped' : 'applied as window updates'}`, s.W / 2, s.H - s.fs(16), { size: 11, weight: 650, color: lates ? (s.state.late === 'drop' ? C.bad : C.warn) : C.text2 });
        },
      };
    },
    caption: 'Events are placed by <b>event time</b> (when they happened) but arrive in <b>processing time</b>, often out of order. A tumbling window cannot know when it has seen everything, so a <b>watermark</b> declares "events older than this have probably arrived" and the window fires. Stragglers behind the watermark are <b>late</b>: drop them, or allow lateness and emit corrected results.',
  },

  // ------------------------------------------------------------------------
  'ch41-batch-and-pipelines': {
    title: 'MapReduce word count: map → shuffle → reduce',
    aspect: [0.6, 1.35],
    setup(s) {
      const DOCS = ['cache the hot data', 'shard the data', 'cache then shard'];
      const WORDS = [...new Set(DOCS.join(' ').split(' '))];
      const RED = 3;
      const red = (w) => WORDS.indexOf(w) % RED;
      const COLORS = ['#a78bfa', '#22d3ee', '#f59e0b'];
      let phase = 0, t = 0;
      const pairs = []; const counts = new Map();
      DOCS.forEach((d, i) => d.split(' ').forEach((w, j) => pairs.push({ w, doc: i, j, r: red(w) })));
      return {
        update(dt) {
          t += dt;
          const dur = [1.6, 2.2, 2.4, 2, 2.4][phase];
          if (t > dur) { t = 0; phase = (phase + 1) % 5; if (phase === 3) { counts.clear(); pairs.forEach((p) => counts.set(p.w, (counts.get(p.w) || 0) + 1)); } if (phase === 0) counts.clear(); }
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          const colX = P ? [0.5, 0.5, 0.5, 0.5] : [0.1, 0.36, 0.64, 0.88];
          const titles = ['input splits', 'map → (word, 1)', 'shuffle by key → reducers', 'reduce → output'];
          const rowY = (k) => (P ? [0.07, 0.3, 0.56, 0.8][k] : 0.1);
          titles.forEach((tl, k) => s.text(tl, s.W * colX[k], s.H * rowY(k) - (P ? s.fs(4) : 0), { size: 9.5, mono: true, color: k <= Math.min(3, phase) ? C.text : C.text3, weight: 700 }));
          const e = s.ease.io(Math.min(1, t / 1.4));
          // positions
          const docPos = (i) => (P ? [s.W * (0.18 + i * 0.32), s.H * 0.16] : [s.W * 0.1, s.H * (0.27 + i * 0.22)]);
          const mapPos = (p) => { const [dx, dy] = docPos(p.doc); return P ? [dx - 30 + (p.j % 2) * 60 * s.u, s.H * 0.36 + Math.floor(p.j / 2) * s.fs(17)] : [s.W * 0.36, dy - 24 + p.j * s.fs(15)]; };
          const redPos = (r) => (P ? [s.W * (0.18 + r * 0.32), s.H * 0.66] : [s.W * 0.64, s.H * (0.27 + r * 0.22)]);
          DOCS.forEach((d, i) => { const [x, y] = docPos(i); s.box(x, y, (P ? 104 : 130) * s.u, 36 * s.u, { label: d, color: C.line, size: 9.5, mono: true }); });
          for (let r = 0; r < RED; r++) { const [x, y] = redPos(r); s.box(x, y, (P ? 96 : 110) * s.u, 44 * s.u, { label: `reducer ${r + 1}`, color: COLORS[r], tint: 0.06, size: 10 }); }
          pairs.forEach((p, k) => {
            const [dx, dy] = docPos(p.doc), [mx, my] = mapPos(p), [rx, ry] = redPos(p.r);
            let x, y, a = 1;
            if (phase === 0) return;
            if (phase === 1) { x = dx + (mx - dx) * e; y = dy + (my - dy) * e; }
            else if (phase === 2) { const ee = s.ease.io(Math.min(1, Math.max(0, (t - (k % 6) * 0.08) / 1.6))); x = mx + (rx - mx) * ee; y = my + (ry - my) * ee - Math.sin(ee * Math.PI) * 26; }
            else { x = rx; y = ry; a = phase === 3 ? 1 - Math.min(1, t) : 0; }
            if (a <= 0) return;
            s.pill(`${p.w},1`, x, y, { color: COLORS[p.r], solid: phase >= 2, size: 8.5, alpha: a });
          });
          if (phase >= 3) {
            const out = [...counts.entries()];
            out.forEach(([w, n], i) => {
              const r = red(w);
              const [rx, ry] = redPos(r);
              const tx = P ? s.W * (0.1 + (i % 3) * 0.3) + 40 : s.W * 0.88, ty = P ? s.H * 0.86 + Math.floor(i / 3) * s.fs(18) : s.H * (0.22 + i * 0.09);
              const ee = phase === 3 ? s.ease.io(Math.min(1, t / 1.4)) : 1;
              s.pill(`${w}: ${n}`, rx + (tx - rx) * ee, ry + (ty - ry) * ee, { color: COLORS[r], solid: true, size: 9.5 });
            });
          }
        },
      };
    },
    caption: 'Batch processing splits a huge input across many machines. <b>Map</b> turns each record into key/value pairs in parallel. The <b>shuffle</b> moves every pair with the same key to the same reducer, which is the expensive, network-heavy step. <b>Reduce</b> aggregates per key. Spark keeps intermediate data in memory, but the shape is the same, and so is the cost of a skewed key.',
  },
};
