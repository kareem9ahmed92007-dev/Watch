const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const file = n => (req, res) => res.sendFile(path.join(__dirname, n));
app.get('/', file('index.html'));
app.get('/style.css', file('style.css'));
app.get('/app.js', file('app.js'));

const rooms = new Map();
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const clean = (s, n) => String(s || '').trim().slice(0, n);

function genCode() {
  let s;
  do {
    s = '';
    for (let i = 0; i < 6; i++) s += ALPHA[Math.floor(Math.random() * ALPHA.length)];
  } while (rooms.has(s));
  return s;
}
const userList = r => [...r.users.values()];
function current(r) {
  let t = r.time;
  if (r.playing) t += (Date.now() - r.at) / 1000;
  return { url: r.url, playing: r.playing, time: t };
}

io.on('connection', socket => {
  let code = null;
  const room = () => rooms.get(code);

  function enter(r, c, name) {
    code = c;
    socket.join(c);
    r.users.set(socket.id, { id: socket.id, name });
    io.to(c).emit('users', userList(r));
    io.to(c).emit('system', name + ' دخل الغرفة');
    return { code: c, max: r.max, state: current(r), users: userList(r) };
  }

  socket.on('create', (d, cb) => {
    d = d || {};
    const max = Math.min(50, Math.max(2, parseInt(d.max) || 5));
    const c = genCode();
    const r = { max, url: '', playing: false, time: 0, at: Date.now(), users: new Map() };
    rooms.set(c, r);
    cb(enter(r, c, clean(d.name, 20) || 'ضيف'));
  });

  socket.on('join', (d, cb) => {
    d = d || {};
    const c = clean(d.code, 10).toUpperCase();
    const r = rooms.get(c);
    if (!r) return cb({ error: 'الغرفة مش موجودة، اتأكد من الكود' });
    if (r.users.size >= r.max) return cb({ error: 'الغرفة اكتملت (' + r.max + ' أشخاص)' });
    cb(enter(r, c, clean(d.name, 20) || 'ضيف'));
  });

  socket.on('setUrl', url => {
    const r = room(); if (!r) return;
    r.url = clean(url, 1000); r.time = 0; r.playing = false; r.at = Date.now();
    io.to(code).emit('url', { url: r.url });
  });

  socket.on('ctrl', d => {
    const r = room(); if (!r || !d) return;
    const t = Number(d.time) || 0;
    r.time = t; r.at = Date.now();
    if (d.action === 'play') r.playing = true;
    if (d.action === 'pause') r.playing = false;
    socket.to(code).emit('ctrl', { action: d.action, time: t });
  });

  socket.on('getState', (_, cb) => {
    const r = room();
    if (r && typeof cb === 'function') cb(current(r));
  });

  socket.on('chat', text => {
    const r = room(); if (!r) return;
    const u = r.users.get(socket.id);
    text = clean(text, 300);
    if (u && text) io.to(code).emit('chat', { name: u.name, text });
  });

  socket.on('disconnect', () => {
    const r = room(); if (!r) return;
    const u = r.users.get(socket.id);
    r.users.delete(socket.id);
    if (!r.users.size) return rooms.delete(code);
    io.to(code).emit('users', userList(r));
    if (u) io.to(code).emit('system', u.name + ' خرج من الغرفة');
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log('Watch party running on port ' + PORT));
