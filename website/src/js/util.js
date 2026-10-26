// Small shared helpers
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const prefersReduced = () => document.documentElement.dataset.motion === 'reduced' || (document.documentElement.dataset.motion !== 'full' && matchMedia('(prefers-reduced-motion: reduce)').matches);
export const haptic = (ms = 10) => { try { if (navigator.vibrate && !prefersReduced() && navigator.userActivation?.hasBeenActive) navigator.vibrate(ms); } catch (e) { /* unsupported */ } };
export function rafThrottle(fn) {
  let queued = false;
  return (...args) => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fn(...args); });
  };
}
const themeSubs = new Set();
export const onTheme = (fn) => { themeSubs.add(fn); return () => themeSubs.delete(fn); };
export const emitTheme = (t) => themeSubs.forEach((fn) => { try { fn(t); } catch (e) { console.warn(e); } });
export const isDark = () => document.documentElement.dataset.theme !== 'light';
export const cssVar = (name, el = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim();

// Copy text that works on plain-http LAN (navigator.clipboard needs https)
export async function copyText(text) {
  try {
    if (navigator.clipboard && window.isSecureContext) { await navigator.clipboard.writeText(text); return true; }
  } catch (e) { /* fall through */ }
  const ta = document.createElement('textarea');
  ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
  document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false;
  try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
  ta.remove();
  return ok;
}

// IntersectionObserver-driven reveal; returns disconnect fn
// (IntersectionObserver first; a cheap scroll check backs it up so content can never stay hidden)
export function reveal(els, opts = {}) {
  if (prefersReduced() || !('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('in')); return () => {}; }
  const pending = new Set(els);
  const show = (el) => { if (!pending.has(el)) return; pending.delete(el); el.classList.add('in'); io.unobserve(el); opts.onIn?.(el); };
  const io = new IntersectionObserver((entries) => {
    for (const en of entries) if (en.isIntersecting) show(en.target);
  }, { rootMargin: opts.margin || '0px 0px -8% 0px', threshold: opts.threshold ?? 0.08 });
  els.forEach((e) => io.observe(e));
  let t = 0;
  const check = () => {
    t = 0;
    const vh = innerHeight;
    for (const el of pending) { const r = el.getBoundingClientRect(); if (r.top < vh * 0.94 && r.bottom > 0) show(el); }
    if (!pending.size) off();
  };
  const onScroll = () => { if (!t) t = setTimeout(check, 180); };
  addEventListener('scroll', onScroll, { passive: true });
  const off = () => { io.disconnect(); removeEventListener('scroll', onScroll); clearTimeout(t); };
  return off;
}

// Hex helpers for canvas work
export function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export const rgba = (hex, a) => { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; };
export function mix(h1, h2, t) {
  const a = hexToRgb(h1), b = hexToRgb(h2);
  const c = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}
