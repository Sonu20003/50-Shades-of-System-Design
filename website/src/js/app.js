// ==========================================================================
//  Fifty Shades of System Design — reader app
// ==========================================================================
import { renderHome } from './home.js';
import { enhanceArticle, rethemeDiagrams } from './enhance.js';
import { $, $$, esc, clamp, haptic, onTheme, emitTheme, prefersReduced, rafThrottle } from './util.js';

const view = $('#view');
const body = document.body;

// --------------------------------------------------------------------------
// Persistent state (per device)
// --------------------------------------------------------------------------
const store = {
  data: { read: {}, last: null, tasks: {} },
  load() { try { Object.assign(this.data, JSON.parse(localStorage.getItem('sd50:progress') || '{}')); } catch (e) { /* private mode */ } },
  save() { try { localStorage.setItem('sd50:progress', JSON.stringify(this.data)); } catch (e) { /* ignore */ } },
  get(slug) { return this.data.read[slug] || { p: 0, done: false }; },
  setPct(slug, p) {
    const r = this.data.read[slug] || (this.data.read[slug] = { p: 0, done: false });
    if (p > r.p + 0.004) { r.p = Math.min(1, p); r.t = Date.now(); this.dirty = true; }
    this.data.last = slug;
  },
  markDone(slug) {
    const r = this.data.read[slug] || (this.data.read[slug] = { p: 1, done: false });
    if (r.done) return false;
    r.done = true; r.p = 1; r.t = Date.now(); this.save();
    return true;
  },
  doneCount() { return Object.values(this.data.read).filter((r) => r.done).length; },
};
const settings = {
  data: { theme: 'auto', size: 17, font: 'sans', motion: 'auto' },
  load() { try { Object.assign(this.data, JSON.parse(localStorage.getItem('sd50:settings') || '{}')); } catch (e) { /* ignore */ } },
  save() { try { localStorage.setItem('sd50:settings', JSON.stringify(this.data)); } catch (e) { /* ignore */ } },
};
store.load();
settings.load();

// --------------------------------------------------------------------------
// Data
// --------------------------------------------------------------------------
let M = null;               // manifest
let docMap = new Map();
let glossary = [];
const contentCache = new Map();

async function loadJSON(url) {
  const r = await fetch(url, { cache: 'no-cache' });
  if (!r.ok) throw new Error(`${url} → ${r.status}`);
  return r.json();
}
function loadDoc(slug) {
  if (contentCache.has(slug)) return contentCache.get(slug);
  const p = fetch(`content/${slug}.html?v=${M.build}`).then((r) => { if (!r.ok) throw new Error(r.status); return r.text(); });
  contentCache.set(slug, p);
  p.catch(() => contentCache.delete(slug));
  return p;
}
const partOf = (doc) => (typeof doc.part === 'number' ? M.parts[doc.part - 1] : null);
function docColors(doc) {
  const part = partOf(doc);
  if (part) {
    const next = M.parts[part.id % M.parts.length];
    return [part.color, next.color];
  }
  if (doc.type === 'case-study') return ['#f43f5e', '#f59e0b'];
  if (doc.type === 'appendix') return ['#38bdf8', '#a78bfa'];
  return ['#8b5cf6', '#22d3ee'];
}
function setColors(a, b) {
  document.documentElement.style.setProperty('--pc', a);
  document.documentElement.style.setProperty('--pc-2', b);
}
const numLabel = (doc) => (doc.type === 'chapter' ? String(doc.num).padStart(2, '0') : doc.type === 'appendix' ? doc.num : doc.type === 'case-study' ? doc.emoji || '★' : '');
const shortLabel = (doc) => (doc.type === 'chapter' ? `Ch ${doc.num}` : doc.type === 'appendix' ? `App. ${doc.num}` : doc.type === 'case-study' ? 'Deep dive' : '');
function neighbors(slug) {
  const i = M.order.indexOf(slug);
  return { prev: i > 0 ? docMap.get(M.order[i - 1]) : null, next: i >= 0 && i < M.order.length - 1 ? docMap.get(M.order[i + 1]) : null };
}

// --------------------------------------------------------------------------
// Theme & settings
// --------------------------------------------------------------------------
const mqlLight = matchMedia('(prefers-color-scheme: light)');
function applyTheme() {
  let t = settings.data.theme;
  if (t === 'auto') t = mqlLight.matches ? 'light' : 'dark';
  if (document.documentElement.dataset.theme !== t) {
    document.documentElement.dataset.theme = t;
    emitTheme(t);
  }
  $$('meta[name="theme-color"]').forEach((m) => m.setAttribute('content', t === 'light' ? '#f6f5f1' : '#07070d'));
}
function applySettings() {
  const d = settings.data;
  document.documentElement.style.setProperty('--fs-read', d.size + 'px');
  document.documentElement.dataset.font = d.font;
  if (d.motion === 'reduced' || d.motion === 'full') document.documentElement.dataset.motion = d.motion;
  else delete document.documentElement.dataset.motion;
  applyTheme();
}
mqlLight.addEventListener?.('change', applyTheme);
onTheme(() => rethemeDiagrams());

function settingsHTML() {
  const d = settings.data;
  const seg = (name, opts) => `<div class="seg" data-set="${name}">${opts.map(([v, l]) => `<button type="button" data-v="${v}" class="${String(d[name]) === v ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  return `<div class="settings-panel">
    <div class="set-row"><span class="set-label">Theme</span>${seg('theme', [['auto', 'Auto'], ['dark', 'Dark'], ['light', 'Light']])}</div>
    <div class="set-row"><label for="set-size">Text size · <span id="set-size-v">${d.size}px</span></label>
      <div class="size-preview"><span class="a-small">A</span><input id="set-size" type="range" min="14" max="22" step="0.5" value="${d.size}"><span class="a-big">A</span></div></div>
    <div class="set-row"><span class="set-label">Reading font</span>${seg('font', [['sans', 'Sans'], ['serif', 'Serif']])}</div>
    <div class="set-row"><span class="set-label">Motion</span>${seg('motion', [['auto', 'Auto'], ['full', 'Full'], ['reduced', 'Reduced']])}</div>
    <div class="set-row"><span class="set-label">Progress</span><button type="button" class="vbtn danger" id="set-reset">Reset reading progress</button></div>
  </div>`;
}
function bindSettings(root) {
  const range = $('#set-size', root);
  const paint = () => range.style.setProperty('--v', ((range.value - 14) / 8) * 100 + '%');
  paint();
  range.addEventListener('input', () => {
    settings.data.size = +range.value; $('#set-size-v', root).textContent = range.value + 'px'; paint();
    applySettings(); settings.save();
  });
  $$('.seg', root).forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', seg).forEach((x) => x.classList.toggle('on', x === b));
    settings.data[seg.dataset.set] = b.dataset.v; settings.save(); applySettings(); haptic();
  }));
  $('#set-reset', root).addEventListener('click', () => {
    if (!confirm('Reset all reading progress and checked objectives on this device?')) return;
    store.data = { read: {}, last: null, tasks: {} }; store.save(); refreshSidebar(); toast('Progress reset');
  });
}
let settingsPop = null;
function toggleSettings(force) {
  if (matchMedia('(max-width: 760px)').matches) { openSheet('settings'); return; }
  if (!settingsPop) {
    settingsPop = document.createElement('div');
    settingsPop.id = 'settings-pop';
    document.body.appendChild(settingsPop);
  }
  const show = force ?? !settingsPop.classList.contains('show');
  if (show) { settingsPop.innerHTML = settingsHTML(); bindSettings(settingsPop); }
  settingsPop.classList.toggle('show', show);
}
document.addEventListener('pointerdown', (e) => {
  if (settingsPop?.classList.contains('show') && !settingsPop.contains(e.target) && !e.target.closest('#btn-settings')) settingsPop.classList.remove('show');
});

// --------------------------------------------------------------------------
// Sidebar
// --------------------------------------------------------------------------
function buildSidebar() {
  const link = (d) => {
    const c = docColors(d)[0];
    return `<li><a class="sb-link" href="#/read/${d.slug}" data-slug="${d.slug}" style="--c:${c}"><span class="n">${d.type === 'chapter' ? d.num : d.type === 'appendix' ? d.num : '•'}</span><span>${esc(d.short || d.title)}</span><i class="st"></i></a></li>`;
  };
  const group = (key, roman, name, color, icon, ds) => `<details class="sb-group" data-group="${key}" style="--c:${color}"><summary><span class="sb-ico"><svg><use href="#p-${icon}"/></svg></span><span><span class="sb-roman">${roman}</span>${esc(name)}</span><svg class="sb-chev"><use href="#i-chev"/></svg></summary><ul class="sb-list">${ds.map(link).join('')}</ul></details>`;
  let html = `<a class="sb-home" href="#/"><svg><use href="#i-book"/></svg>Home &amp; table of contents</a><div class="sb-sep"></div>`;
  for (const p of M.parts) html += group(`p${p.id}`, `Part ${p.roman}`, p.name, p.color, p.icon, p.docs.map((s) => docMap.get(s)));
  html += `<div class="sb-sep"></div>`;
  html += group('cases', 'Part XII', 'Architecture Deep Dives', '#f43f5e', 'cases', M.docs.filter((d) => d.type === 'case-study'));
  html += group('appendix', 'Reference', 'Appendices', '#38bdf8', 'appendix', M.docs.filter((d) => d.type === 'appendix'));
  $('#sb-nav').innerHTML = html;
  $('#sb-total').textContent = M.order.length;
  refreshSidebar();
}
function refreshSidebar(activeSlug) {
  $$('.sb-link').forEach((a) => {
    const r = store.get(a.dataset.slug);
    const st = $('.st', a);
    st.className = 'st' + (r.done ? ' done' : r.p > 0.03 ? ' partial' : '');
    st.style.setProperty('--p', Math.round(r.p * 100) + '%');
    if (activeSlug !== undefined) a.classList.toggle('active', a.dataset.slug === activeSlug);
  });
  const done = store.doneCount();
  $('#sb-done').textContent = done;
  $('#sb-ring').style.strokeDashoffset = String(113.1 * (1 - done / M.order.length));
}
function openSidebarFor(slug) {
  const doc = docMap.get(slug);
  const key = !doc ? null : typeof doc.part === 'number' ? `p${doc.part}` : doc.part;
  $$('.sb-group').forEach((g) => { if (g.dataset.group === key) g.open = true; });
  const a = $(`.sb-link[data-slug="${slug}"]`);
  if (a) requestAnimationFrame(() => { const nav = $('#sb-nav'); const r = a.getBoundingClientRect(); const nr = nav.getBoundingClientRect(); if (r.top < nr.top || r.bottom > nr.bottom) nav.scrollTop += r.top - nr.top - nr.height / 3; });
}
const toggleSidebar = (force) => body.classList.toggle('sb-open', force ?? !body.classList.contains('sb-open'));

// --------------------------------------------------------------------------
// Bottom sheet (mobile)
// --------------------------------------------------------------------------
const sheet = $('#sheet');
function openSheet(kind) {
  const sb = $('.sheet-body', sheet);
  if (kind === 'toc') {
    const doc = docMap.get(current.slug);
    if (!doc) return;
    sb.innerHTML = `<h4>On this page</h4>${tocHTML(doc)}`;
    const active = $('.toc-list a.active', sb) || null;
    setTimeout(() => active?.scrollIntoView({ block: 'center' }), 50);
    sb.addEventListener('click', (e) => { if (e.target.closest('a')) closeSheet(); }, { once: true });
  } else if (kind === 'settings') {
    sb.innerHTML = `<h4>Reading settings</h4>${settingsHTML()}`;
    bindSettings(sb);
  }
  sheet.classList.add('show'); sheet.setAttribute('aria-hidden', 'false'); body.classList.add('sheet-open');
}
function closeSheet() { sheet.classList.remove('show'); sheet.setAttribute('aria-hidden', 'true'); body.classList.remove('sheet-open'); }
{ // drag to dismiss
  let y0 = null, dy = 0;
  sheet.addEventListener('touchstart', (e) => { if ($('.sheet-body', sheet).scrollTop > 0 && !e.target.closest('.sheet-grip')) return; y0 = e.touches[0].clientY; dy = 0; sheet.style.transition = 'none'; }, { passive: true });
  sheet.addEventListener('touchmove', (e) => { if (y0 == null) return; dy = Math.max(0, e.touches[0].clientY - y0); sheet.style.transform = `translateY(${dy}px)`; }, { passive: true });
  sheet.addEventListener('touchend', () => { if (y0 == null) return; sheet.style.transition = ''; sheet.style.transform = ''; if (dy > 90) closeSheet(); y0 = null; });
}
$('#scrim').addEventListener('click', () => { toggleSidebar(false); closeSheet(); });

// --------------------------------------------------------------------------
// Toast + confetti
// --------------------------------------------------------------------------
let toastTimer;
export function toast(msg, icon = 'i-check') {
  const t = $('#toast');
  t.innerHTML = `<svg><use href="#${icon}"/></svg><span>${msg}</span>`;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
}
function confetti() {
  if (prefersReduced()) return;
  const c = $('#confetti'); const ctx = c.getContext('2d');
  const dpr = Math.min(2, devicePixelRatio || 1);
  c.width = innerWidth * dpr; c.height = innerHeight * dpr; ctx.scale(dpr, dpr);
  const colors = ['#a78bfa', '#22d3ee', '#34d399', '#facc15', '#f472b6', '#fb923c', getComputedStyle(document.documentElement).getPropertyValue('--pc').trim()];
  const P = [];
  for (let i = 0; i < 170; i++) {
    const fromLeft = i % 2 === 0;
    P.push({ x: fromLeft ? -10 : innerWidth + 10, y: innerHeight * (0.55 + Math.random() * 0.3), vx: (fromLeft ? 1 : -1) * (5 + Math.random() * 9), vy: -(9 + Math.random() * 11), w: 6 + Math.random() * 6, h: 4 + Math.random() * 6, r: Math.random() * 6, vr: (Math.random() - 0.5) * 0.35, c: colors[i % colors.length], life: 0 });
  }
  let t0 = performance.now();
  const step = (t) => {
    const dt = Math.min(32, t - t0) / 16.7; t0 = t;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    let alive = 0;
    for (const p of P) {
      p.life += dt; p.vy += 0.32 * dt; p.vx *= 0.99; p.x += p.vx * dt; p.y += p.vy * dt; p.r += p.vr * dt;
      if (p.y < innerHeight + 20) alive++;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.globalAlpha = Math.max(0, 1 - p.life / 160);
      ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.life * 0.15))); ctx.restore();
    }
    if (alive && P[0].life < 200) requestAnimationFrame(step); else ctx.clearRect(0, 0, innerWidth, innerHeight);
  };
  requestAnimationFrame(step);
}

// --------------------------------------------------------------------------
// Routing
// --------------------------------------------------------------------------
let current = { name: null, slug: null };
let cleanups = [];
let routeToken = 0;
const addCleanup = (fn) => cleanups.push(fn);
function setMode(mode) {
  body.classList.remove('is-home', 'is-reader', 'hide-top');
  if (mode) body.classList.add(mode);
}
function teardown() { for (const fn of cleanups.splice(0)) { try { fn(); } catch (e) { console.warn(e); } } }

function parseRoute() {
  const h = decodeURI(location.hash.replace(/^#/, '')) || '/';
  const seg = h.split('/').filter(Boolean);
  if (!seg.length) return { name: 'home' };
  if (seg[0] === 'read' && seg[1]) return { name: 'read', slug: seg[1], anchor: seg[2] ? seg.slice(2).join('/') : null };
  if (seg[0] === 'part' && seg[1]) return { name: 'home', part: seg[1] };
  if (seg[0] === 'search') { setTimeout(() => openSearch(seg[1] || ''), 50); return { name: current.name ? 'stay' : 'home' }; }
  // Raw anchors (#some-heading, #view): scroll within the current page
  if (!h.startsWith('/')) {
    if (current.name === 'read') return { name: 'read', slug: current.slug, anchor: h };
    document.getElementById(h)?.focus?.();
    return { name: current.name ? 'stay' : 'home' };
  }
  return { name: 'notfound' };
}

async function route() {
  const r = parseRoute();
  if (r.name === 'stay') return;
  closeSearch(); closeSheet(); toggleSidebar(false); hideGloss();
  if (r.name === 'read' && current.name === 'read' && current.slug === r.slug) {
    if (r.anchor) scrollToAnchor(r.anchor, true);
    return;
  }
  const token = ++routeToken;
  let html = null;
  if (r.name === 'read') {
    if (!docMap.has(r.slug)) r.name = 'notfound';
    else {
      try { html = await loadDoc(r.slug); } catch (e) { r.name = 'notfound'; }
      if (token !== routeToken) return;
    }
  }
  const swap = () => {
    teardown();
    if (r.name === 'home') renderHomeView(r);
    else if (r.name === 'read') renderReader(r, html);
    else renderNotFound();
    if (!(r.name === 'read' && r.anchor) && !r.part) window.scrollTo(0, 0);
  };
  const first = current.name === null;
  current = { name: r.name, slug: r.slug || null };
  if (!first && document.startViewTransition && !prefersReduced()) {
    try { document.startViewTransition(swap); } catch (e) { swap(); }
  } else {
    swap();
    if (!first && !prefersReduced()) { view.classList.remove('view-enter'); void view.offsetWidth; view.classList.add('view-enter'); }
  }
}
window.addEventListener('hashchange', route);

// --------------------------------------------------------------------------
// Home
// --------------------------------------------------------------------------
function renderHomeView(r) {
  setMode('is-home');
  setColors('#8b5cf6', '#22d3ee');
  $('#crumbs').innerHTML = '';
  $('#toc-rail').innerHTML = '';
  refreshSidebar(null);
  const cleanup = renderHome(view, { M, docMap, store, docColors, numLabel, partOf, openSearch });
  if (cleanup) addCleanup(cleanup);
  if (r.part) requestAnimationFrame(() => setTimeout(() => {
    const el = $(`#part-${r.part}`);
    if (el) { el.scrollIntoView({ behavior: prefersReduced() ? 'auto' : 'smooth', block: 'center' }); el.classList.add('hl'); setTimeout(() => el.classList.remove('hl'), 2400); }
  }, 120));
  document.title = 'Fifty Shades of System Design';
}

// --------------------------------------------------------------------------
// Reader
// --------------------------------------------------------------------------
function tocHTML(doc) {
  if (!doc.headings.length) return '';
  return `<ul class="toc-list">${doc.headings.map((h) => `<li><a class="l${h.l}" href="#/read/${doc.slug}/${h.id}" data-id="${h.id}">${esc(h.text)}</a></li>`).join('')}<i class="toc-marker"></i></ul>`;
}

function renderReader(r, html) {
  const doc = docMap.get(r.slug);
  const part = partOf(doc);
  const [c1, c2] = docColors(doc);
  setColors(c1, c2);
  setMode('is-reader');
  document.title = `${doc.type === 'chapter' ? doc.num + '. ' : ''}${doc.title} · 50 Shades of System Design`;

  // breadcrumbs
  const crumbPart = part ? `<a href="#/part/${part.id}">Part ${part.roman}</a>` : doc.type === 'case-study' ? '<a href="#/read/case-studies">Deep Dives</a>' : doc.type === 'appendix' ? '<a href="#/read/appendices">Appendices</a>' : '';
  $('#crumbs').innerHTML = `<span class="sep">/</span>${crumbPart}${crumbPart ? '<span class="sep">/</span>' : ''}<span class="cur">${esc(doc.short || doc.title)}</span>`;

  const titleWords = doc.title.split(/\s+/).map((w, i) => `<span class="w" style="animation-delay:${0.08 + i * 0.055}s">${esc(w)}</span>`).join(' ');
  const badges = [];
  if (part) badges.push(`<a class="badge" href="#/part/${part.id}"><svg><use href="#p-${part.icon}"/></svg>Part ${part.roman} · ${esc(part.name)}</a>`);
  if (doc.type === 'chapter') badges.push(`<span class="badge ghost">Chapter ${doc.num} of ${M.book.chapters}</span>`);
  if (doc.type === 'case-study') badges.push(`<a class="badge" href="#/read/case-studies"><svg><use href="#p-cases"/></svg>Architecture Deep Dive</a>`);
  if (doc.type === 'appendix') badges.push(`<a class="badge" href="#/read/appendices"><svg><use href="#p-appendix"/></svg>${esc(doc.label)}</a>`);
  const diff = doc.type === 'chapter' ? `<span title="Difficulty ${doc.difficulty} of 5">Difficulty <span class="diff">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= doc.difficulty ? 'on' : ''}"></i>`).join('')}</span></span>` : '';
  const diagrams = doc.mermaid + doc.ascii;
  const prereq = doc.prereq.length ? `<div class="prereq">Read first:${doc.prereq.map((s) => { const p = docMap.get(s); return `<a class="chip" style="--c:${docColors(p)[0]}" href="#/read/${s}">${shortLabel(p)} · ${esc(p.short)}</a>`; }).join('')}</div>` : '';
  const { prev, next } = neighbors(doc.slug);
  const pnCard = (d, cls, label, icon) => (d ? `<a class="${cls}" href="#/read/${d.slug}" style="--c:${docColors(d)[0]}"><small>${cls === 'prev' ? `<svg><use href="#${icon}"/></svg>` : ''}${label} · ${shortLabel(d) || esc(d.label)}${cls === 'next' ? `<svg><use href="#${icon}"/></svg>` : ''}</small><b>${esc(d.short || d.title)}</b></a>` : '');
  const isReadable = doc.type !== 'index';

  view.innerHTML = `
  <div class="reader">
    <div class="reader-inner">
      <header class="doc-hero">
        ${numLabel(doc) ? `<div class="doc-num" aria-hidden="true">${esc(numLabel(doc))}</div>` : ''}
        <div class="doc-badges">${badges.join('')}</div>
        <h1 class="doc-title">${titleWords}</h1>
        ${doc.kicker ? `<p class="doc-kicker">${esc(doc.kicker)}</p>` : ''}
        <div class="doc-meta">
          ${diff}
          <span><svg><use href="#i-clock"/></svg>${doc.minutes} min read</span>
          ${diagrams ? `<span><svg><use href="#i-diagram"/></svg>${diagrams} diagram${diagrams > 1 ? 's' : ''}</span>` : ''}
          ${doc.updated ? `<span>Updated ${esc(doc.updated)}</span>` : ''}
        </div>
        ${prereq}
        <div id="resume-slot"></div>
      </header>
      <div id="viz-slot"></div>
      <article class="prose" id="article">${html}</article>
      ${isReadable ? `<footer class="doc-end">
        <div class="complete-card${store.get(doc.slug).done ? ' done' : ''}" id="complete-card">
          <div class="big-check"><svg><use href="#i-check"/></svg></div>
          <h3 id="cc-title">${store.get(doc.slug).done ? 'Completed' : 'Reach the end to complete'}</h3>
          <p id="cc-sub">${store.doneCount()} of ${M.order.length} read on this device</p>
          ${next ? `<a class="btn btn-primary" href="#/read/${next.slug}">Next: ${esc(next.short || next.title)}<svg><use href="#i-arrow-r"/></svg></a>` : `<a class="btn btn-primary" href="#/">Back to the book<svg><use href="#i-arrow-r"/></svg></a>`}
        </div>
        <nav class="pn">${pnCard(prev, 'prev', 'Previous', 'i-arrow-l')}${pnCard(next, 'next', 'Next', 'i-arrow-r')}</nav>
      </footer>` : ''}
    </div>
  </div>`;

  const article = $('#article');
  refreshSidebar(doc.slug);
  openSidebarFor(doc.slug);

  // TOC rail
  $('#toc-rail').innerHTML = doc.headings.length ? `<p class="toc-title">On this page</p>${tocHTML(doc)}` : '';

  addCleanup(enhanceArticle(article, {
    doc, store,
    openViewer,
    onTasks(checkedCount, total) {
      if (checkedCount === total && total > 0) toast(`All ${total} objectives checked — nice!`, 'i-spark');
    },
  }));

  // Interactive visualization (lazy-loaded engine)
  const vizSlot = $('#viz-slot');
  let vizCleanup = null;
  import('./viz/engine.js').then((m) => m.mountViz(doc, vizSlot)).then((c) => { if (current.slug === doc.slug) vizCleanup = c; else c?.(); }).catch((e) => console.warn('viz', e));
  addCleanup(() => vizCleanup?.());

  // Resume prompt
  const saved = store.get(doc.slug);
  if (!r.anchor && saved.p > 0.08 && saved.p < 0.95) {
    $('#resume-slot').innerHTML = `<div class="resume"><svg width="18" height="18"><use href="#i-clock"/></svg><span>You were ${Math.round(saved.p * 100)}% through this one.</span><button type="button">Resume</button></div>`;
    $('#resume-slot button').addEventListener('click', () => {
      const top = article.offsetTop + article.offsetHeight * saved.p - innerHeight * 0.5;
      window.scrollTo({ top, behavior: prefersReduced() ? 'auto' : 'smooth' });
      $('#resume-slot').innerHTML = '';
    });
  }

  // Scroll tracking: progress, scrollspy, auto-hide bars
  const bar = $('#read-progress span');
  const heads = doc.headings.map((h) => document.getElementById(h.id)).filter(Boolean);
  let activeId = null;
  let lastY = scrollY;
  let saveTimer = null;
  const onScroll = rafThrottle(() => {
    const y = scrollY;
    const a0 = article.offsetTop, ah = article.offsetHeight;
    const p = clamp((y + innerHeight * 0.85 - a0) / ah, 0, 1);
    bar.style.transform = `scaleX(${p})`;
    if (isReadable) {
      store.setPct(doc.slug, p);
      if (!saveTimer) saveTimer = setTimeout(() => { saveTimer = null; store.save(); refreshSidebar(); }, 1200);
      if (p >= 0.985 && store.markDone(doc.slug)) {
        refreshSidebar();
        const card = $('#complete-card');
        card?.classList.add('done');
        if ($('#cc-title')) $('#cc-title').textContent = 'Completed!';
        if ($('#cc-sub')) $('#cc-sub').textContent = `${store.doneCount()} of ${M.order.length} read on this device`;
        confetti(); haptic(30);
        toast(`${shortLabel(doc) || doc.title} complete — ${store.doneCount()}/${M.order.length}`, 'i-spark');
      }
    }
    // scrollspy
    let id = null;
    for (const h of heads) { if (h.getBoundingClientRect().top < 140) id = h.id; else break; }
    if (id !== activeId) {
      activeId = id;
      for (const list of $$('.toc-list')) {
        let act = null;
        $$('a', list).forEach((a) => { const on = a.dataset.id === id; a.classList.toggle('active', on); if (on) act = a; });
        const mk = $('.toc-marker', list);
        if (mk) { if (act) { mk.style.top = act.offsetTop + 'px'; mk.style.height = act.offsetHeight + 'px'; mk.style.opacity = 1; } else mk.style.opacity = 0; }
        if (act && list.closest('#toc-rail')) { const rail = $('#toc-rail'); const t = act.offsetTop; if (t < rail.scrollTop + 40 || t > rail.scrollTop + rail.clientHeight - 60) rail.scrollTop = t - rail.clientHeight / 3; }
      }
    }
    // auto-hide top bar + dock when scrolling down
    const dy = y - lastY;
    if (Math.abs(dy) > 6) { body.classList.toggle('hide-top', dy > 0 && y > 260); lastY = y; }
  });
  addEventListener('scroll', onScroll, { passive: true });
  addCleanup(() => { removeEventListener('scroll', onScroll); clearTimeout(saveTimer); store.save(); body.classList.remove('hide-top'); bar.style.transform = 'scaleX(0)'; });
  onScroll();

  if (r.anchor) requestAnimationFrame(() => setTimeout(() => scrollToAnchor(r.anchor, false), 60));

  // Prefetch neighbours when idle
  const idle = window.requestIdleCallback || ((f) => setTimeout(f, 1200));
  idle(() => { if (next) loadDoc(next.slug).catch(() => {}); });
}

function scrollToAnchor(id, smooth) {
  const el = document.getElementById(id) || document.getElementById(decodeURIComponent(id));
  if (!el) return;
  // make sure revealed content above doesn't shift the target
  const y = el.getBoundingClientRect().top + scrollY - (parseInt(getComputedStyle(document.documentElement).getPropertyValue('--top-h')) || 60) - 16;
  window.scrollTo({ top: y, behavior: smooth && !prefersReduced() ? 'smooth' : 'auto' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}

function renderNotFound() {
  setMode('');
  setColors('#8b5cf6', '#22d3ee');
  view.innerHTML = `<div class="nf"><div><h1 class="grad-text">404</h1><p>This page took a network partition and never came back.</p><a class="btn btn-primary" href="#/">Back to the book<svg><use href="#i-arrow-r"/></svg></a></div></div>`;
}

// --------------------------------------------------------------------------
// Glossary popover
// --------------------------------------------------------------------------
const pop = $('#gloss-pop');
let popFor = null;
function showGloss(el) {
  const g = glossary[+el.dataset.g];
  if (!g) return;
  popFor = el;
  pop.innerHTML = `<div class="gp-term">${esc(g.term)}</div><div class="gp-def">${g.def}</div>${g.home ? `<a class="gp-go" href="#/read/${g.home}">Deep dive in ${esc(g.homeLabel)} · ${esc(g.homeTitle)}<svg><use href="#i-arrow-r"/></svg></a>` : ''}`;
  pop.classList.add('show'); pop.setAttribute('aria-hidden', 'false');
  if (!matchMedia('(max-width: 760px)').matches) {
    const r = el.getBoundingClientRect();
    const pw = Math.min(340, innerWidth - 24);
    pop.style.width = pw + 'px';
    let left = clamp(r.left + r.width / 2 - pw / 2, 12, innerWidth - pw - 12);
    pop.style.left = left + 'px';
    const ph = pop.offsetHeight;
    pop.style.top = (r.bottom + ph + 16 < innerHeight ? r.bottom + 10 : r.top - ph - 10) + 'px';
  } else { pop.style.width = ''; }
  haptic(8);
}
function hideGloss() { pop.classList.remove('show'); pop.setAttribute('aria-hidden', 'true'); popFor = null; }
document.addEventListener('click', (e) => {
  const g = e.target.closest('.gl');
  if (g) { e.preventDefault(); if (popFor === g) hideGloss(); else showGloss(g); return; }
  if (!e.target.closest('#gloss-pop')) hideGloss();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.classList?.contains('gl')) showGloss(e.target); });
addEventListener('scroll', () => { if (popFor && !matchMedia('(max-width: 760px)').matches) hideGloss(); }, { passive: true });

// --------------------------------------------------------------------------
// Search
// --------------------------------------------------------------------------
const searchEl = $('#search');
const input = $('#search-input');
const results = $('#search-results');
let SI = null;
let sel = 0;
async function ensureIndex() {
  if (SI) return SI;
  const raw = await loadJSON(`data/search.json?v=${M.build}`);
  SI = raw.map((e) => ({ ...e, hl: e.h.toLowerCase(), tl: e.t.toLowerCase(), doc: docMap.get(e.d) }));
  return SI;
}
function openSearch(q = '') {
  searchEl.classList.add('show'); searchEl.setAttribute('aria-hidden', 'false');
  input.value = q;
  setTimeout(() => input.focus(), 30);
  ensureIndex().then(() => runSearch());
}
function closeSearch() { if (!searchEl.classList.contains('show')) return; searchEl.classList.remove('show'); searchEl.setAttribute('aria-hidden', 'true'); input.blur(); }
const SUGGEST = ['consistent hashing', 'p99', 'outbox', 'raft', 'cache stampede', 'token bucket', 'fan-out', 'sharding', 'circuit breaker', 'CAP'];
function runSearch() {
  const q = input.value.trim().toLowerCase();
  if (!q || !SI) {
    results.innerHTML = `<div class="search-empty">Search every chapter, case study and appendix.<div class="suggest">${SUGGEST.map((s) => `<button type="button">${s}</button>`).join('')}</div></div>`;
    return;
  }
  const terms = q.split(/[^\p{L}\p{N}+#.]+/u).filter((t) => t.length > 0);
  const scored = [];
  for (const e of SI) {
    let score = 0, ok = true;
    for (const t of terms) {
      const inH = e.hl.includes(t), inT = e.tl.indexOf(t), inD = (e.doc?.title || '').toLowerCase().includes(t);
      if (!inH && inT < 0 && !inD) { ok = false; break; }
      if (inH) score += 12;
      if (inD) score += 4;
      if (inT >= 0) { let n = 0, i = inT; while (i >= 0 && n < 8) { n++; i = e.tl.indexOf(t, i + t.length); } score += n; }
    }
    if (!ok) continue;
    if (terms.length > 1 && (e.tl.includes(q) || e.hl.includes(q))) score += 15;
    if (e.doc?.type === 'appendix' && e.d === 'd-glossary') score += 2;
    scored.push({ e, score });
  }
  scored.sort((a, b) => b.score - a.score);
  const top = scored.slice(0, 40);
  if (!top.length) { results.innerHTML = `<div class="search-empty">No matches for “${esc(q)}”.<div class="suggest">${SUGGEST.slice(0, 5).map((s) => `<button type="button">${s}</button>`).join('')}</div></div>`; return; }
  // group by doc, keep score order of first hit
  const groups = new Map();
  for (const s of top) { if (!groups.has(s.e.d)) groups.set(s.e.d, []); groups.get(s.e.d).push(s.e); }
  const re = new RegExp(`(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  const mark = (s) => esc(s).replace(re, '<mark>$1</mark>');
  let html = '', idx = 0;
  for (const [slug, items] of groups) {
    const d = docMap.get(slug);
    html += `<div class="sr-group" style="--c:${docColors(d)[0]}"><i></i>${shortLabel(d) || esc(d.label)} · ${esc(d.short || d.title)}</div>`;
    for (const e of items.slice(0, 4)) {
      const pos = Math.max(0, e.tl.indexOf(terms[0]));
      const start = Math.max(0, pos - 60);
      const snip = (start > 0 ? '…' : '') + e.t.slice(start, start + 180) + (start + 180 < e.t.length ? '…' : '');
      html += `<a class="sr-item${idx === 0 ? ' sel' : ''}" data-i="${idx++}" href="#/read/${slug}${e.a ? '/' + e.a : ''}"><b>${mark(e.h)}</b><span>${mark(snip)}</span></a>`;
    }
  }
  results.innerHTML = html;
  sel = 0;
}
input.addEventListener('input', () => { ensureIndex().then(runSearch); });
results.addEventListener('click', (e) => {
  const b = e.target.closest('.suggest button');
  if (b) { input.value = b.textContent; runSearch(); input.focus(); return; }
  if (e.target.closest('.sr-item')) closeSearch();
});
input.addEventListener('keydown', (e) => {
  const items = $$('.sr-item', results);
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    sel = clamp(sel + (e.key === 'ArrowDown' ? 1 : -1), 0, items.length - 1);
    items.forEach((it, i) => it.classList.toggle('sel', i === sel));
    items[sel]?.scrollIntoView({ block: 'nearest' });
  } else if (e.key === 'Enter') {
    const it = items[sel]; if (it) { location.hash = it.getAttribute('href'); closeSearch(); }
  }
});
searchEl.addEventListener('click', (e) => { if (e.target === searchEl) closeSearch(); });
$('#search-close').addEventListener('click', closeSearch);

// --------------------------------------------------------------------------
// Full-screen viewer (diagrams + ascii), pinch/zoom/pan
// --------------------------------------------------------------------------
const viewer = $('#viewer'), vStage = $('#viewer-stage'), vContent = $('#viewer-content');
let vs = { x: 0, y: 0, k: 1 };
const applyV = () => { vContent.style.transform = `translate(${vs.x}px, ${vs.y}px) scale(${vs.k})`; };
function fitV() {
  vs = { x: 0, y: 0, k: 1 }; applyV();
  const sw = vStage.clientWidth, sh = vStage.clientHeight;
  const cw = vContent.offsetWidth, ch = vContent.offsetHeight;
  const k = Math.min(sw / cw, sh / ch, 2.5);
  vs = { k, x: (sw - cw * k) / 2, y: (sh - ch * k) / 2 }; applyV();
}
function openViewer(node, title) {
  vContent.innerHTML = '';
  vContent.appendChild(node);
  const svg = vContent.querySelector('svg');
  if (svg) {
    const vb = svg.viewBox?.baseVal;
    if (vb && vb.width) { svg.setAttribute('width', vb.width); svg.setAttribute('height', vb.height); svg.style.setProperty('width', vb.width + 'px', 'important'); svg.style.setProperty('height', vb.height + 'px', 'important'); }
    svg.style.maxWidth = 'none';
  }
  $('#viewer-title').textContent = title || 'Diagram';
  viewer.classList.add('show'); viewer.setAttribute('aria-hidden', 'false');
  requestAnimationFrame(fitV);
}
function closeViewer() { viewer.classList.remove('show'); viewer.setAttribute('aria-hidden', 'true'); }
$('#viewer-close').addEventListener('click', closeViewer);
$('#viewer-reset').addEventListener('click', fitV);
{
  const pts = new Map();
  let last = null, lastTap = 0;
  vStage.addEventListener('pointerdown', (e) => {
    vStage.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { const now = Date.now(); if (now - lastTap < 300) fitV(); lastTap = now; }
    last = null;
  });
  vStage.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 1) { vs.x += e.clientX - prev.x; vs.y += e.clientY - prev.y; applyV(); }
    else if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y), cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2;
      if (last) {
        const f = d / last.d;
        const r = vStage.getBoundingClientRect();
        const ox = cx - r.left, oy = cy - r.top;
        const nk = clamp(vs.k * f, 0.2, 8);
        const rf = nk / vs.k;
        vs.x = ox - (ox - vs.x) * rf + (cx - last.cx); vs.y = oy - (oy - vs.y) * rf + (cy - last.cy); vs.k = nk; applyV();
      }
      last = { d, cx, cy };
    }
  });
  const up = (e) => { pts.delete(e.pointerId); last = null; };
  vStage.addEventListener('pointerup', up); vStage.addEventListener('pointercancel', up);
  vStage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const r = vStage.getBoundingClientRect();
    const ox = e.clientX - r.left, oy = e.clientY - r.top;
    const nk = clamp(vs.k * Math.exp(-e.deltaY * 0.0015), 0.2, 8), rf = nk / vs.k;
    vs.x = ox - (ox - vs.x) * rf; vs.y = oy - (oy - vs.y) * rf; vs.k = nk; applyV();
  }, { passive: false });
}

// --------------------------------------------------------------------------
// Global controls & keyboard
// --------------------------------------------------------------------------
$('#btn-menu').addEventListener('click', () => toggleSidebar());
$('#btn-close-sb').addEventListener('click', () => toggleSidebar(false));
$('#btn-search').addEventListener('click', () => openSearch());
$('#btn-settings').addEventListener('click', () => toggleSettings());
$('#btn-theme').addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme;
  settings.data.theme = cur === 'dark' ? 'light' : 'dark';
  settings.save(); applyTheme(); haptic();
});
$('#dock').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  haptic(6);
  const act = b.dataset.act;
  if (act === 'menu') toggleSidebar(true);
  else if (act === 'toc') openSheet('toc');
  else if (act === 'search') openSearch();
  else if (act === 'settings') openSheet('settings');
  else if (act === 'top') window.scrollTo({ top: 0, behavior: prefersReduced() ? 'auto' : 'smooth' });
});
$('#sb-nav').addEventListener('click', (e) => { if (e.target.closest('a')) toggleSidebar(false); });
document.addEventListener('keydown', (e) => {
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || '');
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchEl.classList.contains('show') ? closeSearch() : openSearch(); return; }
  if (e.key === 'Escape') { closeSearch(); closeViewer(); closeSheet(); toggleSidebar(false); hideGloss(); settingsPop?.classList.remove('show'); return; }
  if (typing) return;
  if (e.key === '/') { e.preventDefault(); openSearch(); }
  if (current.name === 'read' && (e.key === '[' || e.key === ']')) {
    const { prev, next } = neighbors(current.slug);
    const d = e.key === '[' ? prev : next;
    if (d) location.hash = `#/read/${d.slug}`;
  }
});
addEventListener('scroll', rafThrottle(() => {
  if (current.name !== 'read') body.classList.remove('hide-top');
}), { passive: true });

// Hover-prefetch for internal links (desktop)
document.addEventListener('pointerover', (e) => {
  const a = e.target.closest?.('a[href^="#/read/"]');
  if (!a || !M) return;
  const slug = a.getAttribute('href').split('/')[2];
  if (docMap.has(slug)) loadDoc(slug).catch(() => {});
}, { passive: true });

// --------------------------------------------------------------------------
// Boot
// --------------------------------------------------------------------------
(async function boot() {
  applySettings();
  try {
    M = await loadJSON('data/manifest.json');
  } catch (e) {
    view.innerHTML = `<div class="nf"><div><h1>Offline</h1><p>Couldn't load the book data (${esc(e.message)}). Is the server running?</p></div></div>`;
    $('#boot').classList.add('done');
    return;
  }
  docMap = new Map(M.docs.map((d) => [d.slug, d]));
  buildSidebar();
  loadJSON(`data/glossary.json?v=${M.build}`).then((g) => { glossary = g; }).catch(() => {});
  await route();
  requestAnimationFrame(() => requestAnimationFrame(() => { $('#boot').classList.add('done'); body.classList.remove('booting'); }));
})();
