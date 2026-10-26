#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  50 Shades of System Design — static site builder
//  Reads the book's Markdown (../parts, ../case-studies, ../appendices) and
//  produces a fully offline single-page reader in ./dist
//
//    node build.mjs          → build once
//    node serve.mjs          → serve ./dist on the LAN (see serve.mjs)
// ---------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import MarkdownIt from 'markdown-it';
import GithubSlugger from 'github-slugger';
import hljs from 'highlight.js';
import yaml from 'js-yaml';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(__dirname, 'src');
const DIST = path.join(__dirname, 'dist');
const NM = path.join(__dirname, 'node_modules');

const t0 = Date.now();
const BUILD_ID = Date.now().toString(36);
const posix = (p) => p.split(path.sep).join('/');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const warnings = [];

// ---------------------------------------------------------------------------
// 1. Book structure
// ---------------------------------------------------------------------------
const PART_STYLE = [
  // color, icon id
  ['#8b5cf6', 'compass'],   // I   Foundations
  ['#3b82f6', 'server'],    // II  Compute
  ['#06b6d4', 'globe'],     // III Edge & network
  ['#10b981', 'database'],  // IV  Data foundations
  ['#f59e0b', 'zap'],       // V   Caching
  ['#f97316', 'layers'],    // VI  Scaling data
  ['#ef4444', 'atom'],      // VII Distributed theory
  ['#ec4899', 'radio'],     // VIII Async
  ['#a855f7', 'shield'],    // IX  Resilience
  ['#14b8a6', 'boxes'],     // X   Architecture
  ['#84cc16', 'activity'],  // XI  Operate/secure
];

const readme = read('README.md');

// Part names + taglines + chapter blurbs come from the README table of contents.
const partsMeta = [];
{
  const re = /^### Part ([IVXL]+) — (.+)\n\*(.+)\*\n/gm;
  let m;
  while ((m = re.exec(readme))) partsMeta.push({ roman: m[1], name: m[2].trim(), tagline: m[3].trim() });
}
const tocRows = new Map(); // file → {short, blurb, difficulty}
{
  const re = /^\|\s*(\d+)\s*\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*(\d)\s*\|\s*(.+?)\s*\|\s*$/gm;
  let m;
  while ((m = re.exec(readme))) tocRows.set(m[3], { short: m[2], difficulty: +m[4], blurb: m[5] });
}
const appendixRows = new Map();
{
  const re = /^\|\s*([A-E])\s*\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*(.+?)\s*\|\s*$/gm;
  let m;
  while ((m = re.exec(readme))) appendixRows.set(m[3], { short: m[2], blurb: m[4] });
}
const caseRows = new Map();
{
  const re = /^\|\s*(\S+)\s+\*\*([^*]+)\*\*\s*\|\s*(.+?)\s*\|\s*\[([^\]]+)\]\(([^)]+)\)\s*\|\s*$/gm;
  let m;
  while ((m = re.exec(readme))) caseRows.set(m[5], { emoji: m[1], short: m[2], blurb: m[3] });
}

function listMd(relDir) {
  return fs.readdirSync(path.join(ROOT, relDir)).filter((f) => f.endsWith('.md')).sort().map((f) => `${relDir}/${f}`);
}

function splitFrontMatter(raw) {
  const m = raw.match(/^---\n([\s\S]*?)\n---\n/);
  if (!m) return { fm: {}, body: raw };
  let fm = {};
  try { fm = yaml.load(m[1]) || {}; } catch (e) { warnings.push(`front-matter parse error: ${e.message}`); }
  return { fm, body: raw.slice(m[0].length) };
}

const docs = [];
const parts = [];

// Chapters
const partDirs = fs.readdirSync(path.join(ROOT, 'parts')).filter((d) => /^\d\d-/.test(d)).sort();
partDirs.forEach((dir, pi) => {
  const meta = partsMeta[pi] || { roman: String(pi + 1), name: dir, tagline: '' };
  const [color, icon] = PART_STYLE[pi % PART_STYLE.length];
  const part = { id: pi + 1, roman: meta.roman, name: meta.name, tagline: meta.tagline, color, icon, dir, docs: [] };
  parts.push(part);
  for (const file of listMd(`parts/${dir}`)) {
    const { fm, body } = splitFrontMatter(read(file));
    const row = tocRows.get(file) || {};
    const slug = path.basename(file, '.md');
    docs.push({
      slug, file, type: 'chapter', fm, body,
      num: fm.chapter, part: part.id,
      label: `Chapter ${fm.chapter}`,
      short: row.short || fm.title,
      blurb: row.blurb || '',
      difficulty: fm.difficulty || row.difficulty || 1,
      color,
    });
    part.docs.push(slug);
  }
});

// Case studies (README order: Reddit, Twitter/X, Instagram, YouTube)
const caseOrder = [...caseRows.keys()].filter((f) => f.startsWith('case-studies/'));
const caseFiles = listMd('case-studies').filter((f) => !f.endsWith('README.md'))
  .sort((a, b) => (caseOrder.indexOf(a) + 99) % 99 - (caseOrder.indexOf(b) + 99) % 99);
caseFiles.forEach((file, i) => {
  const { fm, body } = splitFrontMatter(read(file));
  const row = caseRows.get(file) || {};
  docs.push({
    slug: path.basename(file, '.md'), file, type: 'case-study', fm, body,
    num: i + 1, part: 'cases', label: 'Architecture Deep Dive',
    short: row.short || fm.title, blurb: row.blurb || '', emoji: row.emoji || '',
    difficulty: 3, color: '#f43f5e',
  });
});

// Appendices
listMd('appendices').filter((f) => !f.endsWith('README.md')).forEach((file) => {
  const { fm, body } = splitFrontMatter(read(file));
  const row = appendixRows.get(file) || {};
  docs.push({
    slug: path.basename(file, '.md'), file, type: 'appendix', fm, body,
    num: fm.appendix, part: 'appendix', label: `Appendix ${fm.appendix}`,
    short: row.short || fm.title, blurb: row.blurb || '', difficulty: 1, color: '#94a3b8',
  });
});

// Index-ish pages (rendered as normal pages)
for (const [file, slug, label] of [
  ['case-studies/README.md', 'case-studies', 'Part XII'],
  ['appendices/README.md', 'appendices', 'Reference'],
  ['README.md', 'about', 'About the book'],
]) {
  const { fm, body } = splitFrontMatter(read(file));
  docs.push({ slug, file, type: 'index', fm, body, part: 'index', label, short: '', blurb: '', difficulty: 1, color: '#64748b' });
}

const byFile = new Map(docs.map((d) => [d.file, d]));
const bySlug = new Map(docs.map((d) => [d.slug, d]));
const byFmSlug = new Map(docs.filter((d) => d.fm.slug).map((d) => [d.fm.slug, d]));

// ---------------------------------------------------------------------------
// 2. Link resolution
// ---------------------------------------------------------------------------
function resolveHref(href, doc) {
  if (!href) return { href: '#' };
  if (/^(https?:|mailto:)/i.test(href)) return { href, external: true };
  if (href.startsWith('#')) return { href: `#/read/${doc.slug}/${href.slice(1)}`, internal: true, slug: doc.slug };
  const [p, anchor] = href.split('#');
  const abs = path.posix.normalize(path.posix.join(path.posix.dirname(doc.file), p));
  if (abs === 'README.md') {
    if (anchor && /part-xii|case/.test(anchor)) return { href: '#/read/case-studies', internal: true, slug: 'case-studies' };
    return { href: '#/', internal: true };
  }
  if (abs === 'AGENT.md') return { href: '#/read/about', internal: true, slug: 'about' };
  const target = byFile.get(abs);
  if (!target) {
    warnings.push(`unresolved link in ${doc.file}: ${href}`);
    return { href: '#/' };
  }
  return { href: `#/read/${target.slug}${anchor ? '/' + anchor : ''}`, internal: true, slug: target.slug };
}

// ---------------------------------------------------------------------------
// 3. Glossary
// ---------------------------------------------------------------------------
const GLOSSARY_SKIP = new Set(['Consistency (CAP)', 'Index']);
const GLOSSARY_ALIASES = {
  'Event time vs processing time': ['event time', 'processing time'],
  'Happens-before (→)': ['happens-before'],
  'Keyset / cursor pagination': ['keyset pagination', 'cursor pagination'],
  'Log (commit log)': ['commit log'],
  'Percentile (pN)': ['percentile'],
  'Postmortem (blameless)': ['postmortem', 'post-mortem'],
  'Trace / span': ['distributed trace', 'distributed tracing'],
  'Bounded context': ['bounded context'],
  'Disaster recovery (DR)': ['disaster recovery'],
};

const glossary = [];
{
  const gdoc = bySlug.get('d-glossary');
  const lines = gdoc.body.split('\n');
  const items = [];
  for (const line of lines) {
    if (line.startsWith('- **')) items.push(line);
    else if (/^\s{2,}\S/.test(line) && items.length) items[items.length - 1] += ' ' + line.trim();
    else if (!line.trim()) { /* blank */ }
  }
  for (const it of items) {
    const m = it.match(/^- \*\*(.+?)\*\*(\s*\([^)]*\))?\s*—\s*(.*)$/);
    if (!m) { warnings.push(`glossary line not parsed: ${it.slice(0, 60)}`); continue; }
    const full = m[1].trim();
    if (GLOSSARY_SKIP.has(full)) { glossary.push({ term: full, defMd: m[3], aliases: [] }); continue; }
    let aliases = GLOSSARY_ALIASES[full];
    if (!aliases) {
      aliases = [];
      const pm = full.match(/^(.*?)\s*\(([^)]+)\)\s*$/);
      const main = pm ? pm[1] : full;
      const paren = pm ? pm[2] : null;
      for (const piece of main.split(/\s+\/\s+/)) aliases.push(piece.trim());
      if (paren && !/^(blameless|CAP|DDD|→)$/.test(paren)) aliases.push(paren.trim());
      // "Vertical / horizontal scaling" → keep the noun on each side
      if (full === 'Vertical / horizontal scaling') aliases = ['vertical scaling', 'horizontal scaling', 'scale up', 'scale out'];
      if (full === 'Hot key / hot shard') aliases = ['hot key', 'hot shard'];
    }
    glossary.push({ term: full, defMd: m[3], aliases });
  }
  glossary.forEach((g, i) => { g.id = i; });
}

// Build one big matcher over every alias.
const aliasList = [];
for (const g of glossary) for (const a of g.aliases) aliasList.push({ alias: a, id: g.id, cs: /[A-Z]/.test(a.slice(1)) || /^[A-Z]{2,}/.test(a) });
aliasList.sort((a, b) => b.alias.length - a.alias.length);
const aliasLookup = new Map(aliasList.map((a) => [a.alias.toLowerCase(), a]));
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
const GLOSS_RE = new RegExp(`(?<![\\w/-])(${aliasList.map((a) => escRe(a.alias)).join('|')})(?:es|s)?(?![\\w/-])`, 'gi');

// ---------------------------------------------------------------------------
// 4. Markdown renderer
// ---------------------------------------------------------------------------
const md = new MarkdownIt({ html: true, linkify: false, typographer: false });

const inlineText = (tok) => (tok && tok.children ? tok.children.filter((c) => c.type === 'text' || c.type === 'code_inline').map((c) => c.content).join('') : '');

md.renderer.rules.heading_open = (tokens, idx, opts, env) => {
  const t = tokens[idx];
  const text = inlineText(tokens[idx + 1]).trim();
  const id = env.slugger.slug(text);
  const level = +t.tag.slice(1);
  env.allHeadings.push({ l: level, id, text });
  if (level >= 2 && level <= 3) env.headings.push({ l: level, id, text: text.replace(/\s*🪜\s*/, '').trim() });
  env.lastHeading = text;
  let cls = '';
  if (level === 2) {
    env.h2count++;
    if (/scale ladder/i.test(text)) cls = ' class="sec-ladder"';
  }
  return `<${t.tag} id="${esc(id)}"${cls}><a class="h-anchor" href="#/read/${env.doc.slug}/${esc(id)}" aria-label="Link to this section" tabindex="-1">#</a>`;
};

md.renderer.rules.fence = (tokens, idx, opts, env) => {
  const t = tokens[idx];
  const info = (t.info || '').trim().split(/\s+/)[0].toLowerCase();
  let code = t.content.replace(/\n$/, '');
  if (info === 'mermaid') {
    // Mermaid 11 parses labels as Markdown: "1. Browser" or "- item" would become an
    // unsupported list. A non-breaking space after the marker keeps the text literal.
    code = code
      .replace(/(["[(|>{]|<br\s*\/?>)(\s*)(\d+)\.[ \t]/g, '$1$2$3. ')
      .replace(/(["[|]|<br\s*\/?>)(\s*)([-*+])[ \t]/g, '$1$2$3 ');
    env.mermaid++;
    const kind = (code.trim().split(/\s|\n/)[0] || 'diagram').toLowerCase();
    return `<figure class="diagram" data-kind="${esc(kind)}"><div class="diagram-out" aria-busy="true"><div class="diagram-skeleton"><span></span><span></span><span></span></div></div><pre class="mermaid-src" hidden>${esc(code)}</pre><figcaption><span class="dg-kind">${esc(kind)}</span><button type="button" class="dg-zoom" aria-label="Open diagram full screen">Expand</button></figcaption></figure>\n`;
  }
  if (info && hljs.getLanguage(info)) {
    const html = hljs.highlight(code, { language: info, ignoreIllegals: true }).value;
    return `<figure class="code" data-lang="${esc(info)}"><figcaption><span>${esc(info)}</span><button type="button" class="copy-btn">Copy</button></figcaption><pre><code class="hljs">${html}</code></pre></figure>\n`;
  }
  const isQuick = /quick card|cheat card/i.test(env.lastHeading || '');
  if (isQuick) {
    env.quick++;
    return `<figure class="quick-card"><figcaption><span class="qc-dot"></span><span class="qc-dot"></span><span class="qc-dot"></span><span class="qc-title">quick-card.txt</span><button type="button" class="copy-btn">Copy</button></figcaption><pre><code>${esc(code)}</code></pre></figure>\n`;
  }
  // Box-drawing → it's a diagram; otherwise pseudo-code / text
  const drawing = /[─│┌┐└┘├┤┬┴┼═║╔╗╚╝▶◀▲▼→←↑↓]|-->|\+--|\|  /.test(code);
  env.ascii++;
  return `<figure class="ascii${drawing ? ' is-drawing' : ''}"><figcaption><span>${drawing ? 'diagram' : 'text'}</span><button type="button" class="ascii-zoom" aria-label="Open full screen">Expand</button><button type="button" class="copy-btn">Copy</button></figcaption><div class="ascii-scroll"><pre><code>${esc(code)}</code></pre></div></figure>\n`;
};

md.renderer.rules.code_block = md.renderer.rules.fence;

md.renderer.rules.table_open = (tokens, idx, opts, env) => {
  const ladder = /scale ladder/i.test(env.lastHeading || '') && !env.ladderDone;
  if (ladder) env.ladderDone = true;
  return `<div class="table-wrap${ladder ? ' ladder-src' : ''}"><table>\n`;
};
md.renderer.rules.table_close = () => '</table></div>\n';

md.renderer.rules.blockquote_open = (tokens, idx) => {
  let first = '';
  for (let j = idx + 1; j < Math.min(tokens.length, idx + 4); j++) if (tokens[j].type === 'inline') { first = tokens[j].content; break; }
  let cls = 'callout';
  if (/^\*\*The one-line promise/i.test(first)) cls += ' promise';
  else if (/^⚠️/.test(first)) cls += ' warn';
  else if (/^\*\*Scale at a glance/i.test(first)) cls += ' glance';
  else if (/^✅/.test(first)) cls += ' good';
  else if (/^❌/.test(first)) cls += ' bad';
  else if (/^[“"]/.test(first)) cls += ' quote';
  else if (/^\*\*/.test(first)) cls += ' key';
  return `<blockquote class="${cls}">`;
};

md.renderer.rules.link_open = (tokens, idx, opts, env, self) => {
  const t = tokens[idx];
  const r = resolveHref(t.attrGet('href'), env.doc);
  t.attrSet('href', r.href);
  if (r.external) { t.attrSet('target', '_blank'); t.attrSet('rel', 'noopener'); t.attrJoin('class', 'ext'); }
  else if (r.slug) { t.attrJoin('class', 'xref'); t.attrSet('data-slug', r.slug); }
  return self.renderToken(tokens, idx, opts);
};

md.renderer.rules.hr = () => '<hr class="divider">\n';

// Task lists: "- [ ] objective" → interactive checkbox
md.core.ruler.after('inline', 'tasks', (state) => {
  const toks = state.tokens;
  let n = 0;
  for (let i = 2; i < toks.length; i++) {
    const tok = toks[i];
    if (tok.type !== 'inline' || toks[i - 1].type !== 'paragraph_open' || toks[i - 2].type !== 'list_item_open') continue;
    const m = tok.content.match(/^\[( |x|X)\]\s+/);
    if (!m) continue;
    const first = tok.children[0];
    if (!first || first.type !== 'text') continue;
    first.content = first.content.replace(/^\[( |x|X)\]\s+/, '');
    const box = new state.Token('html_inline', '', 0);
    box.content = `<label class="task-box"><input type="checkbox" class="task-cb" data-task="${n++}"${m[1] !== ' ' ? ' checked' : ''}><span class="task-tick" aria-hidden="true"><svg viewBox="0 0 16 16"><path d="M3.5 8.5l3 3 6-7"/></svg></span></label>`;
    tok.children.unshift(box);
    toks[i - 2].attrJoin('class', 'task-item');
    for (let j = i - 3; j >= 0; j--) {
      if (toks[j].type === 'bullet_list_open' && toks[j].level === toks[i - 2].level - 1) { toks[j].attrJoin('class', 'task-list'); break; }
    }
  }
});

// Glossary auto-linking: first occurrence of each term per document.
md.core.ruler.push('glossary', (state) => {
  const env = state.env;
  if (!env.glossaryOn) return;
  const toks = state.tokens;
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    if (tok.type !== 'inline' || !tok.children) continue;
    if (i > 0 && toks[i - 1].type === 'heading_open') continue;
    let depth = 0;
    const out = [];
    for (const ch of tok.children) {
      if (ch.type === 'link_open') depth++;
      if (ch.type === 'link_close') depth--;
      if (ch.type !== 'text' || depth > 0) { out.push(ch); continue; }
      const s = ch.content;
      let last = 0;
      let changed = false;
      GLOSS_RE.lastIndex = 0;
      let m;
      while ((m = GLOSS_RE.exec(s))) {
        const a = aliasLookup.get(m[1].toLowerCase());
        if (!a) continue;
        if (a.cs && m[1] !== a.alias) continue;
        if (env.glossUsed.has(a.id) || env.glossOwn.has(a.id)) continue;
        env.glossUsed.add(a.id);
        if (m.index > last) { const t = new state.Token('text', '', 0); t.content = s.slice(last, m.index); out.push(t); }
        const h = new state.Token('html_inline', '', 0);
        h.content = `<span class="gl" role="button" tabindex="0" data-g="${a.id}">${esc(m[0])}</span>`;
        out.push(h);
        last = m.index + m[0].length;
        changed = true;
      }
      if (!changed) { out.push(ch); continue; }
      if (last < s.length) { const t = new state.Token('text', '', 0); t.content = s.slice(last); out.push(t); }
    }
    tok.children = out;
  }
});

// ---------------------------------------------------------------------------
// 5. Render every document
// ---------------------------------------------------------------------------
function stripFooter(body) {
  return body.replace(/\n-{3,}\s*\n\s*[_*](?:Part:|\[).*?\s*$/s, '\n');
}
function stripH1(body) {
  const m = body.match(/^# (.+)$/m);
  return { h1: m ? m[1].trim() : '', body: m ? body.replace(m[0], '') : body };
}
function mdToPlain(s) {
  return s
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[*_`>#|]/g, ' ')
    .replace(/-{3,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// glossary terms whose home chapter is this doc → don't tooltip there
const glossHome = new Map();
for (const g of glossary) {
  const lm = g.defMd.match(/\]\(([^)]+\.md)[^)]*\)/);
  if (lm) {
    const abs = path.posix.normalize(path.posix.join('appendices', lm[1]));
    const target = byFile.get(abs);
    if (target) { g.home = target.slug; if (!glossHome.has(target.slug)) glossHome.set(target.slug, new Set()); glossHome.get(target.slug).add(g.id); }
  }
}

const searchIndex = [];
let totalWords = 0, totalMermaid = 0, totalAscii = 0;

for (const doc of docs) {
  let { h1, body } = stripH1(doc.body);
  body = stripFooter(body);
  doc.h1 = h1;
  // Title: drop "Chapter N - " / "Appendix X - " prefixes; split case-study kicker
  let title = h1.replace(/^(Chapter \d+|Appendix [A-Z])\s*[-—:]\s*/, '');
  if (doc.type === 'case-study') { const [a, b] = title.split(/\s+-\s+/); title = a; doc.kicker = b || 'Architecture Deep Dive'; }
  doc.title = title || doc.fm.title || doc.slug;
  if (doc.type === 'index') doc.short = doc.title;

  // One-line promise / summary text for cards
  const pm = body.match(/^> \*\*The one-line promise:\*\*\s*([\s\S]*?)(?:\n\n|\n(?!>))/m);
  if (pm) doc.promise = mdToPlain(pm[1].replace(/^>\s?/gm, ''));
  else {
    const gm = body.match(/^> ((?:.*\n?)(?:>.*\n?)*)/m);
    if (gm) doc.promise = mdToPlain(gm[1].replace(/^>\s?/gm, '')).replace(/^Scale at a glance:\s*/i, '');
  }

  const env = {
    doc, slugger: new GithubSlugger(), headings: [], allHeadings: [], lastHeading: '', h2count: 0,
    mermaid: 0, ascii: 0, quick: 0, ladderDone: false,
    glossaryOn: doc.slug !== 'd-glossary' && doc.type !== 'index',
    glossUsed: new Set(), glossOwn: glossHome.get(doc.slug) || new Set(),
  };
  const html = md.render(body, env);
  doc.html = html;
  doc.headings = env.headings;
  doc.mermaid = env.mermaid;
  doc.asciiCount = env.ascii;
  doc.quick = env.quick;
  doc.hasLadder = env.ladderDone;
  totalMermaid += env.mermaid; totalAscii += env.ascii;

  const plain = mdToPlain(body);
  doc.words = plain.split(/\s+/).filter(Boolean).length;
  totalWords += doc.type === 'index' ? 0 : doc.words;
  doc.minutes = Math.max(1, Math.round(doc.words / 220));

  // Search sections — split source on headings, ids aligned with rendered order
  const lines = body.split('\n');
  let inFence = false, hi = -1, buf = [];
  const flush = () => {
    const text = mdToPlain(buf.join('\n'));
    if (text.length > 20 || hi >= 0) {
      const h = hi >= 0 ? env.allHeadings[hi] : null;
      searchIndex.push({ d: doc.slug, h: h ? h.text.replace(/\s*🪜\s*/, '') : doc.title, a: h ? h.id : '', t: text });
    }
    buf = [];
  };
  for (const line of lines) {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; buf.push(line); continue; }
    if (!inFence && /^#{1,6}\s/.test(line)) { flush(); hi++; continue; }
    buf.push(inFence && /^\s*(flowchart|graph|sequenceDiagram|stateDiagram|classDiagram|erDiagram|gantt|pie)/.test(line) ? '' : line);
  }
  flush();

  // Prerequisites → doc slugs
  const pre = Array.isArray(doc.fm.prerequisites) ? doc.fm.prerequisites : [];
  doc.prereq = pre.map((p) => (byFmSlug.get(p) || bySlug.get(p) || {}).slug).filter(Boolean);
  if (pre.length !== doc.prereq.length) warnings.push(`unresolved prerequisite in ${doc.file}: ${pre.join(', ')}`);
}

// Fix mermaid source inside fences that were blanked for search only (no effect on html)

// ---------------------------------------------------------------------------
// 6. Write dist
// ---------------------------------------------------------------------------
// Empty dist/ in place (the folder itself may be in use by the server or a shell on Windows)
fs.mkdirSync(DIST, { recursive: true });
for (const e of fs.readdirSync(DIST)) {
  try { fs.rmSync(path.join(DIST, e), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); }
  catch (err) { warnings.push(`could not remove dist/${e} (${err.code}); overwriting in place`); }
}
fs.mkdirSync(path.join(DIST, 'content'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'data'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'vendor'), { recursive: true });
fs.mkdirSync(path.join(DIST, 'fonts'), { recursive: true });

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const e of fs.readdirSync(from, { withFileTypes: true })) {
    const a = path.join(from, e.name), b = path.join(to, e.name);
    if (e.isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b);
  }
}
copyDir(SRC, DIST);

// index.html: stamp build id for cache-busting
{
  const p = path.join(DIST, 'index.html');
  fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/__BUILD__/g, BUILD_ID));
}

// vendor + fonts
fs.copyFileSync(path.join(NM, 'mermaid/dist/mermaid.min.js'), path.join(DIST, 'vendor/mermaid.min.js'));
for (const [pkg, files] of [
  ['inter', ['inter-latin-wght-normal.woff2', 'inter-latin-ext-wght-normal.woff2', 'inter-latin-wght-italic.woff2']],
  ['space-grotesk', ['space-grotesk-latin-wght-normal.woff2', 'space-grotesk-latin-ext-wght-normal.woff2']],
  ['jetbrains-mono', ['jetbrains-mono-latin-wght-normal.woff2', 'jetbrains-mono-latin-ext-wght-normal.woff2']],
]) {
  for (const f of files) fs.copyFileSync(path.join(NM, '@fontsource-variable', pkg, 'files', f), path.join(DIST, 'fonts', f));
}

for (const doc of docs) fs.writeFileSync(path.join(DIST, 'content', `${doc.slug}.html`), doc.html);

// App icons (PNG, rasterised here so there's no image-tool dependency)
for (const size of [180, 192, 512]) fs.writeFileSync(path.join(DIST, 'assets', `icon-${size}.png`), renderIcon(size));

const order = docs.filter((d) => d.type !== 'index').map((d) => d.slug);
const manifest = {
  build: BUILD_ID,
  book: {
    title: 'Fifty Shades of System Design',
    subtitle: "A practitioner's field guide to modern backend system design, from low traffic to hyperscale",
    words: totalWords,
    chapters: docs.filter((d) => d.type === 'chapter').length,
    cases: docs.filter((d) => d.type === 'case-study').length,
    appendices: docs.filter((d) => d.type === 'appendix').length,
    diagrams: totalMermaid + totalAscii,
    mermaid: totalMermaid,
  },
  parts: parts.map(({ id, roman, name, tagline, color, icon, docs: ds }) => ({ id, roman, name, tagline, color, icon, docs: ds })),
  order,
  docs: docs.map((d) => ({
    slug: d.slug, type: d.type, num: d.num ?? null, part: d.part, label: d.label, title: d.title, short: d.short,
    kicker: d.kicker || '', emoji: d.emoji || '', blurb: d.blurb, promise: d.promise || '', difficulty: d.difficulty,
    minutes: d.minutes, words: d.words, mermaid: d.mermaid, ascii: d.asciiCount, ladder: d.hasLadder, color: d.color,
    prereq: d.prereq, headings: d.headings, updated: d.fm.last_updated ? String(d.fm.last_updated instanceof Date ? d.fm.last_updated.toISOString().slice(0, 10) : d.fm.last_updated) : '',
  })),
};
fs.writeFileSync(path.join(DIST, 'data', 'manifest.json'), JSON.stringify(manifest));

const glossOut = glossary.map((g) => {
  const genv = { doc: bySlug.get('d-glossary'), slugger: new GithubSlugger() };
  const def = md.renderInline(g.defMd, genv);
  const home = g.home ? bySlug.get(g.home) : null;
  return { id: g.id, term: g.term, def, home: g.home || null, homeLabel: home ? (home.type === 'chapter' ? `Ch ${home.num}` : home.label) : null, homeTitle: home ? home.short : null };
});
fs.writeFileSync(path.join(DIST, 'data', 'glossary.json'), JSON.stringify(glossOut));
fs.writeFileSync(path.join(DIST, 'data', 'search.json'), JSON.stringify(searchIndex));

// ---------------------------------------------------------------------------
// Icon rasteriser: signed-distance shapes, 3×3 supersampling, minimal PNG writer
// ---------------------------------------------------------------------------
function renderIcon(N) {
  const px = new Uint8Array(N * N * 4);
  const stops = [[0, [167, 139, 250]], [0.5, [34, 211, 238]], [1, [52, 211, 153]]];
  const grad = (t) => {
    t = Math.max(0, Math.min(1, t));
    const i = t < 0.5 ? 0 : 1, a = stops[i], b = stops[i + 1], k = (t - a[0]) / (b[0] - a[0]);
    return a[1].map((v, j) => v + (b[1][j] - v) * k);
  };
  const rrect = (x, y, cx, cy, hw, hh, r) => {
    const qx = Math.abs(x - cx) - hw + r, qy = Math.abs(y - cy) - hh + r;
    return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
  };
  const seg = (x, y, ax, ay, bx, by) => {
    const pax = x - ax, pay = y - ay, bax = bx - ax, bay = by - ay;
    const h = Math.max(0, Math.min(1, (pax * bax + pay * bay) / (bax * bax + bay * bay)));
    return Math.hypot(pax - bax * h, pay - bay * h);
  };
  const bg = [11, 11, 20];
  const dots = [[22, 24, [167, 139, 250]], [42, 24, [34, 211, 238]], [32, 42, [52, 211, 153]]];
  const SS = 3;
  for (let py = 0; py < N; py++) {
    for (let qx = 0; qx < N; qx++) {
      let acc = [0, 0, 0];
      for (let sy = 0; sy < SS; sy++) for (let sx = 0; sx < SS; sx++) {
        const x = ((qx + (sx + 0.5) / SS) / N) * 64, y = ((py + (sy + 0.5) / SS) / N) * 64;
        let col = bg;
        const g = grad((x + y) / 128);
        if (Math.abs(rrect(x, y, 32, 32, 24, 24, 13)) < 1.7) col = g;
        if (Math.min(seg(x, y, 22, 24, 42, 24), seg(x, y, 42, 24, 32, 42), seg(x, y, 32, 42, 22, 24)) < 1.1) col = g;
        for (const [cx, cy, c] of dots) if (Math.hypot(x - cx, y - cy) < 4.3) col = c;
        acc = acc.map((v, j) => v + col[j]);
      }
      const o = (py * N + qx) * 4;
      px[o] = acc[0] / (SS * SS); px[o + 1] = acc[1] / (SS * SS); px[o + 2] = acc[2] / (SS * SS); px[o + 3] = 255;
    }
  }
  const raw = Buffer.alloc((N * 4 + 1) * N);
  for (let y = 0; y < N; y++) { raw[y * (N * 4 + 1)] = 0; Buffer.from(px.buffer, y * N * 4, N * 4).copy(raw, y * (N * 4 + 1) + 1); }
  const table = new Int32Array(256).map((_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c; });
  const crc32 = (buf) => { let crc = -1; for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8); return (crc ^ -1) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(N, 0); ihdr.writeUInt32BE(N, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------------------------------------------------------------------
// 7. Report
// ---------------------------------------------------------------------------
const kb = (p) => (fs.statSync(path.join(DIST, p)).size / 1024).toFixed(0) + ' KiB';
console.log(`\n  ✔ Built ${docs.length} pages  ·  ${totalWords.toLocaleString()} words  ·  ${totalMermaid} mermaid + ${totalAscii} ascii diagrams  ·  ${glossary.length} glossary terms`);
console.log(`    manifest ${kb('data/manifest.json')} · search ${kb('data/search.json')} · glossary ${kb('data/glossary.json')}  ·  ${Date.now() - t0} ms`);
if (warnings.length) {
  console.log(`\n  ⚠ ${warnings.length} warning(s):`);
  for (const w of warnings.slice(0, 40)) console.log('    - ' + w);
}
console.log('');
