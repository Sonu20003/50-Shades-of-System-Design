// Part IV — Data Storage Foundations
const TAU = Math.PI * 2;

export default {
  // ------------------------------------------------------------------------
  'ch15-relational-and-acid': {
    title: 'Write-ahead log: how a commit survives a crash',
    aspect: [0.58, 1.3],
    setup(s) {
      if (!s.state.commit) s.state.commit = 'sync';
      s.seg('commit', [['sync', 'fsync on commit'], ['async', 'Async commit (faster)']], () => s.restart());
      const sync = s.state.commit === 'sync';
      s.button('💥 Crash the server', () => crash(), { cls: 'danger' });
      const disk = { A: 100, B: 100 }, mem = { A: 100, B: 100 };
      let wal = [], tx = 0, phase = 'run', msg = '', msgCol = '', alive = true, lostAck = 0, okFlash = 0, flushT = 0;
      const acked = new Set();
      const log = (m, col) => { msg = m; msgCol = col; };
      let epoch = 0;
      const later = (t, f) => { const e = epoch; s.after(t, () => { if (alive && e === epoch) f(); }); };
      const runTx = () => {
        if (phase !== 'run') return;
        const id = ++tx, amt = 10 * s.randi(1, 6), dir = Math.random() < 0.5;
        const [from, to] = dir ? ['A', 'B'] : ['B', 'A'];
        log(`T${id}: transfer $${amt} ${from}→${to}`, s.C.text);
        later(0.6, () => { mem[from] -= amt; wal.push({ tx: id, op: `${from} −${amt}`, k: from, d: -amt, durable: false }); });
        later(1.2, () => { mem[to] += amt; wal.push({ tx: id, op: `${to} +${amt}`, k: to, d: amt, durable: false }); });
        later(1.8, () => {
          wal.push({ tx: id, op: 'COMMIT', commit: true, durable: false });
          if (sync) { wal.forEach((e) => (e.durable = true)); flushT = 1; acked.add(id); okFlash = 1; log(`T${id} committed: WAL fsynced, then OK to client`, s.C.ok); }
          else { acked.add(id); okFlash = 1; log(`T${id}: OK sent before fsync (flushes every 2s)`, s.C.warn); }
        });
        if (id % 3 === 0) later(2.6, () => { Object.assign(disk, mem); wal = wal.filter((e) => !e.durable); log('Checkpoint: dirty pages written to data files, WAL truncated', s.C.cyan); });
      };
      s.every(3.2, runTx, { now: true });
      if (!sync) s.every(2, () => { if (phase === 'run' && wal.some((e) => !e.durable)) { wal.forEach((e) => (e.durable = true)); flushT = 1; } });
      function crash() {
        if (phase !== 'run') return;
        phase = 'crashed'; alive = false; epoch++;
        const lost = wal.filter((e) => !e.durable);
        const lostCommitted = lost.filter((e) => e.commit && acked.has(e.tx));
        lostAck += lostCommitted.length;
        wal = wal.filter((e) => e.durable);
        mem.A = NaN; mem.B = NaN;
        log(lostCommitted.length ? `CRASH — ${lostCommitted.length} acknowledged transaction(s) LOST!` : 'CRASH — memory wiped. Only the disk survives.', s.C.bad);
        s.after(1.4, () => {
          phase = 'recover'; Object.assign(mem, disk);
          log('Recovery: load pages from disk, replay the WAL…', s.C.cyan);
          const committed = new Set(wal.filter((e) => e.commit).map((e) => e.tx));
          const replay = wal.filter((e) => !e.commit);
          replay.forEach((e, i) => s.after(0.45 * (i + 1), () => {
            e.hl = 1;
            if (committed.has(e.tx)) mem[e.k] += e.d; else e.undo = true;
          }));
          s.after(0.45 * (replay.length + 1) + 0.6, () => {
            phase = 'run'; alive = true;
            wal = wal.filter((e) => committed.has(e.tx));
            Object.assign(disk, mem); wal = [];
            log(`Recovered: committed work redone, uncommitted discarded. A + B = ${mem.A + mem.B}`, s.C.ok);
          });
        });
      }
      return {
        update(dt) { okFlash = Math.max(0, okFlash - dt * 1.5); flushT = Math.max(0, flushT - dt * 2); wal.forEach((e) => { if (e.hl) e.hl = Math.max(0, e.hl - dt); }); },
        draw(c) {
          const C = s.C, P = s.portrait;
          const crashed = phase === 'crashed';
          // client
          const cx = P ? s.W * 0.2 : s.W * 0.1, cy = P ? s.H * 0.08 : s.H * 0.3;
          s.box(cx, cy, 70 * s.u, 34 * s.u, { label: 'Client', color: C.violet, size: 11 });
          if (okFlash > 0) s.pill('OK ✓', cx, cy + s.fs(30), { color: sync ? C.ok : C.warn, solid: true, size: 9, alpha: okFlash });
          // memory: buffer pool
          const mx = P ? s.W * 0.06 : s.W * 0.26, my = P ? s.H * 0.18 : s.H * 0.08, mw = P ? s.W * 0.88 : s.W * 0.34, mh = P ? s.H * 0.2 : s.H * 0.4;
          s.rr(mx, my, mw, mh, 12); c.fillStyle = s.rgba(crashed ? C.bad : C.cyan, 0.07); c.fill(); c.strokeStyle = s.rgba(crashed ? C.bad : C.cyan, 0.5); c.setLineDash([5, 4]); c.stroke(); c.setLineDash([]);
          s.text('RAM · buffer pool (volatile)', mx + 10, my + s.fs(13), { size: 9.5, mono: true, align: 'left', color: crashed ? C.bad : C.cyan, weight: 700 });
          ['A', 'B'].forEach((k, i) => {
            const x = mx + mw * (0.28 + i * 0.44), y = my + mh * 0.6;
            const v = mem[k], dirty = !crashed && v !== disk[k];
            s.box(x, y, mw * 0.36, mh * 0.48, { label: Number.isNaN(v) ? '??' : `$${v}`, sub: `account ${k}${dirty ? ' · dirty' : ''}`, color: crashed ? C.bad : dirty ? C.amber : C.cyan, size: 15 });
          });
          // WAL
          const wx = P ? s.W * 0.06 : s.W * 0.26, wy = P ? s.H * 0.43 : s.H * 0.56, ww = P ? s.W * 0.88 : s.W * 0.34, wh = P ? s.H * 0.24 : s.H * 0.36;
          s.rr(wx, wy, ww, wh, 12); c.fillStyle = C.panel; c.fill(); c.strokeStyle = s.rgba(C.pink, 0.6 + flushT * 0.4); c.lineWidth = 1.5 + flushT * 2; c.stroke(); c.lineWidth = 1;
          s.text('DISK · write-ahead log (append-only)', wx + 10, wy + s.fs(13), { size: 9.5, mono: true, align: 'left', color: C.pink, weight: 700 });
          const shown = wal.slice(-8);
          const cw = (ww - 20) / 4, chh = (wh - s.fs(26)) / 2 - 4;
          shown.forEach((e, i) => {
            const x = wx + 10 + (i % 4) * cw + cw / 2, y = wy + s.fs(22) + Math.floor(i / 4) * (chh + 4) + chh / 2;
            s.box(x, y, cw - 6, chh, { label: e.op, sub: `T${e.tx}${e.durable ? ' · on disk' : ' · in buffer'}`, color: e.undo ? C.bad : e.commit ? C.ok : C.pink, dash: e.durable ? null : [3, 3], size: 10, glow: (e.hl || 0) * 20, subSize: 8.5 });
          });
          // data files
          const dx = P ? s.W * 0.06 : s.W * 0.66, dy = P ? s.H * 0.7 : s.H * 0.08, dw = P ? s.W * 0.88 : s.W * 0.3, dh = P ? s.H * 0.16 : s.H * 0.84;
          s.rr(dx, dy, dw, dh, 12); c.fillStyle = C.panel; c.fill(); c.strokeStyle = s.rgba(C.green, 0.6); c.stroke();
          s.text('DISK · data files', dx + 10, dy + s.fs(13), { size: 9.5, mono: true, align: 'left', color: C.green, weight: 700 });
          ['A', 'B'].forEach((k, i) => {
            const x = P ? dx + dw * (0.28 + i * 0.44) : dx + dw / 2, y = P ? dy + dh * 0.6 : dy + dh * (0.35 + i * 0.3);
            s.cyl(x, y, P ? dw * 0.36 : dw * 0.6, P ? dh * 0.55 : dh * 0.22, { label: `$${disk[k]}`, sub: `page ${k}`, color: C.green, size: 14 });
          });
          // footer
          const fy = P ? s.H * 0.93 : s.H * 0.97 - s.fs(4);
          s.text(msg, P ? s.W * 0.06 : s.W * 0.02, fy, { size: 11, weight: 650, color: msgCol || C.text, align: 'left', maxW: s.W * 0.66 });
          const total = mem.A + mem.B;
          s.pill(Number.isNaN(total) ? 'A + B = ?' : `A + B = ${total} ✓`, s.W * 0.86, fy, { color: Number.isNaN(total) ? C.bad : C.ok, size: 9.5 });
          if (lostAck) s.pill(`${lostAck} ACKED TXN LOST`, s.W * 0.86, fy - s.fs(22), { color: C.bad, solid: true, size: 9 });
        },
      };
    },
    caption: 'Changes are made in memory but first <b>appended to the WAL</b>, a sequential write that is cheap to fsync. A commit is durable once its COMMIT record is on disk; data pages are written lazily at checkpoints. <b>Crash it</b>: recovery replays the log, redoing committed transactions and discarding the rest, so the books still balance. With <b>async commit</b> you acknowledge before fsync, and a crash can lose transactions you already told the client were saved.',
  },

  // ------------------------------------------------------------------------
  'ch16-storage-engines': {
    title: 'B-tree vs LSM-tree: where your writes go',
    aspect: [0.56, 1.2],
    setup(s) {
      if (!s.state.eng) s.state.eng = 'lsm';
      s.seg('eng', [['btree', 'B-tree (update in place)'], ['lsm', 'LSM-tree (append + compact)']], () => s.restart());
      const lsm = s.state.eng === 'lsm';
      let writes = 0, ioRand = 0, ioSeq = 0, amp = 0, hl = null, hlT = 0;
      if (!lsm) {
        // B-tree: root → 3 internal → 9 leaves
        const leaves = Array.from({ length: 9 }, (_, i) => ({ i, keys: s.randi(2, 4), flash: 0 }));
        s.every(0.55, () => {
          const leaf = s.pick(leaves); writes++; ioRand += 1; amp += 1;
          hl = { inner: Math.floor(leaf.i / 3), leaf: leaf.i }; hlT = 1;
          leaf.keys++; leaf.flash = 1;
          if (leaf.keys > 6) { leaf.keys = 3; leaf.split = 1; ioRand += 2; amp += 2; }
        });
        return {
          update(dt) { hlT = Math.max(0, hlT - dt * 1.6); leaves.forEach((l) => { l.flash = Math.max(0, l.flash - dt * 2); l.split = Math.max(0, (l.split || 0) - dt); }); },
          draw(c) {
            const C = s.C, W = s.W, H = s.H;
            const ry = H * 0.12, iy = H * 0.34, ly = H * 0.58;
            const root = [W / 2, ry];
            const inner = [0, 1, 2].map((k) => [W * (0.2 + k * 0.3), iy]);
            const lx = (i) => W * (0.07 + i * 0.107);
            inner.forEach(([x, y], k) => { s.line(root[0], root[1], x, y, { color: hl && hl.inner === k && hlT > 0 ? C.amber : C.line, width: hl && hl.inner === k && hlT > 0 ? 2.5 : 1.2 }); for (let j = 0; j < 3; j++) { const i = k * 3 + j; s.line(x, y, lx(i), ly, { color: hl && hl.leaf === i && hlT > 0 ? C.amber : C.line, width: hl && hl.leaf === i && hlT > 0 ? 2.5 : 1.2 }); } });
            s.box(root[0], root[1], 90 * s.u, 30 * s.u, { label: 'root page', color: C.indigo, size: 10.5 });
            inner.forEach(([x, y], k) => s.box(x, y, 78 * s.u, 28 * s.u, { label: `internal ${k + 1}`, color: C.blue, size: 10, glow: hl && hl.inner === k ? hlT * 14 : 0 }));
            leaves.forEach((l) => {
              const x = lx(l.i), w = W * 0.095, h = 46 * s.u;
              s.box(x, ly, w, h, { color: l.split > 0 ? C.bad : C.green, glow: l.flash * 18, progress: l.keys / 7, label: '', lw: 1.3 });
              s.text(l.split > 0 ? 'split!' : `${l.keys} keys`, x, ly + h / 2 + s.fs(11), { size: 9, mono: true, color: l.split > 0 ? C.bad : C.text2 });
            });
            // disk head bouncing = random I/O
            const hx = hl ? lx(hl.leaf) : W / 2;
            s.text('disk', W * 0.05, H * 0.8, { size: 9.5, mono: true, color: C.text3, align: 'left' });
            s.rr(W * 0.05, H * 0.82, W * 0.9, H * 0.05, 6); c.fillStyle = C.faint; c.fill();
            s.circle(hx, H * 0.845, 6 * s.u, { color: C.amber, fill: C.amber, glow: 10 });
            s.text(`random page writes: ${ioRand} · reads cost 3 page hops`, W / 2, H * 0.95, { size: 10.5, mono: true, color: C.text2 });
          },
        };
      }
      // LSM
      let mem = []; const L0 = [], L1 = [], L2 = [];
      let compacting = 0, flushing = 0;
      s.every(0.32, () => {
        writes++; mem.push(s.randi(10, 99)); ioSeq += 0.1;
        if (mem.length >= 8) { L0.push({ keys: mem.slice().sort((a, b) => a - b), t: 1 }); mem = []; flushing = 1; ioSeq += 1; amp += 1; }
        if (L0.length >= 4 && !compacting) {
          compacting = 1.2;
          s.after(1.2, () => { const merged = L0.splice(0).flatMap((x) => x.keys); L1.push({ keys: merged, t: 1 }); ioSeq += 4; amp += 4; if (L1.length >= 3) s.after(1, () => { const m2 = L1.splice(0).flatMap((x) => x.keys); L2.push({ keys: m2, t: 1 }); if (L2.length > 2) L2.shift(); ioSeq += 6; amp += 6; }); });
        }
      });
      return {
        update(dt) { compacting = Math.max(0, compacting - dt); flushing = Math.max(0, flushing - dt * 2); [L0, L1, L2].forEach((L) => L.forEach((x) => (x.t = Math.max(0, x.t - dt * 1.5)))); },
        draw(c) {
          const C = s.C, W = s.W, H = s.H;
          // memtable
          const mx = W * 0.06, my = H * 0.06, mw = W * 0.88, mh = H * 0.15;
          s.rr(mx, my, mw, mh, 10); c.fillStyle = s.rgba(C.cyan, 0.08); c.fill(); c.strokeStyle = s.rgba(C.cyan, 0.6); c.setLineDash([5, 4]); c.stroke(); c.setLineDash([]);
          s.text('memtable (RAM, sorted) + WAL', mx + 10, my + s.fs(12), { size: 9.5, mono: true, align: 'left', color: C.cyan, weight: 700 });
          const sorted = mem.slice().sort((a, b) => a - b);
          sorted.forEach((k, i) => s.box(mx + 22 + i * (mw - 40) / 8 + (mw - 40) / 16, my + mh * 0.62, (mw - 40) / 8 - 6, mh * 0.42, { label: String(k), color: C.cyan, size: 10.5, mono: true }));
          const levels = [['L0 · flushed SSTables (may overlap)', L0, C.amber, 0.33], ['L1 · compacted', L1, C.orange, 0.53], ['L2 · compacted', L2, C.red, 0.73]];
          levels.forEach(([name, L, col, fy]) => {
            const y = H * fy;
            s.text(name, W * 0.06, y, { size: 9.5, mono: true, align: 'left', color: col, weight: 700 });
            L.forEach((sst, i) => {
              const w = Math.min(W * 0.86 / Math.max(4, L.length), (sst.keys.length / 8) * W * 0.12 + 40);
              const x = W * 0.06 + i * (w + 8);
              s.rr(x, y + 8, w, H * 0.09, 6); c.fillStyle = s.rgba(col, 0.15 + sst.t * 0.4); c.fill(); c.strokeStyle = col; c.stroke();
              s.text(`${sst.keys[0]}…${sst.keys[sst.keys.length - 1]}`, x + w / 2, y + 8 + H * 0.045, { size: 9.5, mono: true, maxW: w - 4 });
            });
            if (col === C.amber && compacting > 0) s.pill('COMPACTING → L1 (merge-sort)', W * 0.94 - 90, y, { color: C.orange, size: 8.5 });
          });
          if (flushing > 0) s.pill('FLUSH: memtable → new SSTable (one sequential write)', W / 2, H * 0.27, { color: C.amber, solid: true, size: 8.5, alpha: flushing });
          s.text(`writes ${writes} · sequential I/O only · write amp ≈ ${(amp / Math.max(1, writes / 8)).toFixed(1)}× · reads may check several files (bloom filters help)`, W / 2, H * 0.94, { size: 9.5, mono: true, color: C.text2, maxW: W * 0.96 });
          void ioRand;
        },
      };
    },
    caption: 'A <b>B-tree</b> keeps one sorted copy and updates pages in place: reads take a few hops, but each write is a random page I/O and pages split as they fill. An <b>LSM-tree</b> buffers writes in a sorted memtable, flushes them as immutable SSTables with one sequential write, and merges files in the background. Writes are cheap, reads may check several files, and compaction rewrites data repeatedly. That is the read, write and space amplification trade-off.',
  },

  // ------------------------------------------------------------------------
  'ch17-indexing-deep-dive': {
    title: 'Full table scan vs B-tree index seek',
    aspect: [0.56, 1.25],
    setup(s) {
      s.slider('rows', { label: 'Table size', min: 3, max: 9, step: 1, value: 6, fmt: (v) => (10 ** v >= 1e9 ? `${10 ** (v - 9)}B` : 10 ** v >= 1e6 ? `${10 ** (v - 6)}M` : 10 ** v >= 1e3 ? `${10 ** (v - 3)}k` : 10 ** v) + ' rows' }, () => s.restart());
      if (!s.state.cov) s.state.cov = 'no';
      s.seg('cov', [['no', 'Secondary index → heap lookup'], ['yes', 'Covering index (index-only)']], () => s.restart());
      const n = 10 ** s.state.rows;
      const levels = Math.max(2, Math.ceil(Math.log(n) / Math.log(300)));
      const GR = 18 * 12; // drawn rows
      const target = s.randi(GR * 0.45, GR - 4);
      let scanPos = 0, seekStep = 0, done = false, scanDone = false;
      const pathIdx = Array.from({ length: levels }, (_, L) => s.randi(0, Math.min(3 ** L, 9) - 1));
      s.every(0.55, () => { if (seekStep < levels + (s.state.cov === 'yes' ? 0 : 1)) seekStep++; else done = true; });
      return {
        update(dt) { if (!scanDone) { scanPos += dt * 26; if (scanPos >= target) { scanPos = target; scanDone = true; s.after(2.5, () => s.restart()); } } },
        draw(c) {
          const C = s.C, P = s.portrait;
          const half = P ? s.H * 0.46 : s.W * 0.48;
          // left / top: scan
          const gx = P ? s.W * 0.05 : s.W * 0.03, gy = P ? s.H * 0.07 : s.H * 0.14, gw = P ? s.W * 0.9 : half - s.W * 0.04, gh = P ? half - s.H * 0.12 : s.H * 0.62;
          s.text('Full table scan  —  O(n)', gx, gy - s.fs(12), { size: 11.5, weight: 700, align: 'left', color: C.bad });
          const cols = 18, rows = GR / cols, cw = gw / cols, rh = gh / rows;
          for (let i = 0; i < GR; i++) {
            const x = gx + (i % cols) * cw, y = gy + Math.floor(i / cols) * rh;
            const read = i < scanPos, hit = i === target && scanDone;
            c.fillStyle = hit ? C.ok : read ? s.rgba(C.bad, 0.45) : C.faint;
            c.fillRect(x + 1, y + 1, cw - 2, rh - 2);
          }
          const head = Math.floor(scanPos);
          if (!scanDone) { c.strokeStyle = C.bad; c.lineWidth = 2; c.strokeRect(gx + (head % cols) * cw, gy + Math.floor(head / cols) * rh, cw, rh); }
          const scanned = Math.round((scanPos / GR) * n);
          s.text(`rows examined: ${scanned.toLocaleString()}`, gx, gy + gh + s.fs(16), { size: 10.5, mono: true, align: 'left', color: C.text2 });
          // right / bottom: index seek — a fan-out tree that widens each level
          const px0 = P ? s.W * 0.05 : s.W * 0.53, pw = P ? s.W * 0.9 : s.W * 0.44;
          const ty0 = P ? s.H * 0.57 : s.H * 0.18;
          const lh = (P ? s.H * 0.27 : s.H * 0.5) / (levels + 0.6);
          s.text('B-tree index seek  —  O(log n)', px0, ty0 - s.fs(16), { size: 11.5, weight: 700, align: 'left', color: C.ok });
          let prev = null;
          for (let L = 0; L < levels; L++) {
            const count = Math.min(3 ** L, 9);
            const y = ty0 + L * lh + 10;
            const bw = Math.min(56 * s.u, pw / count - 5), bh = Math.min(22 * s.u, lh * 0.55);
            const xs = Array.from({ length: count }, (_, k) => px0 + ((k + 0.5) * pw) / count);
            const ci = pathIdx[L];
            if (prev) xs.forEach((x, k) => s.line(prev[0], prev[1] + bh / 2, x, y - bh / 2, { color: L < seekStep && k === ci ? C.ok : C.faint, width: L < seekStep && k === ci ? 2.2 : 1 }));
            xs.forEach((x, k) => {
              const on = L < seekStep && k === ci;
              s.box(x, y, bw, bh, { color: on ? C.ok : C.line, glow: on ? 12 : 0, tint: on ? 0.3 : 0.04, lw: 1, label: count <= 3 ? (L === levels - 1 ? 'leaf' : L === 0 ? 'root' : 'page') : '', size: 8.5 });
            });
            prev = [xs[ci], y];
          }
          const px = prev[0];
          const heapY = ty0 + levels * lh + 12;
          if (s.state.cov === 'no') {
            const on = seekStep > levels;
            s.cyl(px, heapY, 70 * s.u, 28 * s.u, { label: 'heap row', color: on ? C.ok : C.line, glow: on ? 14 : 0, size: 9.5 });
            if (on) s.line(px, prev[1] + 11 * s.u, px, heapY - 14 * s.u, { color: C.ok, dash: [4, 3], width: 2, arrow: true });
          }
          const pages = Math.min(seekStep, levels + (s.state.cov === 'no' ? 1 : 0));
          s.text(`pages read: ${pages}${done ? ' ✓ found' : ''}`, P ? s.W * 0.05 : s.W * 0.53, P ? s.H * 0.95 : s.H * 0.88, { size: 10.5, mono: true, align: 'left', color: done ? C.ok : C.text2 });
          s.text(`depth ${levels} for ${n.toLocaleString()} rows`, P ? s.W * 0.95 : s.W * 0.97, P ? s.H * 0.95 : s.H * 0.88, { size: 9.5, mono: true, align: 'right', color: C.text3 });
        },
      };
    },
    caption: 'Without an index the database reads every row until it finds yours, so cost grows with the table. A <b>B-tree index</b> is a few pages deep even for a billion rows, because each page fans out to hundreds of children. A secondary index still needs one more hop to fetch the row from the heap; a <b>covering index</b> holds every column the query needs and skips it. Drag the table size and watch the tree depth barely move.',
  },

  // ------------------------------------------------------------------------
  'ch18-transactions-and-isolation': {
    title: 'Isolation levels: watch the anomaly happen (or not)',
    aspect: [0.6, 1.35],
    setup(s) {
      if (!s.state.sc) s.state.sc = 'lost';
      if (!s.state.lvl) s.state.lvl = 'rc';
      s.seg('sc', [['lost', 'Lost update'], ['skew', 'Write skew']], () => s.restart());
      s.seg('lvl', [['rc', 'Read committed'], ['si', 'Snapshot / RR'], ['lock', 'SELECT … FOR UPDATE'], ['ser', 'Serializable']], () => s.restart());
      const sc = s.state.sc, lvl = s.state.lvl;
      // Scripted timelines: [lane, text, color, effect]
      let steps, rows, result;
      if (sc === 'lost') {
        rows = { counter: 10 };
        if (lvl === 'rc') { steps = [[1, 'BEGIN; read counter = 10'], [2, 'BEGIN; read counter = 10'], [1, 'write 10 + 1 = 11', 'w', () => (rows.counter = 11)], [1, 'COMMIT ✓', 'ok'], [2, 'write 10 + 1 = 11 (stale read!)', 'bad', () => (rows.counter = 11)], [2, 'COMMIT ✓', 'ok']]; result = ['counter = 11 — one increment LOST', 'bad']; }
        else if (lvl === 'lock') { steps = [[1, 'BEGIN; SELECT … FOR UPDATE → 10 (row locked)'], [2, 'BEGIN; SELECT … FOR UPDATE → waits 🔒', 'warn'], [1, 'write 11', 'w', () => (rows.counter = 11)], [1, 'COMMIT ✓ (lock released)', 'ok'], [2, '…lock acquired → reads 11', 'ok'], [2, 'write 12', 'w', () => (rows.counter = 12)], [2, 'COMMIT ✓', 'ok']]; result = ['counter = 12 — correct (serialized by a lock)', 'ok']; }
        else { steps = [[1, 'BEGIN; read counter = 10'], [2, 'BEGIN; read counter = 10'], [1, 'write 11', 'w', () => (rows.counter = 11)], [1, 'COMMIT ✓', 'ok'], [2, 'write 11 → ERROR: could not serialize', 'bad'], [2, 'ROLLBACK, retry: read 11, write 12', 'warn', () => (rows.counter = 12)], [2, 'COMMIT ✓', 'ok']]; result = ['counter = 12 — conflict detected, T2 retried', 'ok']; }
      } else {
        rows = { alice: 'on call', bob: 'on call' };
        const count = () => Object.values(rows).filter((v) => v === 'on call').length;
        void count;
        if (lvl === 'rc' || lvl === 'si') { steps = [[1, 'Alice: BEGIN; count on-call = 2 ✓'], [2, 'Bob: BEGIN; count on-call = 2 ✓'], [1, 'set alice = off call', 'w', () => (rows.alice = 'off call')], [2, 'set bob = off call', 'w', () => (rows.bob = 'off call')], [1, 'COMMIT ✓', 'ok'], [2, 'COMMIT ✓ (different rows → no conflict)', 'bad']]; result = ['0 doctors on call — WRITE SKEW', 'bad']; }
        else if (lvl === 'lock') { steps = [[1, 'Alice: SELECT … FOR UPDATE (locks both rows) = 2'], [2, 'Bob: SELECT … FOR UPDATE → waits 🔒', 'warn'], [1, 'set alice = off call', 'w', () => (rows.alice = 'off call')], [1, 'COMMIT ✓', 'ok'], [2, '…reads count = 1 → refuses to go off call', 'ok'], [2, 'COMMIT (no change)', 'ok']]; result = ['1 doctor on call — invariant held', 'ok']; }
        else { steps = [[1, 'Alice: BEGIN; count = 2 ✓'], [2, 'Bob: BEGIN; count = 2 ✓'], [1, 'set alice = off call', 'w', () => (rows.alice = 'off call')], [2, 'set bob = off call', 'w', () => (rows.bob = 'off call')], [1, 'COMMIT ✓', 'ok'], [2, 'COMMIT → ERROR: serialization failure', 'bad', () => (rows.bob = 'on call')], [2, 'retry: count = 1 → stays on call', 'ok']]; result = ['1 doctor on call — SSI caught the skew', 'ok']; }
      }
      let k = 0, fin = false;
      s.every(1.1, () => { if (k < steps.length) { const st = steps[k++]; st[3]?.(); } else if (!fin) { fin = true; s.after(3, () => s.restart()); } }, { now: true });
      return {
        draw(c) {
          const C = s.C, P = s.portrait;
          const lx = [P ? s.W * 0.05 : s.W * 0.04, P ? s.W * 0.52 : s.W * 0.52];
          const lw = P ? s.W * 0.43 : s.W * 0.44;
          const y0 = P ? s.H * 0.3 : s.H * 0.26;
          const sh = (P ? s.H * 0.5 : s.H * 0.56) / steps.length;
          // DB row(s)
          const dbx = s.W / 2, dby = P ? s.H * 0.11 : s.H * 0.1;
          const keys = Object.keys(rows);
          keys.forEach((key, i) => {
            const x = dbx + (i - (keys.length - 1) / 2) * 150 * s.u;
            s.cyl(x, dby, 128 * s.u, 46 * s.u, { label: `${key}: ${rows[key]}`, color: C.green, size: 11 });
          });
          ['T1', 'T2'].forEach((t, i) => {
            s.pill(t, lx[i] + 8, y0 - s.fs(16), { color: i ? C.pink : C.cyan, solid: true, align: 'left', size: 9.5 });
            s.line(lx[i] + 2, y0 - 4, lx[i] + 2, y0 + sh * steps.length, { color: s.rgba(i ? C.pink : C.cyan, 0.4), width: 2 });
          });
          steps.slice(0, k).forEach(([lane, text, kind], i) => {
            const x = lx[lane - 1] + 12, y = y0 + i * sh + sh / 2;
            const col = kind === 'bad' ? C.bad : kind === 'ok' ? C.ok : kind === 'warn' ? C.warn : kind === 'w' ? C.amber : C.text;
            s.rr(x - 4, y - sh * 0.38, lw, sh * 0.76, 8); c.fillStyle = s.rgba(col === C.text ? C.pc : col, i === k - 1 ? 0.2 : 0.08); c.fill();
            s.text(text, x + 4, y, { size: P ? 9.5 : 11, align: 'left', color: col === C.text ? C.text : col, weight: 600, maxW: lw - 14 });
          });
          if (fin) s.pill(result[0], s.W / 2, s.H - s.fs(16), { color: result[1] === 'ok' ? C.ok : C.bad, solid: true, size: 10 });
        },
      };
    },
    caption: 'Two transactions, one interleaving, four isolation levels. <b>Read committed</b> silently loses an update. <b>Snapshot isolation</b> catches that, but still allows <b>write skew</b> when two transactions read the same data and write <i>different</i> rows. Explicit locks or <b>serializable</b> isolation prevent both, at the cost of waiting or retrying.',
  },

  // ------------------------------------------------------------------------
  'ch19-query-optimization-pooling': {
    title: 'The N+1 query trap, and why a bigger pool is slower',
    aspect: [0.56, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'n1';
      s.seg('mode', [['n1', 'ORM loop (N+1)'], ['batch', 'One JOIN / IN query'], ['pool', 'Connection pool size']], () => s.restart());
      const mode = s.state.mode;
      if (mode !== 'pool') {
        const app = { x: 0, y: 0 }, db = { x: 0, y: 0 };
        const N = 20; let sent = 0, total = 0, running = true;
        const RT = 1.2; // ms per round-trip (same AZ) + query
        const fire = () => {
          if (mode === 'n1') {
            const go = (i) => {
              if (i > N) { running = false; s.after(2.2, () => s.restart()); return; }
              sent++;
              s.spawn({ from: app, to: db, dur: 0.16, r: 3.5 * s.u, color: i === 0 ? '#a78bfa' : '#f59e0b', onDone: () => s.spawn({ from: db, to: app, dur: 0.16, r: 3.5 * s.u, color: '#22c55e', onDone: () => { total += RT + (i === 0 ? 2 : 0.4); go(i + 1); } }) });
            };
            go(0);
          } else {
            sent++;
            s.spawn({ from: app, to: db, dur: 0.3, r: 6 * s.u, color: '#a78bfa', label: 'JOIN', onDone: () => s.spawn({ from: db, to: app, dur: 0.3, r: 6 * s.u, color: '#22c55e', onDone: () => { total = RT + 3.5; running = false; s.after(2.5, () => s.restart()); } }) });
          }
        };
        s.after(0.4, fire);
        return {
          layout() { [app.x, app.y] = s.portrait ? [s.W / 2, s.H * 0.12] : [s.W * 0.15, s.H * 0.4]; [db.x, db.y] = s.portrait ? [s.W / 2, s.H * 0.62] : [s.W * 0.8, s.H * 0.4]; },
          draw(c) {
            const C = s.C;
            s.line(app.x, app.y, db.x, db.y, { color: C.faint, width: 2 });
            s.drawMovers();
            s.box(app.x, app.y, 96 * s.u, 52 * s.u, { label: 'App / ORM', sub: mode === 'n1' ? 'for post in posts:' : 'one query', color: C.violet, size: 12 });
            s.cyl(db.x, db.y, 96 * s.u, 64 * s.u, { label: 'Postgres', color: C.green, size: 12 });
            const code = mode === 'n1' ? ['SELECT * FROM posts LIMIT 20;', '-- then, for EACH post:', 'SELECT * FROM users WHERE id = ?;   × 20'] : ['SELECT p.*, u.name', '  FROM posts p JOIN users u ON u.id = p.author_id', '  LIMIT 20;'];
            const cx = s.portrait ? s.W * 0.06 : s.W * 0.06, cy = s.portrait ? s.H * 0.27 : s.H * 0.66;
            code.forEach((l, i) => s.text(l, cx, cy + i * s.fs(15), { size: s.portrait ? 9 : 10.5, mono: true, align: 'left', color: i === 1 ? C.text3 : C.text2, maxW: s.W * 0.9 }));
            const y = s.portrait ? s.H * 0.88 : s.H * 0.9;
            s.text(`${sent} round-trip${sent === 1 ? '' : 's'}`, s.W * 0.06, y, { size: 18, weight: 700, display: true, align: 'left', color: mode === 'n1' ? C.bad : C.ok });
            s.text(`≈ ${total.toFixed(1)} ms of DB time${running ? '…' : ''}`, s.W * 0.94, y, { size: 13, weight: 700, align: 'right', mono: true, color: mode === 'n1' ? C.warn : C.ok });
          },
        };
      }
      // ---- pool sizing ----
      s.slider('pool', { label: 'Pool size', min: 2, max: 64, value: 10 });
      const CORES = 8;
      const tput = (p) => (Math.min(p, CORES * 2) * 100) / (1 + 0.035 * Math.max(0, p - CORES * 2) ** 1.15);
      let spin = 0;
      return {
        update(dt) { spin += dt; },
        draw(c) {
          const C = s.C, P = s.portrait, p = s.state.pool;
          const tp = tput(p), best = Math.max(...Array.from({ length: 63 }, (_, i) => tput(i + 2)));
          // DB with cores
          const dx = P ? s.W / 2 : s.W * 0.25, dy = P ? s.H * 0.24 : s.H * 0.45;
          const R = Math.min(P ? s.W * 0.3 : s.W * 0.17, P ? s.H * 0.17 : s.H * 0.32);
          s.circle(dx, dy, R, { color: C.green, tint: 0.06, label: `${CORES} CPU cores`, sub: `${p} connections` });
          for (let k = 0; k < CORES; k++) { const a = (k / CORES) * TAU + spin * 0.7; s.circle(dx + Math.cos(a) * R * 0.72, dy + Math.sin(a) * R * 0.72, 7 * s.u, { color: C.green, fill: C.green, stroke: false, glow: 8 }); }
          for (let k = 0; k < p; k++) {
            const a = (k / p) * TAU - spin * (0.9 + p / 40);
            const rr2 = R + 10 * s.u + (k % 3) * 4;
            const active = k < CORES ? 1 : 0.35;
            s.circle(dx + Math.cos(a) * rr2, dy + Math.sin(a) * rr2, 2.6 * s.u, { color: k < CORES * 2 ? C.cyan : C.bad, fill: k < CORES * 2 ? C.cyan : C.bad, stroke: false, alpha: active });
          }
          // throughput curve
          const gx = P ? s.W * 0.1 : s.W * 0.52, gy = P ? s.H * 0.52 : s.H * 0.12, gw = P ? s.W * 0.84 : s.W * 0.43, gh = P ? s.H * 0.34 : s.H * 0.66;
          s.line(gx, gy + gh, gx + gw, gy + gh, { color: C.line }); s.line(gx, gy, gx, gy + gh, { color: C.line });
          c.beginPath();
          for (let q = 2; q <= 64; q++) { const x = gx + ((q - 2) / 62) * gw, y = gy + gh - (tput(q) / best) * gh * 0.92; q === 2 ? c.moveTo(x, y) : c.lineTo(x, y); }
          c.strokeStyle = C.pc; c.lineWidth = 2.2; c.stroke();
          const px = gx + ((p - 2) / 62) * gw, py = gy + gh - (tp / best) * gh * 0.92;
          s.circle(px, py, 7 * s.u, { color: C.amber, fill: C.amber, glow: 16 });
          s.text('throughput vs pool size', gx, gy - s.fs(10), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          const sweet = gx + ((CORES * 2 - 2) / 62) * gw;
          s.line(sweet, gy, sweet, gy + gh, { color: C.ok, dash: [3, 4] });
          s.text('≈ cores × 2', sweet + 4, gy + s.fs(10), { size: 9, mono: true, align: 'left', color: C.ok });
          s.text(`${Math.round((tp / best) * 100)}% of peak`, px, py - s.fs(16), { size: 11, weight: 700, color: C.amber });
        },
      };
    },
    caption: 'An ORM loop that lazily loads each author turns one page into <b>21 round-trips</b>; a JOIN or <code>IN</code> query does it in one. For pools, the counter-intuitive rule: a database with 8 cores does its best work with roughly <b>cores × 2</b> active connections. More connections just add context switching and lock contention, so throughput falls and latency rises.',
  },

  // ------------------------------------------------------------------------
  'ch20-nosql-landscape': {
    title: 'Same data, six shapes: relational, KV, document, wide-column, graph, time-series',
    aspect: [0.58, 1.2],
    setup(s) {
      const MODELS = [['rel', 'Relational'], ['kv', 'Key-value'], ['doc', 'Document'], ['wide', 'Wide-column'], ['graph', 'Graph'], ['ts', 'Time-series']];
      if (!s.state.m) s.state.m = 'rel';
      if (s.state.auto === undefined) s.state.auto = true;
      const seg = s.seg('m', MODELS, () => { s.state.auto = false; });
      s.every(3.6, () => { if (s.state.auto) { const i = MODELS.findIndex(([k]) => k === s.state.m); seg.set(MODELS[(i + 1) % MODELS.length][0]); } });
      // tokens: two users, three orders, a follow edge, and metric points
      const T = {
        alice: { label: 'Alice', color: '#a78bfa' }, bob: { label: 'Bob', color: '#22d3ee' },
        o1: { label: '#1 · $20', color: '#f59e0b' }, o2: { label: '#2 · $35', color: '#f59e0b' }, o3: { label: '#3 · $12', color: '#f59e0b' },
      };
      for (const k in T) Object.assign(T[k], { x: s.W / 2, y: s.H / 2, a: 0 });
      const BEST = {
        rel: 'Ad-hoc queries, joins, constraints — the flexible default.',
        kv: 'O(1) lookups by key: sessions, caches, carts. No queries beyond the key.',
        doc: 'Whole objects read together: profiles, catalogs. Embed what you read together.',
        wide: 'Huge write volume, queried by partition key: feeds, messages, events.',
        graph: 'Relationships are the product: friends-of-friends, fraud rings, recommendations.',
        ts: 'Timestamped measurements, range scans and rollups: metrics, IoT, telemetry.',
      };
      const target = (m) => {
        const W = s.W, H = s.H, P = s.portrait;
        const g = (x, y) => [W * x, H * y];
        switch (m) {
          case 'rel': return P ? { alice: g(0.3, 0.2), bob: g(0.3, 0.3), o1: g(0.3, 0.52), o2: g(0.3, 0.62), o3: g(0.3, 0.72) } : { alice: g(0.2, 0.32), bob: g(0.2, 0.44), o1: g(0.64, 0.32), o2: g(0.64, 0.44), o3: g(0.64, 0.56) };
          case 'kv': return P ? { alice: g(0.66, 0.16), bob: g(0.66, 0.29), o1: g(0.66, 0.42), o2: g(0.66, 0.55), o3: g(0.66, 0.68) } : { alice: g(0.62, 0.2), bob: g(0.62, 0.33), o1: g(0.62, 0.46), o2: g(0.62, 0.59), o3: g(0.62, 0.72) };
          case 'doc': return P ? { alice: g(0.32, 0.18), o1: g(0.4, 0.3), o2: g(0.4, 0.4), bob: g(0.32, 0.56), o3: g(0.4, 0.68) } : { alice: g(0.22, 0.24), o1: g(0.3, 0.4), o2: g(0.3, 0.52), bob: g(0.66, 0.24), o3: g(0.74, 0.4) };
          case 'wide': return P ? { alice: g(0.2, 0.25), o1: g(0.48, 0.25), o2: g(0.77, 0.25), bob: g(0.2, 0.5), o3: g(0.48, 0.5) } : { alice: g(0.14, 0.32), o1: g(0.38, 0.32), o2: g(0.6, 0.32), bob: g(0.14, 0.56), o3: g(0.38, 0.56) };
          case 'graph': return P ? { alice: g(0.3, 0.3), bob: g(0.72, 0.3), o1: g(0.18, 0.6), o2: g(0.45, 0.66), o3: g(0.8, 0.62) } : { alice: g(0.32, 0.34), bob: g(0.66, 0.34), o1: g(0.2, 0.68), o2: g(0.42, 0.72), o3: g(0.78, 0.68) };
          default: return P ? { alice: g(0.22, 0.6), o1: g(0.38, 0.42), bob: g(0.54, 0.5), o2: g(0.7, 0.3), o3: g(0.86, 0.38) } : { alice: g(0.18, 0.6), o1: g(0.34, 0.42), bob: g(0.5, 0.5), o2: g(0.66, 0.28), o3: g(0.82, 0.36) };
        }
      };
      return {
        update(dt) {
          const tg = target(s.state.m), k = 1 - Math.exp(-dt * 5);
          for (const id in T) { const [x, y] = tg[id] || [T[id].x, T[id].y]; T[id].x += (x - T[id].x) * k; T[id].y += (y - T[id].y) * k; T[id].a += ((tg[id] ? 1 : 0) - T[id].a) * k; }
        },
        draw(c, t) {
          const C = s.C, m = s.state.m, W = s.W, H = s.H, P = s.portrait;
          const tw = (P ? 92 : 104) * s.u, th = 26 * s.u;
          // container shapes per model
          if (m === 'rel') {
            [['users', P ? [0.06, 0.13, 0.88, 0.24] : [0.06, 0.22, 0.32, 0.32]], ['orders (user_id FK)', P ? [0.06, 0.45, 0.88, 0.34] : [0.47, 0.22, 0.42, 0.44]]].forEach(([name, [x, y, w, h]]) => { s.rr(W * x, H * y, W * w, H * h, 10); c.strokeStyle = C.line; c.stroke(); s.text(name, W * x + 8, H * y + s.fs(10), { size: 9.5, mono: true, align: 'left', color: C.text3 }); });
            s.line(T.o1.x - tw / 2, T.o1.y, T.alice.x + tw / 2, T.alice.y, { color: s.rgba(C.amber, 0.5), dash: [3, 4], curve: P ? 0 : true });
            s.line(T.o3.x - tw / 2, T.o3.y, T.bob.x + tw / 2, T.bob.y, { color: s.rgba(C.amber, 0.5), dash: [3, 4], curve: P ? 0 : true });
          } else if (m === 'kv') {
            ['user:alice', 'user:bob', 'order:1', 'order:2', 'order:3'].forEach((k, i) => { const id = ['alice', 'bob', 'o1', 'o2', 'o3'][i]; s.text(k, T[id].x - tw / 2 - 12, T[id].y, { size: 10.5, mono: true, align: 'right', color: C.text2 }); s.text('→', T[id].x - tw / 2 - 5, T[id].y, { size: 10, color: C.text3 }); });
          } else if (m === 'doc') {
            [['alice', ['o1', 'o2']], ['bob', ['o3']]].forEach(([u, os]) => {
              const x = T[u].x - tw / 2 - 10, y = T[u].y - th, w = tw + (P ? W * 0.3 : W * 0.2), h = (os.length + 1) * (P ? H * 0.11 : H * 0.13) + th;
              s.rr(x, y, w, h, 12); c.strokeStyle = C.line; c.setLineDash([4, 4]); c.stroke(); c.setLineDash([]);
              s.text('{ }', x + w - 14, y + s.fs(10), { size: 10, mono: true, color: C.text3 });
            });
          } else if (m === 'wide') {
            ['partition: alice', 'partition: bob'].forEach((p, i) => { const y = (i ? T.bob.y : T.alice.y); s.rr(W * 0.05, y - th * 0.9, W * 0.9, th * 1.8, 10); c.strokeStyle = C.line; c.stroke(); s.text(p, W * 0.06, y - th * 1.25, { size: 9, mono: true, align: 'left', color: C.text3 }); });
            s.text('rows sorted by clustering key (order time) →', W * 0.06, H * 0.8, { size: 9.5, mono: true, align: 'left', color: C.text3 });
          } else if (m === 'graph') {
            const e = (a, b, l) => { s.line(T[a].x, T[a].y, T[b].x, T[b].y, { color: C.line, width: 1.6, arrow: true, head: 8 }); s.text(l, (T[a].x + T[b].x) / 2, (T[a].y + T[b].y) / 2 - 8, { size: 9, mono: true, color: C.pink, weight: 700 }); };
            e('alice', 'bob', 'FOLLOWS'); e('alice', 'o1', 'BOUGHT'); e('alice', 'o2', 'BOUGHT'); e('bob', 'o3', 'BOUGHT');
          } else {
            const gx = W * 0.08, gy = H * 0.18, gw = W * 0.86, gh = H * 0.58;
            s.line(gx, gy + gh, gx + gw, gy + gh, { color: C.line }); s.line(gx, gy, gx, gy + gh, { color: C.line });
            c.beginPath(); for (let i = 0; i <= 60; i++) { const x = gx + (i / 60) * gw, y = gy + gh * (0.55 - 0.25 * Math.sin(i * 0.35 + t) - 0.1 * Math.sin(i * 1.3)); i ? c.lineTo(x, y) : c.moveTo(x, y); } c.strokeStyle = s.rgba(C.cyan, 0.7); c.lineWidth = 1.8; c.stroke();
            s.text('orders/min — append-only, queried by time range', gx, gy - s.fs(8), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          }
          for (const id in T) {
            const tk = T[id];
            if (tk.a < 0.02) continue;
            if (m === 'graph' && (id === 'alice' || id === 'bob')) s.circle(tk.x, tk.y, 26 * s.u, { color: tk.color, label: tk.label, tint: 0.2, glow: 10, alpha: tk.a });
            else if (m === 'ts') s.circle(tk.x, tk.y, 5 * s.u, { color: tk.color, fill: tk.color, glow: 10, alpha: tk.a, label: '' });
            else s.box(tk.x, tk.y, tw, th, { label: tk.label, color: tk.color, alpha: tk.a, size: 10.5 });
            if (m === 'ts') s.text(tk.label, tk.x, tk.y - 12 * s.u, { size: 9, mono: true, color: C.text2, alpha: tk.a });
          }
          s.text(BEST[m], W / 2, H - s.fs(16), { size: 11.5, weight: 600, color: C.text, maxW: W * 0.94 });
        },
      };
    },
    caption: 'NoSQL is not one thing. Watch the same users and orders reshape themselves for each family. The question is never "SQL or NoSQL?" but <b>"what is my access pattern?"</b> Pick the shape whose cheap operations are the ones your app does all day.',
  },

  // ------------------------------------------------------------------------
  'ch21-choosing-a-datastore': {
    title: 'A no-hype decision tree for picking a datastore',
    aspect: [0.6, 1.3],
    setup(s) {
      const SC = {
        ledger: { name: 'Payments ledger', path: ['q0', 'q1', 'rel', 'q2', 'pg'], why: 'Money needs ACID and ad-hoc queries. Stay on Postgres.' },
        session: { name: 'Session cache', path: ['q0', 'q1', 'kv'], why: 'Sub-ms lookups by key: Redis, usually alongside Postgres.' },
        iot: { name: 'IoT metrics', path: ['q0', 'q1', 'ts'], why: 'Timestamped points and range rollups: a time-series DB (or TimescaleDB).' },
        social: { name: 'Friends of friends', path: ['q0', 'q1', 'graph'], why: 'Traversal is the product: a graph DB (recursive CTEs until it hurts).' },
        feed: { name: 'Feed at huge scale', path: ['q0', 'q1', 'wide'], why: 'Massive writes, read by partition key: wide-column (Cassandra), once measured.' },
        global: { name: 'Global ACID SaaS', path: ['q0', 'q1', 'rel', 'q2', 'q3', 'dsql'], why: 'ACID plus horizontal write scale across regions: distributed SQL.' },
      };
      const keys = Object.keys(SC);
      if (!s.state.sc) s.state.sc = 'ledger';
      if (s.state.auto === undefined) s.state.auto = true;
      const seg = s.seg('sc', keys.map((k) => [k, SC[k].name]), () => { s.state.auto = false; start(); });
      const N = {
        q0: ['Default: Postgres', 0.5, 0.07, 'q'], q1: ['Access pattern?', 0.5, 0.22, 'q'],
        rel: ['Relational', 0.1, 0.42, 'a'], kv: ['Key-value', 0.26, 0.42, 'a'], doc: ['Document', 0.42, 0.42, 'a'], wide: ['Wide-column', 0.58, 0.42, 'a'], graph: ['Graph', 0.74, 0.42, 'a'], ts: ['Time-series', 0.9, 0.42, 'a'],
        q2: ['Strong consistency?', 0.18, 0.6, 'q'], pg: ['Stay on Postgres', 0.1, 0.8, 'leaf'], q3: ['Beyond one node? (measured)', 0.42, 0.72, 'q'], dsql: ['Distributed SQL', 0.42, 0.9, 'leaf'],
      };
      const E = [['q0', 'q1'], ['q1', 'rel'], ['q1', 'kv'], ['q1', 'doc'], ['q1', 'wide'], ['q1', 'graph'], ['q1', 'ts'], ['rel', 'q2'], ['q2', 'pg'], ['q2', 'q3'], ['q3', 'dsql']];
      let step = 0, prog = 0;
      function start() { step = 0; prog = 0; }
      s.every(5.2, () => { if (s.state.auto) { const i = keys.indexOf(s.state.sc); seg.set(keys[(i + 1) % keys.length]); start(); } });
      const pos = (id) => { const [, x, y] = N[id]; return s.portrait ? [s.W * (0.06 + x * 0.88), s.H * (0.04 + y * 0.78)] : [s.W * (0.05 + x * 0.9), s.H * (0.05 + y * 0.82)]; };
      return {
        update(dt) { prog += dt * 1.8; if (prog >= 1) { const path = SC[s.state.sc].path; if (step < path.length - 1) { step++; prog = 0; } else prog = 1; } },
        draw(c, t) {
          const C = s.C, path = SC[s.state.sc].path, P = s.portrait;
          const onPath = (a, b) => { const i = path.indexOf(a); return i >= 0 && path[i + 1] === b && i < step; };
          E.forEach(([a, b]) => { const [x1, y1] = pos(a), [x2, y2] = pos(b); s.line(x1, y1, x2, y2, { color: onPath(a, b) ? C.pc : C.faint, width: onPath(a, b) ? 2.6 : 1.2, curve: 'v' }); });
          // travelling token
          if (step < path.length - 1 || prog < 1) {
            const a = path[Math.min(step, path.length - 1)], b = path[Math.min(step + 1, path.length - 1)];
            const [x1, y1] = pos(a), [x2, y2] = pos(b), e = s.ease.io(Math.min(1, prog));
            const my = (y1 + y2) / 2, u = 1 - e;
            const x = u * u * u * x1 + 3 * u * u * e * x1 + 3 * u * e * e * x2 + e * e * e * x2, y = u * u * u * y1 + 3 * u * u * e * my + 3 * u * e * e * my + e * e * e * y2;
            s.circle(x, y, 6 * s.u, { color: '#fff', fill: '#fff', glow: 18 });
          }
          for (const id in N) {
            const [label, , , kind] = N[id];
            const [x, y] = pos(id);
            const idx = path.indexOf(id), lit = idx >= 0 && idx <= step;
            const final = id === path[path.length - 1] && step === path.length - 1;
            const w = kind === 'a' ? (P ? s.W * 0.135 : 92 * s.u) : (P ? 138 : 150) * s.u;
            s.box(x, y, w, (kind === 'a' ? 26 : 30) * s.u, { label: P && kind === 'a' ? label.replace('Wide-column', 'Wide').replace('Time-series', 'TS').replace('Key-value', 'KV').replace('Relational', 'SQL').replace('Document', 'Doc') : label, color: final ? C.ok : lit ? C.pc : C.line, glow: final ? 20 + 6 * Math.sin(t * 5) : lit ? 8 : 0, tint: lit ? 0.18 : 0.04, size: kind === 'a' ? (P ? 8.5 : 10) : 10.5, dash: kind === 'q' ? null : null });
          }
          const sc = SC[s.state.sc];
          if (step === path.length - 1) s.text(sc.why, s.W / 2, s.H - s.fs(12), { size: 11.5, weight: 650, color: C.ok, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'Start from <b>Postgres</b> and deviate only when a specific, measured requirement forces you. The access pattern decides the family, consistency needs decide whether you stay relational, and only a measured single-node ceiling justifies distributed SQL. Pick a scenario or let the tour run.',
  },

  // ------------------------------------------------------------------------
  'ch22-data-modeling-for-scale': {
    title: 'Normalize or denormalize: pay on read or pay on write',
    aspect: [0.58, 1.3],
    setup(s) {
      if (!s.state.model) s.state.model = 'norm';
      s.seg('model', [['norm', 'Normalized (join on read)'], ['denorm', 'Denormalized (copy on write)']], () => s.restart());
      const norm = s.state.model === 'norm';
      let op = 'read', reads = 0, writes = 0, hl = new Map(), name = 'alice';
      const touch = (key) => hl.set(key, 1);
      const doRead = () => {
        op = 'read'; reads = 0;
        if (norm) { ['f0', 'f1', 'f2'].forEach((k, i) => s.after(i * 0.25, () => { touch(k); reads++; })); ['p0', 'p1', 'p2'].forEach((k, i) => s.after(0.8 + i * 0.25, () => { touch(k); reads++; })); ['u0', 'u1'].forEach((k, i) => s.after(1.6 + i * 0.25, () => { touch(k); reads++; })); }
        else { s.after(0.3, () => { touch('feed'); reads = 1; }); }
      };
      const doWrite = () => {
        op = 'write'; writes = 0; name = name === 'alice' ? 'alice_w' : 'alice';
        if (norm) s.after(0.3, () => { touch('u0'); writes = 1; });
        else for (let i = 0; i < 8; i++) s.after(0.2 + i * 0.22, () => { touch('d' + i); writes++; });
      };
      let k = 0;
      s.every(3.4, () => (k++ % 2 ? doWrite() : doRead()), { now: true });
      return {
        update(dt) { for (const [key, v] of hl) { const nv = v - dt * 1.2; if (nv <= 0) hl.delete(key); else hl.set(key, nv); } },
        draw(c) {
          const C = s.C, W = s.W, H = s.H, P = s.portrait;
          const cell = (key, x, y, w, h, label, col) => s.box(x, y, w, h, { label, color: hl.has(key) ? (op === 'write' ? C.amber : C.ok) : col, glow: (hl.get(key) || 0) * 18, tint: hl.has(key) ? 0.3 : 0.06, size: 9.5, mono: true });
          if (norm) {
            const tables = P ? [['follows', 0.06, 0.1], ['posts', 0.06, 0.38], ['users', 0.06, 0.66]] : [['follows', 0.04, 0.12], ['posts', 0.36, 0.12], ['users', 0.68, 0.12]];
            const rows = { follows: ['me → alice', 'me → bob', 'me → cy'], posts: ['alice: "hi"', 'bob: "yo"', 'cy: "gm"'], users: ['alice', 'bob'] };
            const pre = { follows: 'f', posts: 'p', users: 'u' };
            tables.forEach(([t, x, y]) => {
              const tw = P ? W * 0.88 : W * 0.28;
              s.text(t, W * x, H * y, { size: 10, mono: true, align: 'left', color: C.text3, weight: 700 });
              rows[t].forEach((r, i) => cell(pre[t] + i, W * x + tw / 2, H * y + s.fs(18) + i * s.fs(P ? 21 : 27), tw, s.fs(P ? 18 : 22), t === 'users' && i === 0 ? name : r, C.line));
            });
            if (!P) { s.line(W * 0.33, H * 0.3, W * 0.36, H * 0.3, { color: C.text3, arrow: true }); s.line(W * 0.65, H * 0.3, W * 0.68, H * 0.3, { color: C.text3, arrow: true }); }
          } else {
            s.text('feed_by_user (precomputed, author name copied in)', W * 0.05, H * 0.1, { size: 10, mono: true, align: 'left', color: C.text3, weight: 700 });
            const fw = W * 0.9;
            cell('feed', W / 2, H * 0.1 + s.fs(26), fw, s.fs(26), 'me → [alice: "hi", bob: "yo", cy: "gm"]', C.line);
            s.text(`every post by ${name} copied into followers\' feeds`, W * 0.05, H * 0.32, { size: 10, mono: true, align: 'left', color: C.text3, weight: 700 });
            for (let i = 0; i < 8; i++) { const col = i % (P ? 2 : 4), row = Math.floor(i / (P ? 2 : 4)); const cw = fw / (P ? 2 : 4); cell('d' + i, W * 0.05 + col * cw + cw / 2, H * 0.32 + s.fs(24) + row * s.fs(30), cw - 8, s.fs(24), `feed[${i}]: ${name}`, C.line); }
          }
          const y = H - s.fs(30);
          [['Rows touched to read a feed page', String(reads), op === 'read' ? C.ok : C.text2], ['Rows touched to rename a user', String(writes), op === 'write' ? C.amber : C.text2]].forEach(([k2, v, col], i) => {
            const x = W * 0.05 + i * W * 0.5;
            s.text(k2, x, y, { size: 9.5, mono: true, align: 'left', color: C.text3, maxW: W * 0.45 });
            s.text(v, x, y + s.fs(20), { size: 18, weight: 700, display: true, align: 'left', color: col });
          });
          s.pill(op === 'read' ? 'READ: load my feed' : `WRITE: rename user → ${name}`, W / 2, s.fs(14), { color: op === 'read' ? C.ok : C.amber, solid: true, size: 9 });
        },
      };
    },
    caption: '<b>Normalized</b>: every fact lives once, so a rename touches one row, but reading a feed means joining follows → posts → users. <b>Denormalized</b>: the feed is precomputed and the author\'s name is copied into it, so reads are one lookup, but every rename fans out to every copy, and a half-finished fan-out leaves the copies inconsistent. Model around your hottest query and decide who pays.',
  },
};
