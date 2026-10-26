// Part XI — Operate, Secure & Optimize
const TAU = Math.PI * 2;

export default {
  // ------------------------------------------------------------------------
  'ch48-observability': {
    title: 'One request, one trace: building the span waterfall',
    aspect: [0.6, 1.4],
    setup(s) {
      let slow = false;
      s.button('🐌 Inject a slow DB query', (b) => { slow = !slow; b.textContent = slow ? '✓ Fix the DB' : '🐌 Inject a slow DB query'; }, { cls: 'danger' });
      // span tree: [name, parent, start, dur, color]
      const build = () => {
        const db = slow ? 180 : 22;
        return [
          ['GET /checkout', -1, 0, 60 + db + 50, '#a78bfa'],
          ['auth.verify', 0, 4, 12, '#22d3ee'],
          ['cart.load', 0, 18, 30, '#34d399'],
          ['redis GET cart:42', 2, 20, 3, '#ef4444'],
          ['pricing.quote', 0, 50, 26 + db, '#f59e0b'],
          ['postgres SELECT prices', 4, 54, db, '#10b981'],
          ['payments.charge', 0, 82 + db, 36, '#f472b6'],
          ['stripe.api POST', 6, 86 + db, 28, '#60a5fa'],
        ];
      };
      let spans = build(), t = 0, traceId = Math.random().toString(16).slice(2, 10);
      const logs = []; const red = [];
      let revealMs = 0;
      return {
        update(dt) {
          t += dt; revealMs += dt * 110;
          const total = spans[0][3];
          spans.forEach((sp, i) => { if (!sp.logged && revealMs >= sp[2]) { sp.logged = true; logs.unshift({ txt: `trace=${traceId} span=${sp[0]} ${i === 5 && slow ? 'WARN slow query 180ms' : 'INFO start'}`, warn: i === 5 && slow, t: 0 }); if (logs.length > 6) logs.pop(); } });
          if (revealMs > total + 160) { red.push(total); if (red.length > 30) red.shift(); spans = build(); revealMs = 0; traceId = Math.random().toString(16).slice(2, 10); }
        },
        draw(c) {
          const C = s.C, P = s.portrait;
          const total = Math.max(...spans.map((sp) => sp[2] + sp[3]));
          const lx = s.W * 0.04, nameW = P ? s.W * 0.36 : s.W * 0.24, bx = lx + nameW, bw = s.W * 0.92 - nameW;
          const y0 = s.H * 0.08, rh = Math.min(s.fs(24), (s.H * (P ? 0.46 : 0.52)) / spans.length);
          s.text(`trace ${traceId}`, lx, y0 - s.fs(6), { size: 9.5, mono: true, align: 'left', color: C.text3 });
          s.text(`${Math.round(Math.min(revealMs, total))} / ${total} ms`, s.W * 0.96, y0 - s.fs(6), { size: 9.5, mono: true, align: 'right', color: C.text3 });
          for (let k = 0; k <= 4; k++) { const x = bx + (k / 4) * bw; s.line(x, y0, x, y0 + rh * spans.length, { color: C.faint, dash: [2, 4] }); }
          spans.forEach((sp, i) => {
            const [name, parent, st, du, col] = sp;
            const y = y0 + i * rh + 4;
            const depth = parent < 0 ? 0 : spans[parent][1] < 0 ? 1 : 2;
            s.text(name, lx + depth * 10, y + rh / 2 - 2, { size: P ? 9 : 10, mono: true, align: 'left', color: revealMs >= st ? C.text : C.text3, maxW: nameW - depth * 10 - 6 });
            if (revealMs < st) return;
            const vis = Math.min(du, revealMs - st);
            const x = bx + (st / total) * bw, w = Math.max(3, (vis / total) * bw);
            const crit = slow && (i === 5 || i === 4);
            s.rr(x, y + 2, w, rh - 8, 4); c.fillStyle = crit ? C.bad : col; c.globalAlpha = 0.85; c.fill(); c.globalAlpha = 1;
            if (vis >= du && w > 34) s.text(`${du}ms`, x + w - 4, y + rh / 2 - 2, { size: 8.5, mono: true, align: 'right', color: '#fff', weight: 700 });
          });
          // RED metrics sparkline
          const my = y0 + rh * spans.length + s.fs(26);
          s.text('RED · duration of last traces', lx, my, { size: 9.5, mono: true, align: 'left', color: C.text3 });
          const gw = s.W * 0.92, gh = s.fs(34), mx = Math.max(300, ...red);
          c.beginPath(); red.forEach((v, i) => { const x = lx + (i / 29) * gw, y = my + s.fs(8) + gh - (v / mx) * gh; i ? c.lineTo(x, y) : c.moveTo(x, y); }); c.strokeStyle = slow ? C.bad : C.ok; c.lineWidth = 2; c.stroke();
          // logs
          const ly = my + gh + s.fs(30);
          s.text('logs (correlated by trace id)', lx, ly, { size: 9.5, mono: true, align: 'left', color: C.text3 });
          logs.forEach((l, i) => { const y = ly + s.fs(16) + i * s.fs(15); if (y > s.H - 6) return; s.text(l.txt, lx, y, { size: 9, mono: true, align: 'left', color: l.warn ? C.warn : C.text2, alpha: 1 - i * 0.13, maxW: s.W * 0.92 }); });
        },
      };
    },
    caption: 'Metrics tell you <i>that</i> something is slow, logs tell you <i>what</i> happened, and a <b>trace</b> tells you <i>where</i>: one request\'s path through every service as nested spans on a shared clock. Inject a slow query and the waterfall shows the critical path, the duration metric jumps, and every log line carries the same trace id so you can pivot between all three.',
  },

  // ------------------------------------------------------------------------
  'ch49-reliability-chaos-dr': {
    title: 'Region outage drill: measuring RPO and RTO',
    aspect: [0.58, 1.3],
    setup(s) {
      if (!s.state.mode) s.state.mode = 'ap';
      s.seg('mode', [['ap', 'Active–passive'], ['aa', 'Active–active']], () => s.restart());
      const aa = s.state.mode === 'aa';
      const R = [{ name: 'us-east (primary)', up: true, serving: true, v: 0, x: 0, y: 0 }, { name: aa ? 'eu-west (active)' : 'eu-west (standby)', up: true, serving: aa, v: 0, x: 0, y: 0 }];
      const users = { x: 0, y: 0 }, dns = { x: 0, y: 0 };
      let outageT = null, rto = null, rpo = null, errors = 0, phase = 'normal', note = '';
      s.button('💥 Chaos: kill us-east', () => {
        if (!R[0].up) return;
        R[0].up = false; R[0].serving = false; outageT = s.t; phase = 'detect'; rto = null;
        const lost = R[0].v - R[1].v; rpo = lost;
        note = 'Health checks failing…';
        if (aa) { s.after(0.6, () => { phase = 'normal'; rto = s.t - outageT; note = 'Anycast/LB drained the dead region in seconds'; }); return; }
        s.after(2, () => { phase = 'promote'; note = 'Detected → promoting standby DB, flipping DNS…'; });
        s.after(4.2, () => { R[1].serving = true; phase = 'normal'; rto = s.t - outageT; note = 'Traffic restored on eu-west'; });
      }, { cls: 'danger' });
      s.button('♻ Restore', () => { R[0].up = true; R[0].serving = true; R[0].v = R[1].v; if (!aa) R[1].serving = false; phase = 'normal'; note = 'us-east back; data resynced'; });
      s.every(0.25, () => {
        const targets = R.filter((r) => r.serving && r.up);
        if (!targets.length) { errors++; s.spawn({ from: users, to: dns, dur: 0.4, r: 3 * s.u, color: '#ef4444', onDone: () => s.burst(dns.x, dns.y, '#ef4444', 3) }); return; }
        const r = s.pick(targets);
        s.spawn({ from: users, to: r, dur: 0.6, r: 3 * s.u, color: '#a78bfa', onDone: () => { r.v++; if (r === R[0] && R[1].up) { const v = r.v; s.after(0.9, () => { if (R[0].up) R[1].v = Math.max(R[1].v, v); }); } if (aa && r === R[1]) R[0].v = Math.max(R[0].v, r.v); } });
      });
      return {
        layout() {
          const P = s.portrait;
          [users.x, users.y] = P ? [s.W / 2, s.H * 0.07] : [s.W * 0.08, s.H * 0.42];
          [dns.x, dns.y] = P ? [s.W / 2, s.H * 0.22] : [s.W * 0.28, s.H * 0.42];
          [R[0].x, R[0].y] = P ? [s.W * 0.27, s.H * 0.47] : [s.W * 0.66, s.H * 0.2];
          [R[1].x, R[1].y] = P ? [s.W * 0.73, s.H * 0.47] : [s.W * 0.66, s.H * 0.64];
        },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          R.forEach((r) => s.line(dns.x, dns.y, r.x, r.y, { color: r.serving && r.up ? C.line : C.faint, dash: r.serving ? null : [4, 5], curve: P ? 'v' : true }));
          s.line(R[0].x, R[0].y, R[1].x, R[1].y, { color: R[0].up ? s.rgba(C.cyan, 0.5) : C.faint, dash: [3, 4], flow: 20 });
          s.drawMovers();
          s.user(users.x, users.y, { color: C.violet, size: 1.3 });
          s.box(dns.x, dns.y, 92 * s.u, 34 * s.u, { label: aa ? 'Global LB' : 'DNS / GSLB', color: C.indigo, size: 10.5 });
          R.forEach((r) => {
            const w = (P ? 140 : 176) * s.u, h = 92 * s.u;
            s.box(r.x, r.y, w, h, { color: !r.up ? C.bad : r.serving ? C.ok : C.text3, dash: r.serving ? null : [5, 4], tint: !r.up ? 0.18 : 0.06, label: '' });
            s.text(r.name, r.x, r.y - h / 2 + s.fs(13), { size: 10, weight: 700, color: !r.up ? C.bad : C.text });
            s.box(r.x - w * 0.22, r.y + 6, w * 0.34, 26 * s.u, { label: 'app', color: C.cyan, size: 9.5, alpha: r.up ? 1 : 0.35 });
            s.cyl(r.x + w * 0.22, r.y + 8, w * 0.34, 36 * s.u, { label: `v${r.v}`, color: C.green, size: 10, alpha: r.up ? 1 : 0.35 });
            if (!r.up) s.text('✕ REGION DOWN', r.x, r.y + h / 2 - s.fs(10), { size: 10, weight: 800, color: C.bad });
          });
          const y = s.H - s.fs(46);
          const live = outageT != null && rto == null ? s.t - outageT : rto;
          const cells = [['RTO (downtime)', live != null ? `${live.toFixed(1)} s${rto == null ? '…' : ''}` : '—', rto == null && live != null ? C.bad : C.ok], ['RPO (data lost)', rpo != null ? `${rpo} write${rpo === 1 ? '' : 's'}` : '—', rpo ? C.warn : C.ok], ['failed requests', String(errors), errors ? C.bad : C.ok]];
          cells.forEach(([k, v, col], i) => { const x = s.W * 0.04 + i * s.W * 0.33; s.text(k, x, y, { size: 9, mono: true, align: 'left', color: C.text3 }); s.text(v, x, y + s.fs(19), { size: 16, weight: 700, display: true, align: 'left', color: col }); });
          if (note) s.text(note, s.W / 2, s.H - s.fs(8), { size: 10, mono: true, color: C.text2, maxW: s.W * 0.94 });
          void t; void phase;
        },
      };
    },
    caption: 'Disaster recovery comes down to two numbers. <b>RTO</b> is how long you are down, and <b>RPO</b> is how much recent data you lose, here the writes that had not replicated yet. <b>Active–passive</b> is cheaper but needs detection, promotion and DNS flips, so minutes of downtime are realistic. <b>Active–active</b> already serves from both regions, so losing one costs capacity, not availability. Chaos drills are how you find out which one you really have.',
  },

  // ------------------------------------------------------------------------
  'ch50-security-at-scale': {
    title: 'Defense in depth: every layer stops a different attack',
    aspect: [0.62, 1.15],
    setup(s) {
      const RINGS = [['Edge: WAF + DDoS scrubbing', '#ef4444'], ['Gateway: authentication', '#f59e0b'], ['Service: authorization (zero trust)', '#22d3ee'], ['Data: encryption + least privilege', '#34d399']];
      const ATTACKS = [
        { name: 'DDoS flood', ring: 0, color: '#ef4444' }, { name: 'SQL injection', ring: 0, color: '#ef4444' },
        { name: 'stolen/forged token', ring: 1, color: '#f59e0b' }, { name: 'IDOR: /orders/123 not yours', ring: 2, color: '#22d3ee' },
        { name: 'compromised pod lateral move', ring: 2, color: '#22d3ee' }, { name: 'stolen disk / backup', ring: 3, color: '#34d399' },
      ];
      const blocked = [0, 0, 0, 0]; let legit = 0, flood = 0, lastMsg = '', msgT = 0;
      s.button('🌊 DDoS flood', () => { flood = 3; }, { cls: 'danger' });
      let cx = 0, cy = 0, R = 0;
      const ringR = (k) => R * (1 - k * 0.22);
      s.every(0.45, () => {
        const isAttack = Math.random() < 0.55 || flood > 0;
        const a = Math.random() * TAU;
        const from = [cx + Math.cos(a) * R * 1.35, cy + Math.sin(a) * R * 1.35];
        if (!isAttack) { s.spawn({ from, to: [cx, cy], dur: 1.6, r: 3.4 * s.u, color: '#a78bfa', ease: s.ease.io, onDone: () => legit++ }); return; }
        const atk = flood > 0 ? ATTACKS[0] : s.pick(ATTACKS);
        const stopR = ringR(atk.ring);
        const to = [cx + Math.cos(a) * stopR, cy + Math.sin(a) * stopR];
        s.spawn({ from, to, dur: 1.1 * (1 - atk.ring * 0.1), r: 3.6 * s.u, color: '#f43f5e', onDone: () => { blocked[atk.ring]++; s.burst(to[0], to[1], RINGS[atk.ring][1], 8); lastMsg = `${atk.name} → stopped at ${RINGS[atk.ring][0].split(':')[0].toLowerCase()}`; msgT = 2; } });
      });
      s.every(0.08, () => { if (flood <= 0) return; const a = Math.random() * TAU; const from = [cx + Math.cos(a) * R * 1.35, cy + Math.sin(a) * R * 1.35], to = [cx + Math.cos(a) * R, cy + Math.sin(a) * R]; s.spawn({ from, to, dur: 0.6, r: 2.4 * s.u, color: '#ef4444', onDone: () => blocked[0]++ }); });
      return {
        layout() { cx = s.portrait ? s.W / 2 : s.W * 0.36; cy = s.portrait ? s.H * 0.4 : s.H * 0.5; R = Math.min(s.portrait ? s.W * 0.33 : s.H * 0.36, s.portrait ? s.H * 0.27 : s.W * 0.26); },
        update(dt) { flood = Math.max(0, flood - dt); msgT = Math.max(0, msgT - dt); },
        draw(c, t) {
          const C = s.C, P = s.portrait;
          RINGS.forEach(([name, col], k) => {
            const r = ringR(k);
            c.beginPath(); c.arc(cx, cy, r, 0, TAU); c.fillStyle = s.rgba(col, 0.05); c.fill();
            c.setLineDash([6, 5]); c.lineDashOffset = -t * 10 * (k % 2 ? 1 : -1); c.strokeStyle = s.rgba(col, 0.75); c.lineWidth = 2; c.stroke(); c.setLineDash([]);
          });
          s.cyl(cx, cy, 70 * s.u, 50 * s.u, { label: 'DATA', color: C.green, glow: 14, size: 12 });
          s.drawMovers();
          // legend with counters
          const lx = P ? s.W * 0.06 : s.W * 0.7, ly = P ? s.H * 0.74 : s.H * 0.16;
          RINGS.forEach(([name, col], k) => { const y = ly + k * s.fs(P ? 19 : 34); c.fillStyle = col; c.fillRect(lx, y - 5, 10, 10); s.text(name, lx + 16, y, { size: P ? 9.5 : 10.5, align: 'left', color: C.text, maxW: s.W * (P ? 0.66 : 0.24) }); s.text(String(blocked[k]), P ? s.W * 0.94 : s.W * 0.97, y, { size: 10.5, mono: true, align: 'right', color: col, weight: 700 }); });
          const by = P ? ly + 4 * s.fs(19) + s.fs(6) : ly + 4 * s.fs(34) + s.fs(4);
          s.text(`legitimate requests served: ${legit}`, lx, by, { size: 10.5, mono: true, align: 'left', color: C.violet });
          if (msgT > 0) s.text(lastMsg, s.W / 2, s.H - s.fs(12), { size: 11, weight: 650, color: C.text, alpha: Math.min(1, msgT), maxW: s.W * 0.94 });
        },
      };
    },
    caption: 'No single control is enough, so you layer them. The <b>edge</b> absorbs floods and blocks obvious exploits. The <b>gateway</b> authenticates every caller. <b>Services</b> authorize every request, including internal ones, because zero trust means no "trusted network". The <b>data</b> layer encrypts and grants least privilege. Each attack is stopped by a different layer, so a failure in one is caught by the next.',
  },
};
