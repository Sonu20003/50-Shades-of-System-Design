// Turns the static chapter HTML into the interactive reading experience.
import { $, $$, esc, reveal, copyText, isDark, cssVar, mix, rafThrottle, haptic, prefersReduced } from './util.js';

// --------------------------------------------------------------------------
// Mermaid (lazy, themed, re-rendered on theme change)
// --------------------------------------------------------------------------
let mermaidP = null;
let configuredKey = '';
let seq = 0;
let queue = Promise.resolve();
const live = new Set(); // figures currently mounted

function loadMermaid() {
  if (window.mermaid) return Promise.resolve(window.mermaid);
  if (!mermaidP) {
    mermaidP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'vendor/mermaid.min.js';
      s.onload = () => res(window.mermaid);
      s.onerror = () => { mermaidP = null; rej(new Error('mermaid failed to load')); };
      document.head.appendChild(s);
    });
  }
  return mermaidP;
}

function mermaidConfig() {
  const dark = isDark();
  const pc = cssVar('--pc') || '#8b5cf6';
  const pc2 = cssVar('--pc-2') || '#22d3ee';
  const base = dark ? '#12121e' : '#ffffff';
  const text = dark ? '#ececf4' : '#1f1f2b';
  const v = {
    darkMode: dark,
    background: base,
    fontFamily: 'Inter, ui-sans-serif, system-ui, sans-serif',
    fontSize: '14px',
    primaryColor: mix(base, pc, dark ? 0.24 : 0.12),
    primaryTextColor: text,
    primaryBorderColor: pc,
    secondaryColor: mix(base, pc2, dark ? 0.2 : 0.12),
    secondaryTextColor: text,
    secondaryBorderColor: pc2,
    tertiaryColor: dark ? '#191928' : '#f4f3ee',
    tertiaryTextColor: text,
    tertiaryBorderColor: dark ? '#3a3a55' : '#cfcdd8',
    mainBkg: mix(base, pc, dark ? 0.22 : 0.1),
    nodeBorder: pc,
    nodeTextColor: text,
    textColor: text,
    titleColor: dark ? '#ffffff' : '#0f0f18',
    lineColor: dark ? '#8a8aa8' : '#7a7a90',
    clusterBkg: dark ? '#161624' : '#f7f6f2',
    clusterBorder: dark ? '#3a3a55' : '#d6d4de',
    edgeLabelBackground: dark ? '#191928' : '#ffffff',
    actorBkg: mix(base, pc, dark ? 0.24 : 0.12),
    actorBorder: pc,
    actorTextColor: text,
    actorLineColor: dark ? '#55556f' : '#b8b6c4',
    signalColor: dark ? '#c9c9dc' : '#44445a',
    signalTextColor: text,
    labelBoxBkgColor: dark ? '#191928' : '#ffffff',
    labelBoxBorderColor: pc,
    labelTextColor: text,
    loopTextColor: text,
    noteBkgColor: dark ? '#2a2340' : '#fff8db',
    noteTextColor: text,
    noteBorderColor: dark ? '#7c5cff' : '#e0c34a',
    activationBkgColor: dark ? '#26263a' : '#eeeefa',
    activationBorderColor: pc,
    sequenceNumberColor: '#ffffff',
    pie1: '#8b5cf6', pie2: '#22d3ee', pie3: '#34d399', pie4: '#f59e0b', pie5: '#f43f5e', pie6: '#3b82f6', pie7: '#a3e635', pie8: '#ec4899',
    pieTitleTextColor: text, pieLegendTextColor: text, pieStrokeColor: base, pieOuterStrokeColor: base,
    taskBkgColor: mix(base, pc, 0.35), taskBorderColor: pc, taskTextColor: text, taskTextLightColor: text, taskTextDarkColor: text, activeTaskBkgColor: mix(base, pc2, 0.4), activeTaskBorderColor: pc2, gridColor: dark ? '#2c2c42' : '#e2e0e8', doneTaskBkgColor: mix(base, '#34d399', 0.35), doneTaskBorderColor: '#34d399', sectionBkgColor: dark ? '#161624' : '#f4f3ee', altSectionBkgColor: base, sectionBkgColor2: dark ? '#1b1b2c' : '#efeee8', todayLineColor: '#f43f5e',
    stateBkg: mix(base, pc, dark ? 0.24 : 0.12), stateLabelColor: text, compositeBackground: dark ? '#161624' : '#f7f6f2', altBackground: dark ? '#1b1b2c' : '#f1f0ea', transitionColor: dark ? '#8a8aa8' : '#7a7a90', transitionLabelColor: text,
    classText: text,
    fillType0: mix(base, pc, 0.25), fillType1: mix(base, pc2, 0.25), fillType2: mix(base, '#34d399', 0.25), fillType3: mix(base, '#f59e0b', 0.25),
  };
  return {
    key: `${dark}|${pc}|${pc2}`,
    cfg: {
      startOnLoad: false, theme: 'base', themeVariables: v, securityLevel: 'strict',
      flowchart: { curve: 'basis', useMaxWidth: true, htmlLabels: true, padding: 12 },
      sequence: { useMaxWidth: true, mirrorActors: false, showSequenceNumbers: false },
      state: { useMaxWidth: true }, gantt: { useMaxWidth: true }, journey: { useMaxWidth: true }, class: { useMaxWidth: true },
    },
  };
}

function renderDiagram(fig) {
  queue = queue.then(async () => {
    if (!fig.isConnected) return;
    const out = $('.diagram-out', fig);
    const src = $('.mermaid-src', fig).textContent;
    let mm;
    try { mm = await loadMermaid(); } catch (e) { out.innerHTML = `<pre style="text-align:left">${esc(src)}</pre>`; return; }
    const { key, cfg } = mermaidConfig();
    if (configuredKey !== key) { mm.initialize(cfg); configuredKey = key; }
    const id = `mmd-${++seq}`;
    try {
      const { svg } = await mm.render(id, src);
      if (!fig.isConnected) return;
      out.innerHTML = svg;
      out.removeAttribute('aria-busy');
      fig.classList.remove('drawn'); void fig.offsetWidth;
      fig.classList.add('drawn', 'rendered');
    } catch (e) {
      console.warn('mermaid', e);
      out.innerHTML = `<pre style="text-align:left;margin:0;font:12px/1.5 var(--font-mono);white-space:pre-wrap">${esc(src)}</pre>`;
    } finally {
      document.getElementById('d' + id)?.remove();
    }
  });
  return queue;
}

export function rethemeDiagrams() {
  for (const fig of live) if (fig.classList.contains('rendered')) renderDiagram(fig);
}

// --------------------------------------------------------------------------
// Scale ladder: table → animated four-rung ladder
// --------------------------------------------------------------------------
function buildLadder(wrap) {
  const table = $('table', wrap);
  if (!table) return null;
  const heads = $$('thead th', table).map((th) => th.textContent.trim());
  const rows = $$('tbody tr', table);
  if (rows.length < 2 || heads.length < 3) return null;
  const lad = document.createElement('div');
  lad.className = 'ladder';
  lad.innerHTML = rows.map((tr, i) => {
    const tds = [...tr.children];
    const name = tds[0].innerHTML.replace(/🟢|🟡|🟠|🔴|⚪|🟣/gu, '').trim();
    const traffic = tds[1] ? tds[1].innerHTML : '';
    const rest = tds.slice(2).map((td, j) => {
      const label = heads[j + 2] || '';
      const br = /break|next|risk|watch|pain/i.test(label);
      return `<div class="rc-row"><span class="rc-label${br ? ' breaks' : ''}">${esc(label)}</span>${td.innerHTML}</div>`;
    }).join('');
    return `<div class="rung-card" style="--i:${i}"><div class="rc-head"><span class="rc-name">${name}</span><span class="rc-traffic">${traffic}</span></div>${rest}</div>`;
  }).join('') + '<i class="ladder-climber" aria-hidden="true"></i>';
  wrap.replaceWith(lad);
  return lad;
}

// --------------------------------------------------------------------------
// Main entry
// --------------------------------------------------------------------------
export function enhanceArticle(article, { doc, store, openViewer, onTasks }) {
  const offs = [];

  // 1. Scale ladder
  const ladders = $$('.ladder-src', article).map(buildLadder).filter(Boolean);

  // 2. Quick cards → line-by-line terminal
  $$('.quick-card pre code', article).forEach((code) => {
    const lines = code.textContent.split('\n').filter((l) => l.trim());
    code.innerHTML = lines.map((l, i) => `<span class="qc-line" style="--i:${i}">${esc(l)}</span>`).join('');
  });

  // 3. Reveal-on-scroll
  const revealEls = $$(':scope > figure, :scope > .table-wrap, :scope > blockquote:not(.promise), :scope > ul.task-list', article);
  revealEls.forEach((el) => el.setAttribute('data-reveal', el.matches('figure.diagram') ? 'zoom' : ''));
  offs.push(reveal(revealEls));
  offs.push(reveal($$('h2', article), { margin: '0px 0px -15% 0px' }));
  offs.push(reveal([...ladders, ...$$('.quick-card', article)], { margin: '0px 0px -12% 0px' }));

  // 4. Ladder climber follows your scroll
  if (ladders.length) {
    const onScroll = rafThrottle(() => {
      for (const lad of ladders) {
        const r = lad.getBoundingClientRect();
        if (r.bottom < 0 || r.top > innerHeight) continue;
        const cards = $$('.rung-card', lad);
        const mid = innerHeight * 0.5;
        let best = cards[0], bd = Infinity;
        for (const c of cards) { const cr = c.getBoundingClientRect(); const d = Math.abs(cr.top + cr.height / 2 - mid); if (d < bd) { bd = d; best = c; } }
        const climber = $('.ladder-climber', lad);
        if (climber) climber.style.top = best.offsetTop + 18 + 'px';
      }
    });
    addEventListener('scroll', onScroll, { passive: true });
    offs.push(() => removeEventListener('scroll', onScroll));
  }

  // 5. Mermaid: render when near the viewport
  const figs = $$('figure.diagram', article);
  figs.forEach((f) => live.add(f));
  offs.push(() => figs.forEach((f) => live.delete(f)));
  if (figs.length) {
    if ('IntersectionObserver' in window) {
      const io = new IntersectionObserver((ens) => {
        for (const en of ens) if (en.isIntersecting) { io.unobserve(en.target); renderDiagram(en.target); }
      }, { rootMargin: '900px 0px' });
      figs.forEach((f) => io.observe(f));
      offs.push(() => io.disconnect());
    } else figs.forEach(renderDiagram);
  }

  // 6. Objectives checklist (persisted)
  const boxes = $$('.task-cb', article);
  if (boxes.length) {
    const saved = new Set(store.data.tasks[doc.slug] || []);
    boxes.forEach((b) => { b.checked = saved.has(+b.dataset.task); b.closest('li')?.classList.toggle('checked', b.checked); });
    const onChange = (e) => {
      const b = e.target.closest('.task-cb'); if (!b) return;
      b.closest('li')?.classList.toggle('checked', b.checked);
      const on = boxes.filter((x) => x.checked).map((x) => +x.dataset.task);
      store.data.tasks[doc.slug] = on; store.save();
      haptic(b.checked ? 12 : 6);
      if (b.checked) onTasks?.(on.length, boxes.length);
    };
    article.addEventListener('change', onChange);
    offs.push(() => article.removeEventListener('change', onChange));
  }

  // 7. Copy / expand buttons
  const onClick = async (e) => {
    const copy = e.target.closest('.copy-btn');
    if (copy) {
      const pre = copy.closest('figure').querySelector('pre');
      const lines = $$('.qc-line', pre);
      const text = lines.length ? lines.map((l) => l.textContent).join('\n') : pre.textContent;
      const ok = await copyText(text);
      copy.textContent = ok ? 'Copied ✓' : 'Copy failed';
      copy.classList.toggle('ok', ok);
      setTimeout(() => { copy.textContent = 'Copy'; copy.classList.remove('ok'); }, 1600);
      return;
    }
    const dz = e.target.closest('.dg-zoom');
    if (dz) {
      const svg = dz.closest('figure').querySelector('.diagram-out svg');
      if (svg) openViewer(svg.cloneNode(true), doc.short || doc.title);
      return;
    }
    const az = e.target.closest('.ascii-zoom');
    if (az) {
      const pre = az.closest('figure').querySelector('pre');
      openViewer(pre.cloneNode(true), doc.short || doc.title);
      return;
    }
    // Tapping a rendered diagram on touch devices opens the viewer too
    const fig = e.target.closest('figure.diagram.rendered .diagram-out');
    if (fig && matchMedia('(hover: none)').matches) {
      const svg = fig.querySelector('svg');
      if (svg) openViewer(svg.cloneNode(true), doc.short || doc.title);
    }
  };
  article.addEventListener('click', onClick);
  offs.push(() => article.removeEventListener('click', onClick));

  // 8. Mark wide ASCII blocks so they scroll smoothly on phones
  requestAnimationFrame(() => $$('figure.ascii .ascii-scroll', article).forEach((sc) => {
    if (sc.scrollWidth > sc.clientWidth + 4 && !sc.parentElement.querySelector('.wide-hint')) {
      sc.parentElement.classList.add('wide');
      const cap = sc.parentElement.querySelector('figcaption');
      cap?.querySelector('.ascii-zoom')?.insertAdjacentHTML('beforebegin', '<span class="wide-hint">swipe ⟷</span>');
      sc.addEventListener('scroll', () => sc.parentElement.querySelector('.wide-hint')?.remove(), { once: true, passive: true });
    }
  }));

  return () => offs.forEach((f) => f());
}
