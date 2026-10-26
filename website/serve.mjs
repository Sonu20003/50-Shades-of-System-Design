#!/usr/bin/env node
// ---------------------------------------------------------------------------
//  LAN server for the 50 Shades of System Design website.
//
//    node serve.mjs                 → serve ./dist on http://<your-ip>:8050
//    node serve.mjs --port 9000     → choose a port
//    node serve.mjs --watch         → rebuild + live-reload when the book changes
//    node serve.mjs --open          → also open your browser
//
//  Binds to 0.0.0.0 so any phone/laptop on the same Wi-Fi can read the book.
// ---------------------------------------------------------------------------
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import zlib from 'node:zlib';
import { spawn, exec } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DIST = path.join(__dirname, 'dist');
const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const argVal = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const WATCH = args.includes('--watch');
const OPEN = args.includes('--open');
let PORT = +(argVal('--port') || process.env.PORT || 8050);
const HOST = argVal('--host') || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.woff': 'font/woff',
  '.webmanifest': 'application/manifest+json', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json',
};
const COMPRESSIBLE = /\.(html|js|mjs|css|json|svg|webmanifest|txt|map)$/;

if (!fs.existsSync(path.join(DIST, 'index.html'))) {
  console.error('\n  dist/ is missing — run "node build.mjs" first (or "npm start").\n');
  process.exit(1);
}

// ---------------------------------------------------------------------------
const cache = new Map();
function load(file) {
  const st = fs.statSync(file);
  const key = file;
  const hit = cache.get(key);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  let buf = fs.readFileSync(file);
  if (WATCH && file.endsWith('index.html')) {
    buf = Buffer.from(buf.toString('utf8').replace('</body>', `<script>(function(){var es=new EventSource('/__live');es.onmessage=function(){location.reload()};})();</script></body>`));
  }
  const ext = path.extname(file).toLowerCase();
  const entry = { buf, mtime: st.mtimeMs, size: st.size, type: MIME[ext] || 'application/octet-stream', etag: `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`, gz: null, br: null, ext };
  if (COMPRESSIBLE.test(ext) && buf.length > 1024) {
    entry.br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9 } });
    entry.gz = zlib.gzipSync(buf, { level: 9 });
  }
  cache.set(key, entry);
  return entry;
}

const liveClients = new Set();

const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url, 'http://x');
    let p = decodeURIComponent(url.pathname);
    if (p === '/__live' && WATCH) {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write(': hi\n\n');
      liveClients.add(res);
      req.on('close', () => liveClients.delete(res));
      return;
    }
    if (p.endsWith('/')) p += 'index.html';
    let file = path.normalize(path.join(DIST, p));
    if (!file.startsWith(DIST)) { res.writeHead(403); res.end('Forbidden'); return; }
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (!path.extname(p)) file = path.join(DIST, 'index.html'); // SPA fallback
      else { res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('Not found'); log(req, 404); return; }
    }
    const e = load(file);
    const headers = {
      'Content-Type': e.type,
      ETag: e.etag,
      'Cache-Control': /[\\/](fonts|vendor)[\\/]/.test(file) ? 'public, max-age=604800, immutable' : 'no-cache',
      'X-Content-Type-Options': 'nosniff',
      Vary: 'Accept-Encoding',
    };
    if (req.headers['if-none-match'] === e.etag) { res.writeHead(304, headers); res.end(); log(req, 304); return; }
    const ae = String(req.headers['accept-encoding'] || '');
    let body = e.buf;
    if (e.br && /\bbr\b/.test(ae)) { body = e.br; headers['Content-Encoding'] = 'br'; }
    else if (e.gz && /\bgzip\b/.test(ae)) { body = e.gz; headers['Content-Encoding'] = 'gzip'; }
    headers['Content-Length'] = body.length;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') res.end(); else res.end(body);
    log(req, 200, body.length);
  } catch (err) {
    res.writeHead(500, { 'Content-Type': 'text/plain' });
    res.end('Server error');
    console.error(err);
  }
});

const seen = new Set();
function log(req, code) {
  // Log each device once so you can see your phone connect.
  const ip = (req.socket.remoteAddress || '').replace('::ffff:', '');
  if (!seen.has(ip)) {
    seen.add(ip);
    const ua = String(req.headers['user-agent'] || '');
    const dev = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : 'device';
    console.log(`  ${c.dim(new Date().toLocaleTimeString())}  ${c.green('●')} ${dev} connected from ${ip}`);
  }
  if (code >= 400) console.log(`  ${c.dim(new Date().toLocaleTimeString())}  ${c.yellow(code)} ${req.url}`);
}

// ---------------------------------------------------------------------------
const c = {
  b: (s) => `\x1b[1m${s}\x1b[0m`, dim: (s) => `\x1b[2m${s}\x1b[0m`, cyan: (s) => `\x1b[36m${s}\x1b[0m`,
  green: (s) => `\x1b[32m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, magenta: (s) => `\x1b[35m${s}\x1b[0m`,
};
function lanAddresses() {
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list || []) {
      if (a.family !== 'IPv4' && a.family !== 4) continue;
      if (a.internal) continue;
      if (/^169\.254\./.test(a.address)) continue;
      const virtual = /vEthernet|VirtualBox|VMware|WSL|Hyper-V|docker|vbox|Loopback|Bluetooth|Tailscale|ZeroTier/i.test(name);
      const score = (/^192\.168\./.test(a.address) ? 3 : /^10\./.test(a.address) ? 2 : /^172\.(1[6-9]|2\d|3[01])\./.test(a.address) ? 1 : 0) - (virtual ? 5 : 0) + (/wi-?fi|wlan|wireless/i.test(name) ? 2 : 0);
      out.push({ name, address: a.address, score });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

async function banner() {
  const addrs = lanAddresses();
  const main = addrs[0] ? `http://${addrs[0].address}:${PORT}` : null;
  console.log('');
  console.log(`  ${c.magenta('◆')} ${c.b('Fifty Shades of System Design')} ${c.dim('— reader is live')}`);
  console.log('');
  console.log(`    ${c.dim('This computer')}   ${c.cyan(`http://localhost:${PORT}`)}`);
  for (const a of addrs) console.log(`    ${c.dim('On your Wi-Fi ')}   ${c.cyan(`http://${a.address}:${PORT}`)}  ${c.dim(a.name)}`);
  if (main) {
    try {
      const qr = await QRCode.toString(main, { type: 'terminal', small: true, errorCorrectionLevel: 'L' });
      console.log('');
      console.log(`    ${c.b('Scan with your phone')} ${c.dim('(same Wi-Fi network)')}`);
      console.log(qr.split('\n').map((l) => '    ' + l).join('\n'));
    } catch (e) { /* no qr */ }
  } else {
    console.log(`\n    ${c.yellow('No network address found')} — connect to Wi-Fi to read on your phone.`);
  }
  console.log(`    ${c.dim('Phone can\'t connect? Allow Node.js through Windows Firewall (Private networks).')}`);
  console.log(`    ${c.dim('Press Ctrl+C to stop.')}${WATCH ? c.dim('  Watching the book for changes…') : ''}\n`);
  if (OPEN) {
    const url = `http://localhost:${PORT}`;
    const cmd = process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
    exec(cmd);
  }
}

function listen(attempt = 0) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attempt < 10) { PORT++; listen(attempt + 1); }
    else { console.error(err); process.exit(1); }
  });
  server.listen(PORT, HOST, banner);
}
listen();

// ---------------------------------------------------------------------------
// --watch: rebuild on change, then live-reload every connected browser
// ---------------------------------------------------------------------------
if (WATCH) {
  let timer = null, building = false, again = false;
  const rebuild = () => {
    if (building) { again = true; return; }
    building = true;
    const t0 = Date.now();
    const p = spawn(process.execPath, [path.join(__dirname, 'build.mjs')], { stdio: ['ignore', 'ignore', 'inherit'] });
    p.on('exit', (code) => {
      building = false;
      if (code === 0) {
        cache.clear();
        console.log(`  ${c.dim(new Date().toLocaleTimeString())}  ${c.green('↻')} rebuilt in ${Date.now() - t0} ms — reloading ${liveClients.size} browser(s)`);
        for (const r of liveClients) r.write('data: reload\n\n');
      } else console.log(`  ${c.yellow('build failed')} (exit ${code})`);
      if (again) { again = false; rebuild(); }
    });
  };
  const trigger = (_, f) => { if (f && /node_modules|[\\/]dist[\\/]|\.git/.test(f)) return; clearTimeout(timer); timer = setTimeout(rebuild, 250); };
  for (const dir of ['parts', 'case-studies', 'appendices']) fs.watch(path.join(ROOT, dir), { recursive: true }, trigger);
  fs.watch(path.join(__dirname, 'src'), { recursive: true }, trigger);
  fs.watch(path.join(ROOT, 'README.md'), trigger);
  fs.watch(path.join(__dirname, 'build.mjs'), trigger);
  // keep SSE connections alive through proxies / phone sleep
  setInterval(() => { for (const r of liveClients) r.write(': ping\n\n'); }, 25000);
}
