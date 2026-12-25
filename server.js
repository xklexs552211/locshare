'use strict';
/**
 * 实时位置共享 —— 零依赖 Node 服务端
 * 用法：node server.js  （默认端口 3000，可用环境变量 PORT 修改）
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const DATA_DIR = path.join(__dirname, 'data');
const STORE_FILE = path.join(DATA_DIR, 'rooms.json');

const MAX_POINTS = 3000;
const MAX_AGE_MS = 24 * 60 * 60 * 1000; // 只保留 24 小时内的点
const OFFLINE_MS = 30000;               // 超过 30 秒无上报视为离线
const MAX_ROOMS = 2000;

// ---------------------------------------------------------------- storage
let rooms = {};
try {
  const raw = JSON.parse(fs.readFileSync(STORE_FILE, 'utf8'));
  if (raw && typeof raw === 'object') rooms = raw;
} catch (_) { /* 首次运行没有数据文件 */ }

let saveTimer = null;
function saveSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(STORE_FILE, JSON.stringify(rooms));
    } catch (e) { console.error('[save]', e.message); }
  }, 600);
}

function pruneRoom(room) {
  const now = Date.now();
  room.points = (room.points || []).filter(p => p && now - p.ts <= MAX_AGE_MS);
  if (room.points.length > MAX_POINTS) room.points = room.points.slice(-MAX_POINTS);
}

function pruneAll() {
  const now = Date.now();
  for (const key of Object.keys(rooms)) {
    const r = rooms[key];
    pruneRoom(r);
    if (!r.points.length && now - (r.last || 0) > MAX_AGE_MS) delete rooms[key];
  }
  // 房间过多时淘汰最久未活动的
  const keys = Object.keys(rooms);
  if (keys.length > MAX_ROOMS) {
    keys.sort((a, b) => (rooms[a].last || 0) - (rooms[b].last || 0));
    keys.slice(0, keys.length - MAX_ROOMS).forEach(k => delete rooms[k]);
  }
}
setInterval(() => { pruneAll(); saveSoon(); }, 10 * 60 * 1000).unref();

// ---------------------------------------------------------------- helpers
const ROOM_RE = /^[A-Z0-9]{4,12}$/;

function json(res, code, body) {
  const text = JSON.stringify(body);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(text);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 64 * 1024) { reject(new Error('too_large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); }
      catch (e) { reject(new Error('bad_json')); }
    });
    req.on('error', reject);
  });
}

function haversine(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function cleanName(name) {
  return String(name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 16);
}

function safeNumber(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

// ---------------------------------------------------------------- api
async function handleShare(req, res) {
  let body;
  try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, error: e.message }); }

  const key = String(body.room || '').toUpperCase().trim();
  if (!ROOM_RE.test(key)) return json(res, 400, { ok: false, error: 'invalid_room' });

  const lat = safeNumber(body.lat, NaN);
  const lng = safeNumber(body.lng, NaN);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return json(res, 400, { ok: false, error: 'invalid_position' });
  }
  const acc = Math.min(10000, Math.max(0, safeNumber(body.acc, 0)));

  let room = rooms[key];
  if (!room) room = rooms[key] = { name: '', points: [], last: 0, active: true, createdAt: Date.now() };

  const now = Date.now();
  room.name = cleanName(body.name) || room.name || '共享者';
  const last = room.points[room.points.length - 1];
  if (!last || haversine(last.lat, last.lng, lat, lng) > 3) {
    room.points.push({ lat: round6(lat), lng: round6(lng), acc: Math.round(acc), ts: now });
  } else {
    last.lat = round6(lat); last.lng = round6(lng); last.acc = Math.round(acc); last.ts = now;
  }
  room.last = now;
  room.active = true;
  pruneRoom(room);
  saveSoon();
  json(res, 200, { ok: true, count: room.points.length, ts: now });
}

function round6(n) { return Math.round(n * 1e6) / 1e6; }

function handleTrack(req, res, url) {
  const key = String(url.searchParams.get('room') || '').toUpperCase().trim();
  if (!ROOM_RE.test(key)) return json(res, 400, { ok: false, error: 'invalid_room' });
  const room = rooms[key];
  if (!room) return json(res, 404, { ok: false, error: 'not_found' });
  pruneRoom(room);
  json(res, 200, {
    ok: true,
    room: key,
    name: room.name || '共享者',
    active: !!room.active,
    last: room.last || 0,
    offlineMs: OFFLINE_MS,
    points: room.points,
    serverTime: Date.now(),
  });
}

async function handleStop(req, res) {
  let body;
  try { body = await readJson(req); } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  const key = String(body.room || '').toUpperCase().trim();
  if (!ROOM_RE.test(key)) return json(res, 400, { ok: false, error: 'invalid_room' });
  delete rooms[key];
  saveSoon();
  json(res, 200, { ok: true });
}

// ---------------------------------------------------------------- static
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
};

function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return json(res, 403, { ok: false, error: 'forbidden' });
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) {
      // 单页应用：未知的非静态路径回退到首页
      if (!path.extname(rel)) return sendFile(res, path.join(PUBLIC_DIR, 'index.html'));
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('404 Not Found');
    }
    sendFile(res, file);
  });
}

function sendFile(res, file) {
  const ext = path.extname(file).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
}

// ---------------------------------------------------------------- server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    return res.end();
  }
  try {
    if (req.method === 'POST' && url.pathname === '/api/share') return await handleShare(req, res);
    if (req.method === 'POST' && url.pathname === '/api/stop') return await handleStop(req, res);
    if (req.method === 'GET' && url.pathname === '/api/track') return handleTrack(req, res, url);
    if (req.method === 'GET' && url.pathname === '/api/health') return json(res, 200, { ok: true, rooms: Object.keys(rooms).length, time: Date.now() });
    if (req.method === 'GET' || req.method === 'HEAD') return serveStatic(req, res, url);
    json(res, 405, { ok: false, error: 'method_not_allowed' });
  } catch (e) {
    console.error('[error]', e);
    json(res, 500, { ok: false, error: 'server_error' });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`实时位置共享服务已启动: http://localhost:${PORT}`);
  console.log(`局域网内手机访问: http://<电脑IP>:${PORT}`);
});
