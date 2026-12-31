// 새해 카운트다운 광장 서버: 페이지를 보내고, 접속자끼리 위치·눈싸움·풍등·폭죽을 전달한다.
const http = require('http'), fs = require('fs'), path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const TARGET = Date.parse(process.env.TARGET || '2027-01-01T00:00:00+09:00'); // TARGET은 시험할 때만 넣는다
const ADMIN_KEY = process.env.ADMIN_KEY || ''; // 관리자 암호. 코드에 적지 말고 Render의 환경 변수에만 넣는다
const SHOW = 60000, MAX = 100, SOCKETS = 300;
const page = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8').replace('<html lang="ko">', '<html lang="ko" data-net>');

const server = http.createServer((q, r) => {
  const p = q.url.split('?')[0];
  if (p === '/health') { r.writeHead(200); return r.end('ok'); }
  if (p !== '/' && p !== '/index.html') { r.writeHead(404); return r.end(); }
  r.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  r.end(page);
});
const wss = new WebSocketServer({ server, maxPayload: 1024, perMessageDeflate: false });

// ---------- 검사 ----------
const BAD = ['씨발', '시발', '씨빨', '씹', 'ㅅㅂ', 'ㅆㅂ', '병신', 'ㅂㅅ', 'ㅄ', '새끼', 'ㅅㄲ', '좆', '지랄', 'ㅈㄹ', '느금', '니애미', '엠창', '창녀', '꺼져', 'fuck', 'shit', 'bitch', 'nigg'];
const BADRE = new RegExp(BAD.map(w => [...w].join('[.,~!@_*^1-]*')).join('|'), 'gi');
const clean = (s, n) => typeof s === 'string' ? [...s.replace(/[\p{C}\s]+/gu, ' ').trim()].slice(0, n).join('') : '';
const mask = s => s.replace(BADRE, m => '♥'.repeat([...m].length));
const num = (v, a, b) => Number.isFinite(v) ? Math.max(a, Math.min(b, v)) : null;
const round = v => Math.round(v * 100) / 100;

// ---------- 광장 ----------
const people = new Map(), lamps = [];
let nextId = 1;
const sha = v => crypto.createHash('sha256').update(v).digest();
const send = (ws, m) => { if (ws.readyState === 1 && ws.bufferedAmount < 262144) ws.send(typeof m === 'string' ? m : JSON.stringify(m)); };
const all = (m, except) => { const s = JSON.stringify(m); for (const c of wss.clients) if (c !== except && c.ready) send(c, s); };
// 글자 폭죽: 관리자가 통과시킨 것을 5초에 하나씩 모두에게 터뜨린다
const pend = [], line = []; let nextK = 1, nextAt = 0;
const tellPend = () => { for (const c of wss.clients) if (c.admin) send(c, { t: 'pend', list: pend }); };
setInterval(() => {
  const now = Date.now(); if (!line.length || now < nextAt) return;
  const e = line.shift(); nextAt = now + 5000;
  all({ t: 'text', id: e.id, n: e.n, s: e.s, x: 0, z: -26, i: 0, hue: Math.random(), at: now + 200 });
}, 200);
const count = () => all({ t: 'count', n: people.size });
const pass = (ws, k, gap) => { const n = Date.now(); if (n - (ws.last[k] || 0) < gap) return false; ws.last[k] = n; return true; };

const on = {
  time(ws, m) { send(ws, { t: 'time', a: num(m.a, 0, 1e15), s: Date.now() }); },
  join(ws, m) {
    if (ws.ready) return;
    ws.ready = true;
    const spec = people.size >= MAX;
    if (!spec) ws.p = { id: nextId++, name: mask(clean(m.name, 10)) || '손님', c: num(m.c, 0, 5) | 0, x: num(m.x, -55, 55) ?? 0, y: 0, z: num(m.z, -55, 55) ?? 18, d: 3.14 };
    send(ws, { t: 'welcome', id: ws.p?.id, spec, target: TARGET, lamps: lamps.filter(l => Date.now() - l.at < 165000), people: [...people.values()] });
    if (ws.p) { people.set(ws.p.id, ws.p); all({ t: 'in', p: ws.p }, ws); }
    count();
  },
  move(ws, m) {
    const x = num(m.x, -55, 55), y = num(m.y, 0, 3), z = num(m.z, -55, 55), d = num(m.d, -7, 7);
    if (!ws.p || x === null || y === null || z === null || d === null) return;
    Object.assign(ws.p, { x: round(x), y: round(y), z: round(z), d: round(d) }); ws.p.moved = true;
  },
  // 눈싸움: 던진 눈과 맞은 사람을 그대로 알린다
  snow(ws, m) {
    const g = { t: 'snow', id: ws.p?.id, x: num(m.x, -60, 60), y: num(m.y, 0, 6), z: num(m.z, -60, 60), tx: num(m.tx, -90, 90), ty: num(m.ty, 0, 6), tz: num(m.tz, -90, 90) };
    if (!ws.p || Object.values(g).includes(null) || !pass(ws, 'snow', 450)) return;
    all(g, ws);
  },
  hit(ws, m) { if (ws.p && Number.isInteger(m.by) && pass(ws, 'hit', 150)) all({ t: 'hit', id: ws.p.id, by: m.by }, ws); },
  // 소원 풍등: 최근 40개를 170초 동안 기억해서 늦게 온 사람에게도 보여준다
  wish(ws, m) {
    const s = mask(clean(m.s, 20)), x = num(m.x, -60, 60), z = num(m.z, -60, 60);
    if (!ws.p || !s || x === null || z === null || !pass(ws, 'wish', 11000)) return;
    const e = { t: 'wish', id: ws.p.id, n: ws.p.name, s, x: round(x), z: round(z), at: Date.now() };
    lamps.push(e); if (lamps.length > 40) lamps.shift();
    all(e);
  },
  emote(ws, m) { if (ws.p && Number.isInteger(m.i) && m.i >= 0 && m.i < 8 && pass(ws, 'emote', 450)) all({ t: 'emote', id: ws.p.id, i: m.i }, ws); },
  fire(ws, m) {
    const l = TARGET - Date.now(), f = m.f || {};
    if (!ws.p || (l > 0 && !ws.admin) || (l <= 60000 && l > -SHOW) || !pass(ws, 'fire', 900)) return;
    const g = { x: num(f.x, -110, 110), z: num(f.z, -110, 110), h: num(f.h, 12, 36), kind: num(f.kind, 0, 3) | 0, hue: num(f.hue, 0, 1), size: l > 0 ? .5 : .95, seed: num(f.seed, 0, 1e9) | 0 };
    if (g.x === null || g.z === null || g.h === null || g.hue === null) return;
    all({ t: 'fire', id: ws.p.id, f: g }, ws);
  },
  admin(ws, m) {
    if (!pass(ws, 'admin', 1000)) return send(ws, { t: 'admin', ok: false, why: '잠시 뒤에 다시 해주세요.' });
    if (ADMIN_KEY.length < 6) return send(ws, { t: 'admin', ok: false, why: '서버에 관리자 암호(ADMIN_KEY, 6자 이상)가 아직 없어요.' });
    if (typeof m.k === 'string' && crypto.timingSafeEqual(sha(m.k), sha(ADMIN_KEY))) { ws.admin = true; send(ws, { t: 'admin', ok: true }); return tellPend(); }
    ws.bad = (ws.bad || 0) + 1; send(ws, { t: 'admin', ok: false, why: '암호가 맞지 않아요.' });
    if (ws.bad >= 5) ws.close(1008);
  },
  cmd(ws, m) {
    if (!ws.admin) return;
    const l = TARGET - Date.now();
    if (m.c === 'preview' && (l > 180000 || l < -SHOW)) all({ t: 'preview', at: Date.now() + 13000 });
    if (m.c === 'ok' || m.c === 'del') { const i = pend.findIndex(p => p.k === m.k); if (i >= 0) { const [e] = pend.splice(i, 1); if (m.c === 'ok') line.push(e); tellPend(); } }
    if (m.c === 'okAll') { line.push(...pend.splice(0)); tellPend(); }
    if (m.c === 'previewEnd') all({ t: 'preview' });
    if (m.c === 'notice') { const s = clean(m.s, 60); if (s) all({ t: 'notice', s }); }
    if (m.c === 'clear') { lamps.length = 0; all({ t: 'clearLamps' }); }
    if (m.c === 'kick') for (const c of wss.clients) if (c.p && c.p.id === m.id && c !== ws) { send(c, { t: 'kicked' }); c.close(1000); }
  },
  text(ws, m) {
    const now = Date.now(), s = clean(m.s, 8), x = num(m.x, -110, 110), z = num(m.z, -110, 110);
    if (!ws.p || !s || x === null || z === null || now < TARGET + SHOW) return;
    if (mask(s) !== s) return send(ws, { t: 'no', why: '그 글은 쏠 수 없어요. 다르게 적어 주세요.' });
    if (pend.length >= 80 || pend.filter(p => p.id === ws.p.id).length >= 3) return send(ws, { t: 'no', why: '앞에 보낸 글이 터진 뒤에 다시 보내 주세요.' });
    if (!pass(ws, 'text', 4800)) return;
    const e = { k: nextK++, id: ws.p.id, n: ws.p.name, s };
    if (ADMIN_KEY.length < 6) return void line.push(e); // 관리자 암호가 없으면 확인 없이 차례대로 터진다
    pend.push(e); send(ws, { t: 'queued' }); tellPend();
  },
};

wss.on('connection', ws => {
  if (wss.clients.size > SOCKETS) return ws.close(1013);
  ws.alive = true; ws.last = {}; ws.n = 0;
  ws.on('pong', () => ws.alive = true);
  ws.on('error', () => {});
  ws.on('message', b => {
    if (++ws.n > 60) return ws.terminate(); // 1초에 60개를 넘으면 끊는다
    let m; try { m = JSON.parse(b); } catch { return; }
    if (m && Object.hasOwn(on, m.t)) on[m.t](ws, m);
  });
  ws.on('close', () => { if (ws.p) { people.delete(ws.p.id); all({ t: 'out', id: ws.p.id }); count(); } });
});
setInterval(() => {
  const a = [];
  for (const p of people.values()) if (p.moved) { p.moved = undefined; a.push([p.id, p.x, p.y, p.z, p.d]); }
  if (a.length) all({ t: 'state', a });
}, 100);
setInterval(() => { for (const c of wss.clients) c.n = 0; }, 1000);
setInterval(() => { for (const c of wss.clients) { if (!c.alive) { c.terminate(); continue; } c.alive = false; c.ping(); } }, 15000);

server.listen(process.env.PORT || 3000, () => console.log('광장이 열렸습니다. 포트 ' + server.address().port));
