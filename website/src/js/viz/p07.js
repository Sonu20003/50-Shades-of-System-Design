// Part VII — Distributed Systems Theory
const TAU = Math.PI * 2;

export default {
  // ------------------------------------------------------------------------
  'ch32-cap-pacelc-consistency': {
    title: 'CAP in one button: partition the network, then choose',
    aspect: [0.58, 1.2],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'cp';
      s.seg('mode', [['cp', 'CP — refuse when unsure'], ['ap', 'AP — answer anyway']], () => s.restart());
      const cp = s.state.mode === 'cp';
      let cut = false;
      const btn = s.button('✂ Partition the network', (b) => { cut = !cut; b.textContent = cut ? '🔗 Heal the partition' : '✂ Partition the network'; if (!cut) heal(); }, { cls: 'danger' });
      void btn;
      const A = { name: 'Node A · us-east', x: 0, y: 0, val: 1, ver: 1, glow: 0 }, B = { name: 'Node B · eu-west', x: 0, y: 0, val: 1, ver: 1, glow: 0 };
      const cA = { x: 0, y: 0 }, cB = { x: 0, y: 0 };
      let errors = 0, conflicts = 0, stale = 0, msg = 'Healthy: every write replicates (PACELC "else" → latency vs consistency)';
      let side = 0;
      s.every(0.9, () => {
        side ^= 1;
        const [cl, node, other] = side ? [cA, A, B] : [cB, B, A];
        const write = Math.random() < 0.6;
        s.spawn({ from: cl, to: node, dur: 0.35, r: 4 * s.u, color: write ? '#a78bfa' : '#22d3ee', label: write ? 'write' : 'read', onDone: () => {
          node.glow = 1;
          if (cut && cp && node === B) { errors++; msg = 'CP: B cannot reach the majority → returns an ERROR (unavailable)'; s.burst(node.x, node.y, '#ef4444', 8); return; }
          if (write) {
            node.val = s.randi(2, 99); node.ver = (node === A ? 1000 : 2000) + s.t;
            if (!cut) s.spawn({ from: node, to: other, dur: 0.6, r: 3 * s.u, color: '#22d3ee', onDone: () => { other.val = node.val; other.ver = node.ver; other.glow = 1; } });
            else { msg = cp ? 'CP: the majority side (A) keeps serving writes' : 'AP: both sides accept writes — values DIVERGE'; }
            s.spawn({ from: node, to: cl, dur: 0.35, r: 3 * s.u, color: '#22c55e' });
          } else {
            const isStale = cut && !cp && node.val !== other.val;
            if (isStale) { stale++; msg = 'AP: read answered locally — may be stale'; }
            s.spawn({ from: node, to: cl, dur: 0.35, r: 3 * s.u, color: isStale ? '#f59e0b' : '#22c55e' });
          }
        } });
      });
      function heal() {
        if (!cp && A.val !== B.val) {
          conflicts++;
          const win = A.ver > B.ver ? A : B, lose = win === A ? B : A;
          msg = `Healed: conflict! last-write-wins keeps ${win.val}, silently drops ${lose.val}`;
          s.spawn({ from: win, to: lose, dur: 0.8, r: 5 * s.u, color: '#f59e0b', label: 'LWW merge', onDone: () => { lose.val = win.val; lose.ver = win.ver; lose.glow = 1; } });
        } else { msg = 'Healed: B catches up from A'; B.val = A.val; }
      }
      return {
        layout() {
          const P = s.portrait;
          [A.x, A.y] = P ? [s.W * 0.5, s.H * 0.25] : [s.W * 0.28, s.H * 0.42];
          [B.x, B.y] = P ? [s.W * 0.5, s.H * 0.62] : [s.W * 0.72, s.H * 0.42];
          [cA.x, cA.y] = P ? [s.W * 0.14, s.H * 0.25] : [s.W * 0.07, s.H * 0.42];
          [cB.x, cB.y] = P ? [s.W * 0.86, s.H * 0.62] : [s.W * 0.93, s.H * 0.42];
        },
        update(dt) { A.glow = Math.max(0, A.glow - dt * 2); B.glow = Math.max(0, B.glow - dt * 2); },
        draw(c, t) {
          const C = s.C;
          // network link
          if (cut) {
            s.line(A.x, A.y, B.x, B.y, { color: C.bad, dash: [6, 6], width: 2 });
            const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
            s.circle(mx, my, 14 * s.u, { color: C.bad, tint: 0.2, label: '✂', size: 13, glow: 10 + 6 * Math.sin(t * 6) });
          } else s.line(A.x, A.y, B.x, B.y, { color: C.line, width: 2, dash: [8, 6], flow: 30 });
          s.drawMovers();
          s.user(cA.x, cA.y, { color: C.violet, size: 1.2 }); s.user(cB.x, cB.y, { color: C.pink, size: 1.2 });
          [A, B].forEach((n) => {
            const down = cut && cp && n === B;
            s.cyl(n.x, n.y, 128 * s.u, 74 * s.u, { label: `x = ${n.val}`, sub: n.name, color: down ? C.bad : cut && !cp && A.val !== B.val ? C.warn : C.green, glow: n.glow * 18, size: 15 });
          });
          const y = s.H - s.fs(38);
          s.text(msg, s.W / 2, y, { size: 11, weight: 650, color: cut ? (cp ? C.bad : C.warn) : C.ok, maxW: s.W * 0.94 });
          s.text(`errors (unavailable): ${errors}   ·   stale reads: ${stale}   ·   lost conflicts: ${conflicts}`, s.W / 2, y + s.fs(20), { size: 10, mono: true, color: C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'CAP only bites during a <b>partition</b>, and then you must pick. <b>CP</b>: the minority side refuses rather than risk a wrong answer, so you get errors but never stale data. <b>AP</b>: both sides keep answering, so reads can be stale and concurrent writes conflict, and when the network heals someone\'s write is dropped. PACELC adds the everyday case: even without a partition, consistency costs latency.',
  },

  // ------------------------------------------------------------------------
  'ch33-consensus-paxos-raft': {
    title: 'Raft, live: elections, heartbeats and majority commits',
    aspect: [0.62, 1.2],
    setup(s) {
      const N = 5;
      const nodes = Array.from({ length: N }, (_, i) => ({ i, role: 'follower', term: 1, voted: null, timeout: 0, timer: 0, up: true, log: 0, x: 0, y: 0, votes: 0, glow: 0 }));
      const reset = (n) => { n.timeout = s.rand(2.2, 3.8); n.timer = 0; };
      nodes.forEach(reset);
      nodes[0].role = 'leader'; nodes[0].timer = 0;
      let commit = 0, msg = 'Node 1 is leader for term 1', cx = 0, cy = 0, R = 0;
      s.button('💥 Kill the leader', () => { const L = nodes.find((n) => n.role === 'leader' && n.up); if (L) { L.up = false; L.role = 'follower'; msg = `Leader ${L.i + 1} crashed — followers will time out…`; } }, { cls: 'danger' });
      s.button('♻ Revive all', () => nodes.forEach((n) => { if (!n.up) { n.up = true; n.role = 'follower'; reset(n); } }));
      s.button('✍ Client write', () => write(), { cls: 'primary' });
      const leader = () => nodes.find((n) => n.role === 'leader' && n.up);
      function write() {
        const L = leader(); if (!L) { msg = 'No leader — the write must wait (CP)'; return; }
        L.log++; L.glow = 1;
      }
      s.every(2.2, write);
      // heartbeats / AppendEntries
      s.every(0.7, () => {
        const L = leader(); if (!L) return;
        let acks = 1;
        const want = L.log;
        nodes.forEach((n) => {
          if (n === L || !n.up) return;
          s.spawn({ from: L, to: n, dur: 0.35, r: 3 * s.u, color: '#22d3ee', onDone: () => {
            if (!n.up) return;
            if (L.term >= n.term) { n.term = L.term; n.role = 'follower'; reset(n); n.log = Math.max(n.log, want); n.glow = 0.6; }
            s.spawn({ from: n, to: L, dur: 0.35, r: 2.4 * s.u, color: '#22c55e', onDone: () => { acks++; if (acks >= 3 && want > commit) { commit = want; msg = `Entry ${want} replicated to a majority → COMMITTED`; } } });
          } });
        });
      });
      function startElection(n) {
        n.role = 'candidate'; n.term++; n.voted = n.i; n.votes = 1; reset(n); n.glow = 1;
        msg = `Node ${n.i + 1} timed out → candidate for term ${n.term}, requesting votes`;
        nodes.forEach((o) => {
          if (o === n || !o.up) return;
          s.spawn({ from: n, to: o, dur: 0.4, r: 3.2 * s.u, color: '#f59e0b', label: 'vote?', onDone: () => {
            if (!o.up) return;
            const grant = n.term > o.term || (n.term === o.term && (o.voted == null || o.voted === n.i));
            const upToDate = n.log >= o.log;
            if (n.term > o.term) { o.term = n.term; o.voted = null; if (o.role !== 'follower') o.role = 'follower'; }
            if (grant && upToDate && o.voted == null) { o.voted = n.i; reset(o); }
            const yes = o.voted === n.i;
            s.spawn({ from: o, to: n, dur: 0.4, r: 3.2 * s.u, color: yes ? '#22c55e' : '#ef4444', onDone: () => {
              if (n.role !== 'candidate' || !n.up) return;
              if (yes) n.votes++;
              if (n.votes >= 3) { n.role = 'leader'; n.glow = 1; msg = `Node ${n.i + 1} won a majority (${n.votes}/5) → LEADER for term ${n.term}`; nodes.forEach((m) => { if (m !== n && m.role === 'leader') m.role = 'follower'; }); }
            } });
          } });
        });
      }
      return {
        layout() { cx = s.W / 2; cy = s.portrait ? s.H * 0.4 : s.H * 0.47; R = Math.min(s.W * (s.portrait ? 0.34 : 0.26), s.H * (s.portrait ? 0.3 : 0.36)); nodes.forEach((n, i) => { const a = -Math.PI / 2 + (i / N) * TAU; n.x = cx + Math.cos(a) * R; n.y = cy + Math.sin(a) * R; }); },
        update(dt) {
          nodes.forEach((n) => {
            n.glow = Math.max(0, n.glow - dt * 1.5);
            if (!n.up || n.role === 'leader') return;
            n.timer += dt;
            if (n.timer >= n.timeout) { if (n.role === 'candidate') { n.voted = null; } startElection(n); }
          });
        },
        draw(c, t) {
          const C = s.C;
          for (let i = 0; i < N; i++) for (let j = i + 1; j < N; j++) s.line(nodes[i].x, nodes[i].y, nodes[j].x, nodes[j].y, { color: C.faint });
          s.drawMovers();
          nodes.forEach((n) => {
            const col = !n.up ? C.bad : n.role === 'leader' ? C.amber : n.role === 'candidate' ? C.pink : C.cyan;
            const r = 30 * s.u;
            // election timeout ring
            if (n.up && n.role !== 'leader') { c.beginPath(); c.arc(n.x, n.y, r + 7 * s.u, -Math.PI / 2, -Math.PI / 2 + TAU * (n.timer / n.timeout)); c.strokeStyle = s.rgba(col, 0.75); c.lineWidth = 3 * s.u; c.stroke(); }
            if (n.role === 'leader' && n.up) { s.circle(n.x, n.y, r + 9 * s.u + Math.sin(t * 5) * 2, { color: C.amber, fill: false, glow: 18, lw: 2 }); }
            s.circle(n.x, n.y, r, { color: col, tint: 0.2, glow: n.glow * 18, label: n.up ? `N${n.i + 1}` : '✕', sub: n.up ? `${n.role === 'leader' ? '★ leader' : n.role} · t${n.term}` : 'down', size: 12 });
            // log
            const lx = n.x - 30 * s.u, ly = n.y + r + 12 * s.u;
            for (let k = 0; k < Math.min(n.log, 8); k++) { const idx = n.log - Math.min(n.log, 8) + k + 1; s.rr(lx + k * 8 * s.u, ly, 6.5 * s.u, 8 * s.u, 2); c.fillStyle = idx <= commit ? C.ok : s.rgba(C.text3, 0.7); c.fill(); }
          });
          s.text(msg, s.W / 2, s.H - s.fs(30), { size: 11, weight: 650, color: C.text, maxW: s.W * 0.94 });
          s.text(`commit index ${commit} · ■ committed  ■ uncommitted · ring = election timeout`, s.W / 2, s.H - s.fs(12), { size: 9.5, mono: true, color: C.text3, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'The leader sends heartbeats; each follower resets its <b>randomized election timeout</b> (the ring) when one arrives. Kill the leader and the first follower to time out becomes a candidate, bumps the <b>term</b> and asks for votes. A <b>majority</b> (3 of 5) makes it leader. Entries are committed only once a majority has stored them, which is why consensus survives 2 failures but stalls without a quorum.',
  },

  // ------------------------------------------------------------------------
  'ch34-time-clocks-ordering': {
    title: 'Wall clocks lie: Lamport and vector clocks restore causality',
    aspect: [0.58, 1.15],
    setup(s) {
      if (!s.state.clk) s.state.clk = 'wall';
      s.seg('clk', [['wall', 'Physical clocks (skewed)'], ['lamport', 'Lamport clock'], ['vector', 'Vector clock']], () => s.restart());
      const clk = s.state.clk;
      // scripted events: [proc, kind, partner]
      const SCRIPT = [[0, 'local'], [0, 'send', 1], [1, 'local'], [1, 'recv', 0], [2, 'local'], [1, 'send', 2], [2, 'recv', 1], [0, 'local'], [2, 'send', 0], [0, 'recv', 2], [1, 'local']];
      const SKEW = [0, 45, -20];
      const procs = [0, 1, 2].map((i) => ({ i, L: 0, V: [0, 0, 0] }));
      const events = []; const msgs = [];
      let k = 0, tNow = 0, inflight = null;
      const stamp = (p, recv) => {
        if (clk === 'lamport') { p.L = Math.max(p.L, recv ? recv.L : 0) + 1; return String(p.L); }
        if (clk === 'vector') { if (recv) p.V = p.V.map((v, j) => Math.max(v, recv.V[j])); p.V[p.i]++; return `[${p.V.join(',')}]`; }
        return `${Math.round(tNow * 10 + SKEW[p.i])}ms`;
      };
      s.every(0.9, () => {
        if (k >= SCRIPT.length) { s.after(3, () => s.restart()); k++; return; }
        if (k > SCRIPT.length) return;
        const [pi, kind, partner] = SCRIPT[k++];
        const p = procs[pi];
        if (kind === 'recv') {
          const m = msgs.find((x) => x.to === pi && !x.recvd);
          if (m) { m.recvd = true; const ev = { p: pi, x: tNow, kind, label: stamp(p, m.payload), from: m.ev }; events.push(ev); m.recvEv = ev; ev.violation = clk === 'wall' && parseInt(ev.label) < parseInt(m.ev.label); }
        } else {
          const ev = { p: pi, x: tNow, kind, label: stamp(p) };
          events.push(ev);
          if (kind === 'send') msgs.push({ to: partner, ev, payload: { L: p.L, V: p.V.slice() } });
        }
        tNow += 1;
        void inflight;
      });
      return {
        draw(c) {
          const C = s.C, P = s.portrait;
          const x0 = s.W * 0.14, x1 = s.W * 0.96, y0 = s.H * 0.16, gap = s.H * (P ? 0.24 : 0.26);
          const X = (t) => x0 + (t / SCRIPT.length) * (x1 - x0);
          const Y = (p) => y0 + p * gap;
          ['P1', 'P2', 'P3'].forEach((n, i) => {
            s.line(x0, Y(i), x1, Y(i), { color: C.line, width: 1.5 });
            s.pill(n, s.W * 0.06, Y(i), { color: [C.violet, C.cyan, C.amber][i], solid: true, size: 9.5 });
            if (clk === 'wall' && SKEW[i]) s.text(`${SKEW[i] > 0 ? '+' : ''}${SKEW[i]}ms`, 4, Y(i) + s.fs(16), { size: 8.5, mono: true, color: C.warn, align: 'left' });
          });
          msgs.forEach((m) => { if (m.recvEv) { const a = m.ev, b = m.recvEv; s.line(X(a.x), Y(a.p), X(b.x), Y(b.p), { color: b.violation ? C.bad : C.pc, width: 1.8, arrow: true, head: 8 }); } });
          events.forEach((e) => {
            const col = e.violation ? C.bad : e.kind === 'send' ? C.pc : e.kind === 'recv' ? C.ok : C.text2;
            s.circle(X(e.x), Y(e.p), 6 * s.u, { color: col, fill: col, glow: e.violation ? 16 : 6 });
            s.text(e.label, X(e.x), Y(e.p) - s.fs(14), { size: P ? 8.5 : 10, mono: true, weight: 700, color: e.violation ? C.bad : C.text });
          });
          const v = events.find((e) => e.violation);
          const note = clk === 'wall' ? (v ? `A message was received at ${v.label}, "before" it was sent at ${v.from.label}. Skewed clocks broke causality.` : 'Each process stamps events with its own (skewed) wall clock…') : clk === 'lamport' ? 'Lamport: increment on every event; on receive take max(local, msg)+1. If a → b then L(a) < L(b) — but not the reverse.' : 'Vector clocks: one counter per process. Compare element-wise: ≤ everywhere means happened-before; otherwise the events are concurrent.';
          s.text(note, s.W / 2, s.H - s.fs(16), { size: 10.5, weight: 600, color: v && clk === 'wall' ? C.bad : C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'Distributed machines cannot agree on "now". With skewed <b>physical clocks</b>, a message can appear to arrive before it was sent. <b>Lamport clocks</b> guarantee that if A caused B, A gets a smaller number. <b>Vector clocks</b> go further: they can tell you two events were <i>concurrent</i>, which is what you need to detect conflicts. Spanner\'s TrueTime instead bounds clock error and waits it out.',
  },

  // ------------------------------------------------------------------------
  'ch35-distributed-transactions': {
    title: 'Two-phase commit vs sagas with compensation',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = '2pc';
      s.seg('mode', [['2pc', 'Two-phase commit'], ['saga', 'Saga (compensate)']], () => s.restart());
      const two = s.state.mode === '2pc';
      const P = [{ name: 'Orders', color: '#a78bfa' }, { name: 'Payments', color: '#22d3ee' }, { name: 'Inventory', color: '#f59e0b' }].map((p, i) => ({ ...p, i, x: 0, y: 0, state: 'idle', lock: false, glow: 0 }));
      const coord = { x: 0, y: 0, up: true, label: two ? 'Coordinator' : 'Saga orchestrator' };
      let msg = '', crashAfterPrepare = false, failInv = s.state.fail ?? true, wait = 0, round = 0;
      if (two) s.button('💥 Crash coordinator after PREPARE', () => { crashAfterPrepare = true; }, { cls: 'danger' });
      else s.button(failInv ? '✅ Let inventory succeed' : '❌ Make inventory fail', (b) => { failInv = !failInv; s.state.fail = failInv; b.textContent = failInv ? '✅ Let inventory succeed' : '❌ Make inventory fail'; });
      const send = (a, b, label, col, then) => s.spawn({ from: a, to: b, dur: 0.55, r: 4.2 * s.u, color: col, label, onDone: then });
      const run2pc = () => {
        round++; P.forEach((p) => { p.state = 'idle'; p.lock = false; }); coord.up = true;
        msg = 'Phase 1: PREPARE — can you commit?';
        let votes = 0;
        P.forEach((p) => send(coord, p, 'prepare', '#f59e0b', () => { p.state = 'prepared'; p.lock = true; p.glow = 1; send(p, coord, 'YES', '#22c55e', () => {
          if (++votes < 3) return;
          if (crashAfterPrepare) { crashAfterPrepare = false; coord.up = false; wait = 0; msg = 'Coordinator crashed! Participants voted YES and must WAIT, holding locks…'; s.after(5, () => { coord.up = true; msg = 'Coordinator recovers from its log → Phase 2: COMMIT'; commitAll(); }); return; }
          msg = 'Phase 2: everyone voted YES → COMMIT'; commitAll();
        }); }));
      };
      const commitAll = () => P.forEach((p) => send(coord, p, 'commit', '#22c55e', () => { p.state = 'committed'; p.lock = false; p.glow = 1; }));
      const STEPS = [['create order', 'cancel order'], ['charge card', 'refund card'], ['reserve stock', '']];
      const runSaga = () => {
        round++; P.forEach((p) => { p.state = 'idle'; p.lock = false; });
        const step = (i) => {
          if (i >= 3) { msg = 'All local transactions committed — saga complete ✓'; return; }
          msg = `T${i + 1}: ${STEPS[i][0]} (local commit, no global lock)`;
          send(coord, P[i], `T${i + 1}`, P[i].color, () => {
            if (i === 2 && failInv) { P[i].state = 'failed'; P[i].glow = 1; msg = 'T3 failed: out of stock → run compensations backwards'; s.after(0.8, () => comp(1)); return; }
            P[i].state = 'done'; P[i].glow = 1; step(i + 1);
          });
        };
        const comp = (i) => {
          if (i < 0) { msg = 'Compensated: refunded and cancelled. Semantically undone (not rolled back)'; return; }
          send(coord, P[i], `C${i + 1}`, '#ef4444', () => { P[i].state = 'compensated'; P[i].glow = 1; msg = `C${i + 1}: ${STEPS[i][1]}`; s.after(0.3, () => comp(i - 1)); });
        };
        step(0);
      };
      s.every(two ? 8 : 7, () => (two ? run2pc() : runSaga()), { now: true });
      return {
        layout() {
          [coord.x, coord.y] = s.portrait ? [s.W / 2, s.H * 0.12] : [s.W * 0.5, s.H * 0.14];
          P.forEach((p, i) => { [p.x, p.y] = s.portrait ? [s.W * (0.18 + i * 0.32), s.H * 0.52] : [s.W * (0.2 + i * 0.3), s.H * 0.58]; });
        },
        update(dt) { P.forEach((p) => (p.glow = Math.max(0, p.glow - dt * 1.5))); if (!coord.up) wait += dt; },
        draw(c, t) {
          const C = s.C;
          P.forEach((p) => s.line(coord.x, coord.y, p.x, p.y, { color: C.faint }));
          s.drawMovers();
          s.box(coord.x, coord.y, 130 * s.u, 40 * s.u, { label: coord.up ? coord.label : 'COORDINATOR DOWN', color: coord.up ? C.indigo : C.bad, dash: coord.up ? null : [4, 3], size: 11 });
          P.forEach((p) => {
            const col = p.state === 'committed' || p.state === 'done' ? C.ok : p.state === 'failed' ? C.bad : p.state === 'compensated' ? C.warn : p.state === 'prepared' ? C.amber : p.color;
            s.cyl(p.x, p.y, (s.portrait ? 92 : 110) * s.u, 62 * s.u, { label: p.name, sub: p.state, color: col, glow: p.glow * 16, size: 11 });
            if (p.lock) s.pill(`🔒 locked${!coord.up ? ` ${wait.toFixed(1)}s` : ''}`, p.x, p.y + 44 * s.u, { color: coord.up ? C.amber : C.bad, solid: !coord.up, size: 8.5 });
          });
          s.text(msg, s.W / 2, s.H - s.fs(18), { size: 11.5, weight: 650, color: msg.includes('crash') || msg.includes('failed') ? C.bad : C.text, maxW: s.W * 0.94 });
          void t; void round;
        },
      };
    },
    caption: '<b>2PC</b> gives atomicity across services. Everyone prepares and holds locks, then the coordinator says commit. If it crashes after PREPARE, participants are stuck "in doubt", holding locks until it returns. A <b>saga</b> runs a chain of local transactions with no global lock. When a step fails, it runs <b>compensating</b> actions backwards, so it is eventually consistent and you must design the undo.',
  },

  // ------------------------------------------------------------------------
  'ch36-quorums-and-crdts': {
    title: 'Quorums (R + W > N) and conflict-free replicated data types',
    aspect: [0.6, 1.25],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'quorum';
      s.seg('mode', [['quorum', 'Quorum reads & writes'], ['crdt', 'CRDT counter merge']], () => s.restart());
      if (s.state.mode === 'quorum') {
        s.slider('W', { label: 'Write quorum W', min: 1, max: 5, value: 3 });
        s.slider('R', { label: 'Read quorum R', min: 1, max: 5, value: 3 });
        const N = 5;
        const reps = Array.from({ length: N }, (_, i) => ({ i, v: 1, x: 0, y: 0, hl: 0, rd: 0 }));
        const client = { x: 0, y: 0 };
        let latest = 1, result = '', ok = true, stats = { fresh: 0, stale: 0 };
        const cycle = () => {
          latest++;
          const ws = [...reps].sort(() => Math.random() - 0.5).slice(0, s.state.W);
          ws.forEach((r) => s.spawn({ from: client, to: r, dur: 0.5, r: 3.5 * s.u, color: '#a78bfa', label: `v${latest}`, onDone: () => { r.v = latest; r.hl = 1; } }));
          s.after(1.6, () => {
            const rs = [...reps].sort(() => Math.random() - 0.5).slice(0, s.state.R);
            let got = 0, best = 0;
            rs.forEach((r) => s.spawn({ from: client, to: r, dur: 0.45, r: 3 * s.u, color: '#22d3ee', onDone: () => { r.rd = 1; s.spawn({ from: r, to: client, dur: 0.45, r: 3 * s.u, color: r.v === latest ? '#22c55e' : '#f59e0b', label: `v${r.v}`, onDone: () => {
              best = Math.max(best, r.v);
              if (++got === rs.length) {
                ok = best === latest; ok ? stats.fresh++ : stats.stale++;
                result = ok ? `read returned v${best} — latest ✓` : `read returned v${best} — STALE (latest is v${latest})`;
                rs.forEach((x) => { if (x.v < best) s.spawn({ from: client, to: x, dur: 0.5, r: 2.5 * s.u, color: '#14b8a6', label: 'repair', onDone: () => { x.v = best; } }); });
              }
            } }); } }));
          });
        };
        s.every(4.2, cycle, { now: true });
        return {
          layout() {
            [client.x, client.y] = [s.W / 2, s.portrait ? s.H * 0.42 : s.H * 0.47];
            const R = Math.min(s.W * (s.portrait ? 0.36 : 0.27), s.H * (s.portrait ? 0.27 : 0.36));
            reps.forEach((r, i) => { const a = -Math.PI / 2 + (i / N) * TAU; r.x = client.x + Math.cos(a) * R; r.y = client.y + Math.sin(a) * R; });
          },
          update(dt) { reps.forEach((r) => { r.hl = Math.max(0, r.hl - dt); r.rd = Math.max(0, r.rd - dt); }); },
          draw(c) {
            const C = s.C;
            reps.forEach((r) => s.line(client.x, client.y, r.x, r.y, { color: C.faint }));
            s.drawMovers();
            s.box(client.x, client.y, 76 * s.u, 34 * s.u, { label: 'Coordinator', color: C.violet, size: 10 });
            reps.forEach((r) => s.cyl(r.x, r.y, 70 * s.u, 48 * s.u, { label: `v${r.v}`, sub: `replica ${r.i + 1}`, color: r.v === latest ? C.ok : C.warn, glow: r.hl * 16 + r.rd * 10, size: 14 }));
            const W = s.state.W, R = s.state.R, overlap = R + W > N;
            s.text(`R + W = ${R + W} ${overlap ? '>' : '≤'} N = ${N}  →  ${overlap ? 'every read overlaps the last write' : 'reads can miss the latest write'}`, s.W / 2, s.H - s.fs(34), { size: 11.5, weight: 700, color: overlap ? C.ok : C.warn, maxW: s.W * 0.94 });
            s.text(result ? `${result} · fresh ${stats.fresh} / stale ${stats.stale}` : '', s.W / 2, s.H - s.fs(14), { size: 10, mono: true, color: ok ? C.text2 : C.warn, maxW: s.W * 0.94 });
          },
        };
      }
      // ---- CRDT G-counter ----
      const reps = [0, 1, 2].map((i) => ({ i, V: [0, 0, 0], x: 0, y: 0, glow: 0, name: ['phone', 'laptop', 'server'][i] }));
      let online = true;
      s.button('📴 Go offline / 📶 online', () => { online = !online; });
      s.every(0.7, () => { const r = s.pick(reps); r.V[r.i]++; r.glow = 1; });
      s.every(1.3, () => {
        if (!online) return;
        const a = s.pick(reps), b = s.pick(reps.filter((x) => x !== a));
        const snap = a.V.slice();
        s.spawn({ from: a, to: b, dur: 0.7, r: 4 * s.u, color: '#22d3ee', label: `[${snap.join(',')}]`, onDone: () => { b.V = b.V.map((v, j) => Math.max(v, snap[j])); b.glow = 1; } });
      });
      return {
        layout() { reps.forEach((r, i) => { if (s.portrait) { r.x = s.W * (0.2 + i * 0.3); r.y = s.H * (i === 1 ? 0.22 : 0.48); } else { r.x = s.W * (0.18 + i * 0.32); r.y = s.H * (i === 1 ? 0.25 : 0.55); } }); },
        update(dt) { reps.forEach((r) => (r.glow = Math.max(0, r.glow - dt * 2))); },
        draw(c) {
          const C = s.C;
          for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) s.line(reps[i].x, reps[i].y, reps[j].x, reps[j].y, { color: online ? C.faint : s.rgba(C.bad, 0.4), dash: online ? null : [4, 5] });
          s.drawMovers();
          const sums = reps.map((r) => r.V.reduce((a, b) => a + b, 0));
          const conv = sums.every((x) => x === sums[0]);
          reps.forEach((r, i) => s.box(r.x, r.y, 108 * s.u, 58 * s.u, { label: `count = ${sums[i]}`, sub: `${r.name} [${r.V.join(',')}]`, color: conv ? C.ok : C.cyan, glow: r.glow * 16, size: 13 }));
          s.text(online ? (conv ? 'All replicas agree — merge = element-wise max, so order and duplicates don\'t matter' : 'Gossiping… replicas converge without coordination') : 'Offline: each replica keeps counting locally — no conflicts are possible', s.W / 2, s.H - s.fs(18), { size: 11, weight: 650, color: conv ? C.ok : C.text2, maxW: s.W * 0.94 });
        },
      };
    },
    caption: '<b>Quorums</b>: write to W replicas, read from R. If R + W > N, every read set overlaps the latest write set, so at least one replica has the newest version; read repair then fixes stale replicas. Drop R or W and reads can go stale. <b>CRDTs</b> sidestep coordination entirely: a G-counter keeps one slot per replica and merges by element-wise max, so replicas always converge.',
  },
};
