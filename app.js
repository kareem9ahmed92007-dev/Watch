const $ = s => document.querySelector(s);
const socket = io();
let adapter = null, curUrl = '', code = '', maxUsers = 0;
let playing = false, seeking = false, chatOpen = false, loadId = 0, volume = 1;

const err = t => { $('#err').textContent = t || ''; };
const myName = () => ($('#name').value.trim() || 'ضيف').slice(0, 20);
const fmt = s => { s = Math.floor(s || 0); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const loadScript = src => new Promise((ok, no) => {
  const s = document.createElement('script');
  s.src = src; s.onload = ok; s.onerror = no; document.head.appendChild(s);
});

const pre = new URLSearchParams(location.search).get('room');
if (pre) $('#code').value = pre.toUpperCase();

/* ---------- الدخول ---------- */
$('#create').onclick = () =>
  socket.emit('create', { name: myName(), max: +$('#max').value }, enter);
$('#join').onclick = () => {
  const c = $('#code').value.trim().toUpperCase();
  if (!c) return err('اكتب كود الغرفة');
  socket.emit('join', { code: c, name: myName() }, enter);
};
function enter(r) {
  if (r.error) return err(r.error);
  code = r.code; maxUsers = r.max;
  $('#home').classList.add('hidden');
  $('#room').classList.remove('hidden');
  $('#rcode').textContent = code;
  setUsers(r.users);
  if (r.state.url) applyState(r.state);
}
$('#leave').onclick = () => { location.href = location.pathname; };
$('#invite').onclick = async () => {
  const link = location.origin + location.pathname + '?room=' + code;
  try { await navigator.clipboard.writeText(link); $('#invite').textContent = 'اتنسخ ✓'; }
  catch { prompt('انسخ الرابط:', link); }
  setTimeout(() => { $('#invite').textContent = 'نسخ الدعوة'; }, 1800);
};
function setUsers(list) {
  $('#ucount').textContent = '👥 ' + list.length + '/' + maxUsers;
  const ul = $('#ulist'); ul.innerHTML = '';
  list.forEach(u => { const li = document.createElement('li'); li.textContent = u.name; ul.append(li); });
}
$('#ucount').onclick = () => $('#ulist').classList.toggle('hidden');

/* ---------- تحديد نوع الفيديو ---------- */
function parse(u) {
  u = u.trim();
  let m = u.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  if (m) return { type: 'yt', id: m[1] };
  m = u.match(/vimeo\.com\/(?:video\/)?(\d+)/);
  if (m) return { type: 'vimeo', id: m[1] };
  if (/\.m3u8(\?|#|$)/i.test(u)) return { type: 'hls', url: u };
  if (/\.(mp4|webm|ogv|ogg|mov|m4v|mp3)(\?|#|$)/i.test(u)) return { type: 'file', url: u };
  m = u.match(/drive\.google\.com\/file\/d\/([\w-]+)/);
  if (m) return { type: 'iframe', url: 'https://drive.google.com/file/d/' + m[1] + '/preview' };
  m = u.match(/dailymotion\.com\/video\/(\w+)/);
  if (m) return { type: 'iframe', url: 'https://www.dailymotion.com/embed/video/' + m[1] };
  if (/^https?:\/\//i.test(u)) return { type: 'iframe', url: u };
  return null;
}

/* ---------- المشغلات (كلهم بنفس الواجهة) ---------- */
const YTQ = { highres: '4K+', hd2160: '2160p', hd1440: '1440p', hd1080: '1080p', hd720: '720p', large: '480p', medium: '360p', small: '240p', tiny: '144p' };

async function buildYT(p, mount) {
  if (!(window.YT && YT.Player)) {
    await new Promise((ok, no) => {
      window.onYouTubeIframeAPIReady = ok;
      loadScript('https://www.youtube.com/iframe_api').catch(no);
    });
  }
  const d = document.createElement('div'); mount.appendChild(d);
  return new Promise(ok => {
    const yt = new YT.Player(d, {
      videoId: p.id,
      playerVars: { controls: 0, rel: 0, playsinline: 1, modestbranding: 1, disablekb: 1, iv_load_policy: 3 },
      events: { onReady: () => ok({
        play: () => yt.playVideo(), pause: () => yt.pauseVideo(),
        seek: t => yt.seekTo(t, true), time: () => yt.getCurrentTime() || 0, dur: () => yt.getDuration() || 0,
        vol: v => yt.setVolume(v * 100),
        quals: () => (yt.getAvailableQualityLevels() || []).filter(q => YTQ[q]).map(q => [q, YTQ[q]]),
        setQ: q => yt.setPlaybackQuality(q),
        destroy: () => yt.destroy()
      }) }
    });
  });
}

async function buildVimeo(p, mount) {
  if (!window.Vimeo) await loadScript('https://player.vimeo.com/api/player.js');
  const d = document.createElement('div'); mount.appendChild(d);
  const pl = new Vimeo.Player(d, { id: +p.id, controls: false });
  let t = 0, du = 0;
  pl.on('timeupdate', e => { t = e.seconds; du = e.duration; });
  await pl.ready(); du = await pl.getDuration();
  return {
    play: () => pl.play().catch(() => {}), pause: () => pl.pause(),
    seek: s => pl.setCurrentTime(s), time: () => t, dur: () => du,
    vol: v => pl.setVolume(v), quals: () => [], setQ() {}, destroy: () => pl.destroy()
  };
}

async function buildVideo(p, mount) {
  const v = document.createElement('video'); v.playsInline = true; mount.appendChild(v);
  let hls = null;
  if (p.type === 'hls') {
    if (!window.Hls) await loadScript('https://cdn.jsdelivr.net/npm/hls.js@1.5.17');
    if (Hls.isSupported()) { hls = new Hls(); hls.loadSource(p.url); hls.attachMedia(v); }
    else v.src = p.url;
  } else v.src = p.url;
  await new Promise(r => { v.onloadedmetadata = r; v.onerror = r; setTimeout(r, 8000); });
  return {
    play: () => v.play().catch(() => {}), pause: () => v.pause(),
    seek: t => { v.currentTime = t; }, time: () => v.currentTime, dur: () => v.duration || 0,
    vol: x => { v.volume = x; },
    quals: () => hls ? [['-1', 'تلقائي'], ...hls.levels.map((l, i) => [String(i), l.height + 'p'])] : [],
    setQ: i => { if (hls) hls.currentLevel = +i; },
    destroy: () => { if (hls) hls.destroy(); v.remove(); }
  };
}

function buildIframe(p, mount) {
  const f = document.createElement('iframe');
  f.src = p.url; f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture'; f.allowFullscreen = true;
  mount.appendChild(f);
  return { play() {}, pause() {}, seek() {}, time: () => 0, dur: () => 0, vol() {}, quals: () => [], setQ() {}, destroy: () => f.remove() };
}

async function load(url) {
  const my = ++loadId; curUrl = url;
  if (adapter) { try { adapter.destroy(); } catch {} adapter = null; }
  const mount = $('#mount'); mount.innerHTML = '';
  const p = parse(url);
  if (!p) { addMsg('', 'الرابط مش مفهوم', true); return false; }
  $('#shield').classList.toggle('hidden', p.type === 'iframe');
  let a;
  try {
    a = p.type === 'yt' ? await buildYT(p, mount)
      : p.type === 'vimeo' ? await buildVimeo(p, mount)
      : p.type === 'iframe' ? buildIframe(p, mount)
      : await buildVideo(p, mount);
  } catch { addMsg('', 'مقدرتش أحمّل الفيديو ده', true); return false; }
  if (my !== loadId) { try { a.destroy(); } catch {} return false; }
  adapter = a; a.vol(volume); playing = false; $('#pp').textContent = '▶';
  fillQuality();
  if (p.type === 'iframe') addMsg('', 'المنصة دي بتتشغل بس بدون تزامن تلقائي، شغّلوا مع بعض يدويًا', true);
  return true;
}

function fillQuality() {
  const sel = $('#quality'), q = adapter ? adapter.quals() : [];
  sel.innerHTML = '';
  q.forEach(([v, l]) => { const o = document.createElement('option'); o.value = v; o.textContent = l; sel.append(o); });
  sel.classList.toggle('hidden', !q.length);
}
$('#quality').onchange = e => adapter && adapter.setQ(e.target.value);

/* ---------- التزامن ---------- */
function setPlaying(p) {
  if (!adapter) return;
  playing = p; p ? adapter.play() : adapter.pause();
  $('#pp').textContent = p ? '⏸' : '▶';
  if (p) setTimeout(fillQuality, 1500);
}
async function applyState(s) {
  if (s.url && s.url !== curUrl) { $('#url').value = s.url; if (!(await load(s.url))) return; }
  if (!adapter) return;
  adapter.seek(s.time); setPlaying(s.playing);
}
function toggle() {
  if (!adapter) return;
  const t = adapter.time();
  setPlaying(!playing);
  socket.emit('ctrl', { action: playing ? 'play' : 'pause', time: t });
}
$('#pp').onclick = toggle;
$('#shield').onclick = toggle;
$('#seek').oninput = () => { seeking = true; };
$('#seek').onchange = () => {
  if (adapter) {
    const t = $('#seek').value / 1000 * adapter.dur();
    adapter.seek(t); socket.emit('ctrl', { action: 'seek', time: t });
  }
  seeking = false;
};
$('#vol').oninput = e => { volume = e.target.value / 100; if (adapter) adapter.vol(volume); };
$('#sync').onclick = () => socket.emit('getState', null, applyState);
$('#load').onclick = () => { const u = $('#url').value.trim(); if (u) socket.emit('setUrl', u); };
$('#url').onkeydown = e => { if (e.key === 'Enter') $('#load').click(); };

socket.on('ctrl', ({ action, time }) => {
  if (!adapter) return;
  if (Math.abs(adapter.time() - time) > 0.7) adapter.seek(time);
  if (action === 'play') setPlaying(true);
  if (action === 'pause') setPlaying(false);
});
socket.on('url', ({ url }) => { $('#url').value = url; load(url); });
socket.on('users', setUsers);

setInterval(() => {
  if (!adapter || seeking) return;
  const d = adapter.dur(), t = adapter.time();
  if (d > 0) $('#seek').value = t / d * 1000;
  $('#tm').textContent = fmt(t) + (d ? ' / ' + fmt(d) : '');
}, 500);

/* ---------- الشاشة ---------- */
$('#zoom').onclick = () => $('#stage').classList.toggle('zoom');
$('#fs').onclick = () => {
  const st = $('#stage');
  if (st.requestFullscreen) { document.fullscreenElement ? document.exitFullscreen() : st.requestFullscreen(); }
  else st.classList.toggle('pfs');
};

/* ---------- الشات فوق الفيديو ---------- */
function addMsg(name, text, sys) {
  const d = document.createElement('div');
  d.className = 'msg' + (sys ? ' sys' : '');
  if (name) { const b = document.createElement('b'); b.textContent = name + ': '; d.append(b); }
  d.append(text);
  const box = $('#msgs'); box.append(d);
  while (box.children.length > 40) box.firstChild.remove();
  setTimeout(() => d.classList.add('fade'), 9000);
}
socket.on('chat', m => addMsg(m.name, m.text, false));
socket.on('system', t => addMsg('', t, true));
$('#chatBtn').onclick = () => {
  chatOpen = !chatOpen;
  $('#stage').classList.toggle('chat-open', chatOpen);
  if (chatOpen) $('#chatText').focus();
};
$('#chatForm').onsubmit = e => {
  e.preventDefault();
  const t = $('#chatText').value.trim();
  if (t) socket.emit('chat', t);
  $('#chatText').value = '';
};

/* ---------- تصحيح تلقائي كل 3 ثواني (بس لو الفرق أكتر من نص ثانية) ---------- */
setInterval(() => {
  if (!adapter || !playing || seeking || !code) return;
  const t0 = Date.now();
  socket.emit('getState', null, s => {
    if (!adapter || !playing || !s || !s.playing || s.url !== curUrl) return;
    const target = s.time + (Date.now() - t0) / 2000;
    if (Math.abs(adapter.time() - target) > 0.5) adapter.seek(target);
  });
}, 3000);
