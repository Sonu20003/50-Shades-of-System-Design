// Part X — Architecture & Delivery
export default {
  // ------------------------------------------------------------------------
  'ch45-monolith-vs-microservices': {
    title: 'Monolith → modular monolith → microservices',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.arch) s.state.arch = 'mono';
      s.seg('arch', [['mono', 'Monolith'], ['modular', 'Modular monolith'], ['micro', 'Microservices']], () => {});
      const MODS = [['Users', '#a78bfa'], ['Orders', '#22d3ee'], ['Payments', '#f59e0b'], ['Catalog', '#34d399'], ['Search', '#f472b6'], ['Shipping', '#60a5fa']];
      const mods = MODS.map(([name, color], i) => ({ i, name, color, x: 0, y: 0 }));
      const CALLS = [[1, 0], [1, 2], [1, 3], [1, 5], [4, 3], [2, 0]];
      let fails = 0, calls = 0, latSum = 0, explode = 0;
      s.every(0.35, () => {
        const [a, b] = s.pick(CALLS);
        const A = mods[a], B = mods[b], micro = s.state.arch === 'micro';
        const bad = micro && Math.random() < 0.06;
        calls++; latSum += micro ? s.rand(2, 12) : 0.01;
        s.spawn({ from: A, to: B, dur: micro ? 0.7 : 0.25, r: (micro ? 3.4 : 2.4) * s.u, color: bad ? '#ef4444' : A.color, arc: micro ? 0.15 : 0.3, onDone: () => { if (bad) { fails++; s.burst(B.x, B.y, '#ef4444', 5); } } });
      });
      const target = (i) => {
        const a = s.state.arch, P = s.portrait;
        if (a === 'micro') { const col = i % (P ? 2 : 3), row = Math.floor(i / (P ? 2 : 3)); return P ? [s.W * (0.25 + col * 0.5), s.H * (0.12 + row * 0.2)] : [s.W * (0.18 + col * 0.32), s.H * (0.18 + row * 0.38)]; }
        const col = i % 3, row = Math.floor(i / 3);
        const sp = a === 'modular' ? 1.12 : 0.92;
        return P ? [s.W * (0.5 + (col - 1) * 0.27 * sp), s.H * (0.26 + (row - 0.5) * 0.16 * sp)] : [s.W * (0.5 + (col - 1) * 0.16 * sp), s.H * (0.4 + (row - 0.5) * 0.3 * sp)];
      };
      return {
        layout() { mods.forEach((m, i) => { [m.x, m.y] = target(i); }); },
        update(dt) { const k = 1 - Math.exp(-dt * 4); mods.forEach((m, i) => { const [x, y] = target(i); m.x += (x - m.x) * k; m.y += (y - m.y) * k; }); explode += ((s.state.arch === 'micro' ? 1 : 0) - explode) * k; },
        draw(c) {
          const C = s.C, P = s.portrait, a = s.state.arch;
          const xs = mods.map((m) => m.x), ys = mods.map((m) => m.y);
          // the process boundary (fades as we explode)
          if (explode < 0.95) {
            const pad = 62 * s.u;
            const x0 = Math.min(...xs) - pad, x1 = Math.max(...xs) + pad, y0 = Math.min(...ys) - pad * 0.75, y1 = Math.max(...ys) + pad * 0.75;
            s.rr(x0, y0, x1 - x0, y1 - y0, 18); c.globalAlpha = 1 - explode; c.fillStyle = s.rgba(C.pc, 0.06); c.fill(); c.strokeStyle = C.pc; c.lineWidth = 2; c.stroke(); c.globalAlpha = 1;
            s.text('one process · one deploy · one database', (x0 + x1) / 2, y0 - s.fs(10), { size: 9.5, mono: true, color: C.text2, alpha: 1 - explode });
            s.cyl((x0 + x1) / 2, y1 + 34 * s.u, 120 * s.u, 40 * s.u, { label: 'shared DB', color: C.green, alpha: 1 - explode, size: 10.5 });
          }
          s.drawMovers();
          mods.forEach((m) => {
            const w = (P ? 96 : 104) * s.u, h = 40 * s.u;
            s.box(m.x, m.y, w, h, { label: m.name, sub: a === 'micro' ? 'own deploy' : a === 'modular' ? 'module API' : 'tangled', color: m.color, dash: a === 'modular' ? [5, 3] : null, size: 11 });
            if (explode > 0.3) s.cyl(m.x, m.y + h / 2 + 18 * s.u, 40 * s.u, 20 * s.u, { color: m.color, alpha: explode, label: '' });
          });
          const avgLat = calls ? latSum / calls : 0;
          const rows = a === 'micro' ? [['call latency', '2–12 ms (network)', C.warn], ['failure points', `${fails} failed calls`, fails ? C.bad : C.text2], ['independent deploys', 'yes, per team', C.ok]] : a === 'modular' ? [['call latency', '~10 µs (in-process)', C.ok], ['boundaries', 'enforced in code', C.ok], ['deploys', 'one artifact', C.warn]] : [['call latency', '~10 µs (in-process)', C.ok], ['boundaries', 'anything calls anything', C.bad], ['deploys', 'one artifact', C.warn]];
          rows.forEach(([k, v, col], i) => { const x = s.W * 0.04 + i * s.W * 0.33, y = s.H - s.fs(34); s.text(k, x, y, { size: 9, mono: true, align: 'left', color: C.text3 }); s.text(v, x, y + s.fs(18), { size: 11.5, weight: 700, align: 'left', color: col, maxW: s.W * 0.31 }); });
          void avgLat;
        },
      };
    },
    caption: 'A <b>monolith</b> is fast and simple until modules tangle and every team waits on one deploy. A <b>modular monolith</b> keeps one deploy but enforces boundaries in code, and is often the sweet spot. <b>Microservices</b> buy independent deploys and scaling, and turn every function call into a network call that adds latency, can fail, needs its own data and must be observed. Switch and watch the cost appear.',
  },

  // ------------------------------------------------------------------------
  'ch46-service-comms-and-mesh': {
    title: 'A service mesh: sidecars do mTLS, retries and telemetry',
    aspect: [0.58, 1.25],
    setup(s) {
      if (!s.state.mesh) s.state.mesh = 'mesh';
      s.seg('mesh', [['none', 'Libraries in every service'], ['mesh', 'Sidecar mesh']], () => s.restart());
      const mesh = s.state.mesh === 'mesh';
      const SV = [['Frontend', '#a78bfa'], ['Orders', '#22d3ee'], ['Payments', '#f59e0b'], ['Inventory', '#34d399']];
      const svcs = SV.map(([name, color], i) => ({ i, name, color, x: 0, y: 0, sx: 0, sy: 0, glow: 0 }));
      const cp = { x: 0, y: 0, glow: 0 };
      let mtls = 0, retries = 0, metrics = 0, plaintext = 0;
      const ROUTES = [[0, 1], [1, 2], [1, 3], [0, 3]];
      s.every(0.5, () => {
        const [a, b] = s.pick(ROUTES); const A = svcs[a], B = svcs[b];
        const flaky = Math.random() < 0.18;
        if (!mesh) { plaintext++; s.spawn({ from: A, to: B, dur: 0.7, r: 3.4 * s.u, color: flaky ? '#ef4444' : A.color, onDone: () => { if (flaky) s.burst(B.x, B.y, '#ef4444', 5); } }); return; }
        s.spawn({ from: A, to: () => [A.sx, A.sy], dur: 0.18, r: 3 * s.u, color: A.color, onDone: () => {
          mtls++; metrics++;
          const hop = (retry) => s.spawn({ from: () => [A.sx, A.sy], to: () => [B.sx, B.sy], dur: 0.6, r: 3.6 * s.u, color: retry ? '#f59e0b' : '#22c55e', label: retry ? 'retry' : '🔒', onDone: () => {
            if (flaky && !retry) { retries++; s.burst(B.sx, B.sy, '#ef4444', 4); s.after(0.15, () => hop(true)); return; }
            s.spawn({ from: () => [B.sx, B.sy], to: B, dur: 0.18, r: 3 * s.u, color: B.color }); B.glow = 1;
          } });
          hop(false);
        } });
      });
      if (mesh) s.every(3, () => { cp.glow = 1; svcs.forEach((sv) => s.spawn({ from: cp, to: () => [sv.sx, sv.sy], dur: 0.7, r: 2.4 * s.u, color: '#94a3b8', trail: 0.4 })); });
      return {
        layout() {
          const P = s.portrait;
          const pos = P ? [[0.25, 0.3], [0.75, 0.3], [0.25, 0.62], [0.75, 0.62]] : [[0.12, 0.45], [0.4, 0.3], [0.7, 0.18], [0.7, 0.66]];
          svcs.forEach((sv, i) => { sv.x = s.W * pos[i][0]; sv.y = s.H * pos[i][1]; sv.sx = sv.x + (P ? 0 : 0); sv.sy = sv.y + 34 * s.u; });
          [cp.x, cp.y] = P ? [s.W / 2, s.H * 0.07] : [s.W * 0.4, s.H * 0.08];
        },
        update(dt) { svcs.forEach((sv) => (sv.glow = Math.max(0, sv.glow - dt * 2))); cp.glow = Math.max(0, cp.glow - dt); },
        draw(c) {
          const C = s.C;
          ROUTES.forEach(([a, b]) => s.line(mesh ? svcs[a].sx : svcs[a].x, mesh ? svcs[a].sy : svcs[a].y, mesh ? svcs[b].sx : svcs[b].x, mesh ? svcs[b].sy : svcs[b].y, { color: C.faint }));
          if (mesh) { s.box(cp.x, cp.y, 150 * s.u, 32 * s.u, { label: 'Control plane (Istio/Linkerd)', color: C.text3, glow: cp.glow * 12, size: 9.5 }); svcs.forEach((sv) => s.line(cp.x, cp.y, sv.sx, sv.sy, { color: C.faint, dash: [2, 5] })); }
          s.drawMovers();
          svcs.forEach((sv) => {
            s.box(sv.x, sv.y, 92 * s.u, 36 * s.u, { label: sv.name, sub: mesh ? 'business logic only' : 'retry + TLS + metrics libs', color: sv.color, glow: sv.glow * 14, size: 10.5, subSize: 8 });
            if (mesh) s.box(sv.sx, sv.sy, 64 * s.u, 20 * s.u, { label: 'Envoy sidecar', color: C.ok, size: 8.5, tint: 0.2 });
          });
          const y = s.H - s.fs(30);
          const items = mesh ? [['mTLS calls', mtls, C.ok], ['auto-retries', retries, C.warn], ['spans emitted', metrics, C.cyan]] : [['plaintext calls', plaintext, C.bad], ['retry logic', 'copy-pasted ×4', C.warn], ['telemetry', 'inconsistent', C.warn]];
          items.forEach(([k, v, col], i) => { const x = s.W * 0.04 + i * s.W * 0.33; s.text(k, x, y, { size: 9, mono: true, align: 'left', color: C.text3 }); s.text(String(v), x, y + s.fs(18), { size: 13, weight: 700, align: 'left', color: col }); });
        },
      };
    },
    caption: 'Without a mesh, every service re-implements retries, timeouts, TLS and metrics in its own language and library. A <b>service mesh</b> moves those into a <b>sidecar proxy</b> next to each instance, configured by a control plane: calls are mutually authenticated and encrypted, flaky calls are retried, and every hop emits telemetry. The cost is an extra hop, more moving parts and a real operational learning curve.',
  },

  // ------------------------------------------------------------------------
  'ch47-api-design-and-versioning': {
    title: 'Offset vs cursor pagination while new items arrive',
    aspect: [0.6, 1.3],
    setup(s) {
      if (!s.state.pg) s.state.pg = 'offset';
      s.seg('pg', [['offset', 'LIMIT 5 OFFSET n'], ['cursor', 'WHERE id < cursor LIMIT 5']], () => s.restart());
      const offset = s.state.pg === 'offset';
      let nextId = 120, items = [], page = 0, seen = new Map(), dupes = 0, cursor = null, shown = [], scanned = 0, note = '';
      for (let i = 0; i < 14; i++) items.push({ id: 119 - i, y: 0, isNew: 0 });
      const fetch = () => {
        let res;
        if (offset) { res = items.slice(page * 5, page * 5 + 5); scanned = page * 5 + 5; }
        else { const start = cursor == null ? 0 : items.findIndex((it) => it.id < cursor); res = items.slice(start, start + 5); scanned = 5; }
        res.forEach((it) => { if (seen.has(it.id)) { dupes++; it.dupe = 1.5; } seen.set(it.id, true); });
        shown = res.map((r) => r.id); cursor = res.length ? res[res.length - 1].id : cursor;
        note = `page ${page + 1}: ${res.map((r) => '#' + r.id).join(' ')}`;
        page++;
        if (page >= 3) s.after(3, () => s.restart());
      };
      s.after(0.6, fetch);
      s.after(2.0, () => { for (let k = 0; k < 2; k++) s.after(k * 0.4, () => { items.unshift({ id: nextId++, y: -30, isNew: 1 }); }); });
      s.after(3.4, fetch);
      s.after(6.2, fetch);
      return {
        update(dt) { items.forEach((it, i) => { const ty = i; it.y += (ty - it.y) * (1 - Math.exp(-dt * 6)); it.isNew = Math.max(0, it.isNew - dt * 0.4); if (it.dupe) it.dupe = Math.max(0, it.dupe - dt * 0.3); }); },
        draw(c) {
          const C = s.C, P = s.portrait;
          const lx = s.W * (P ? 0.06 : 0.08), lw = s.W * (P ? 0.5 : 0.32), rh = s.fs(22), y0 = s.H * 0.1;
          s.text('feed (newest first)', lx, y0 - s.fs(12), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          items.forEach((it) => {
            const y = y0 + it.y * rh;
            if (y > s.H - s.fs(40)) return;
            const inPage = shown.includes(it.id);
            const col = it.dupe > 0 && inPage ? C.bad : inPage ? C.pc : it.isNew > 0 ? C.ok : C.line;
            s.box(lx + lw / 2, y + rh / 2, lw, rh - 4, { label: `post #${it.id}${it.isNew > 0.3 ? '  NEW' : ''}${it.dupe > 0 && inPage ? '  DUPLICATE!' : ''}`, color: col, tint: inPage ? 0.22 : 0.05, size: 10, mono: true, glow: it.dupe > 0 && inPage ? 14 : 0 });
          });
          // the request
          const rx = P ? s.W * 0.6 : s.W * 0.48, ry = s.H * 0.12;
          const q = offset ? `GET /posts?limit=5&offset=${Math.max(0, page - 1) * 5}` : `GET /posts?limit=5&cursor=${cursor ?? '∅'}`;
          s.text('request', rx, ry, { size: 9.5, mono: true, align: 'left', color: C.text3 });
          s.text(q, rx, ry + s.fs(18), { size: P ? 9 : 11, mono: true, align: 'left', color: C.text, maxW: s.W - rx - 8 });
          s.text(offset ? `SQL: … OFFSET ${Math.max(0, page - 1) * 5} → DB reads & discards ${Math.max(0, scanned - 5)} rows` : 'SQL: … WHERE id < :cursor → index seek, no discarding', rx, ry + s.fs(40), { size: 9.5, mono: true, align: 'left', color: offset ? C.warn : C.ok, maxW: s.W - rx - 8 });
          s.text(note, rx, ry + s.fs(66), { size: 10, mono: true, align: 'left', color: C.text2, maxW: s.W - rx - 8 });
          s.text(dupes ? `${dupes} duplicate item(s) shown — new posts shifted every offset` : offset ? 'two posts arrive between page 1 and page 2…' : 'cursor pins the position: no duplicates, no skips', s.W / 2, s.H - s.fs(16), { size: 11, weight: 700, color: dupes ? C.bad : offset ? C.text2 : C.ok, maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'APIs live longer than the code behind them, so design for change. A classic trap is <b>offset pagination</b>: when new items arrive between requests, every offset shifts, so users see duplicates or miss items, and deep offsets make the database scan and throw away rows. <b>Cursor (keyset) pagination</b> asks for "items after this one", which stays stable and uses an index seek.',
  },
};
