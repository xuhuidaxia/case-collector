'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const CASE_FILE = path.join(ROOT, 'data', 'cases.json');
const LOG_FILE = path.join(ROOT, 'data', 'collect.log');
const PORT = Number(process.env.PORT || 7799);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

function json(res, obj, code) {
  const body = JSON.stringify(obj);
  res.writeHead(code || 200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store'
  });
  res.end(body);
}

function readCases() {
  try { return JSON.parse(fs.readFileSync(CASE_FILE, 'utf8')); } catch (e) { return []; }
}

function queryCases(params) {
  let cases = readCases();
  const q = (params.get('q') || '').trim().toLowerCase();
  const district = params.get('district') || '';
  const cause = params.get('cause') || '';
  const onlyChild = params.get('onlyChild');
  const yearFrom = Number(params.get('yearFrom') || 0);
  const yearTo = Number(params.get('yearTo') || 0);

  if (district) cases = cases.filter((c) => c.district === district);
  if (cause) cases = cases.filter((c) => c.cause === cause);
  if (onlyChild === '1') cases = cases.filter((c) => c.onlyChild);
  if (yearFrom) cases = cases.filter((c) => c.year >= yearFrom);
  if (yearTo) cases = cases.filter((c) => c.year <= yearTo);
  if (q) {
    cases = cases.filter((c) =>
      [c.caseNo, c.title, c.court, c.district, c.cause, c.summary]
        .join(' ').toLowerCase().includes(q)
    );
  }

  const sort = params.get('sort') || 'year';
  cases.sort((a, b) => {
    if (sort === 'court') return a.court.localeCompare(b.court, 'zh');
    if (sort === 'district') return a.district.localeCompare(b.district, 'zh');
    return b.year - a.year || a.caseNo.localeCompare(b.caseNo, 'zh');
  });

  const all = readCases();
  const stats = buildStats(all);
  return { cases, stats, filtered: cases.length };
}

function buildStats(all) {
  const stats = {
    total: all.length,
    districts: {},
    causes: {},
    years: {},
    onlyChild: all.filter((c) => c.onlyChild).length
  };
  for (const c of all) {
    stats.districts[c.district] = (stats.districts[c.district] || 0) + 1;
    stats.causes[c.cause] = (stats.causes[c.cause] || 0) + 1;
    stats.years[c.year] = (stats.years[c.year] || 0) + 1;
  }
  return stats;
}

// ---------- SSE 实时推送 ----------
const sseClients = new Set();
let knownNos = new Set(readCases().map((c) => c.caseNo));

function sseSend(res, type, data) {
  try { res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) { /* ignore */ }
}

function broadcast(type, data) {
  for (const res of sseClients) sseSend(res, type, data);
}

// 监听案件库变化，把新增案件实时推送给所有客户端
function watchCases() {
  fs.watch(CASE_FILE, () => {
    setTimeout(() => {
      const all = readCases();
      const current = new Set(all.map((c) => c.caseNo));
      const fresh = all.filter((c) => !knownNos.has(c.caseNo));
      const removed = [...knownNos].filter((n) => !current.has(n));
      knownNos = current;

      if (fresh.length) {
        broadcast('new-cases', {
          cases: fresh,
          stats: buildStats(all),
          at: Date.now()
        });
        console.log(`[实时推送] 新增 ${fresh.length} 件：${fresh.map((c) => c.caseNo).join(', ')}`);
      }
      if (removed.length) broadcast('changed', { stats: buildStats(all) });
    }, 120);
  });
}

function lanIPs() {
  const out = [];
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const ni of nets[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out.length ? out : ['127.0.0.1'];
}

let collecting = false;
let lastRun = null;

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); }
  catch (e) { res.writeHead(400); res.end('bad request'); return; }
  const p = url.pathname;

  if (p === '/api/cases') {
    json(res, queryCases(url.searchParams));
    return;
  }

  if (p === '/api/status') {
    json(res, { collecting, lastRun, lanIPs: lanIPs(), cases: readCases().length });
    return;
  }

  // 实时事件流
  if (p === '/api/stream') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no'
    });
    res.write(': connected\n\n');
    sseSend(res, 'hello', { cases: readCases().length, at: Date.now() });
    sseClients.add(res);
    const hb = setInterval(() => {
      try { res.write(': ping\n\n'); } catch (e) { /* ignore */ }
    }, 15000);
    req.on('close', () => { clearInterval(hb); sseClients.delete(res); });
    return;
  }

  if (p === '/api/collect' && req.method === 'POST') {
    if (collecting) { json(res, { ok: false, error: '采集正在进行中' }, 409); return; }
    collecting = true;
    broadcast('collect-status', { collecting: true });
    const extra = url.searchParams.get('query') || '';
    const args = [path.join(ROOT, 'collector.js')];
    if (extra) args.push('--query', extra);
    const child = spawn(process.execPath, args, { cwd: ROOT, stdio: 'ignore' });
    child.on('exit', () => {
      collecting = false;
      lastRun = Date.now();
      broadcast('collect-status', { collecting: false, at: lastRun });
    });
    json(res, { ok: true, message: '采集已启动，新案件会实时推送' });
    return;
  }

  if (p === '/api/log') {
    let text = '';
    try { text = fs.readFileSync(LOG_FILE, 'utf8').split('\n').slice(-80).join('\n'); } catch (e) { /* ignore */ }
    res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(text || '暂无采集日志');
    return;
  }

  let rel = p === '/' ? 'index.html' : p.replace(/^\/+/, '');
  const fp = path.join(PUBLIC, rel);
  if (!fp.startsWith(PUBLIC + path.sep)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(fp, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(fp);
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': rel === 'sw.js' ? 'no-cache' : 'no-store',
      ...(ext === '.js' || ext === '.html' ? { 'Service-Worker-Allowed': '/' } : {})
    });
    res.end(data);
  });
});

watchCases();

server.listen(PORT, '0.0.0.0', () => {
  console.log('==============================================');
  console.log('  温州案件检索系统已启动（含实时推送）');
  console.log('  本机: http://localhost:' + PORT);
  for (const ip of lanIPs()) console.log('  局域网: http://' + ip + ':' + PORT);
  console.log('  初始案件: ' + readCases().length + ' 件');
  console.log('==============================================');
});
