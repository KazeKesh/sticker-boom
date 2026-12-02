import { FFmpeg } from './vendor/ffmpeg/index.js';

const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const OUT = 512;                 // WhatsApp: 512x512
const MAX_STICKER = 500 * 1024;  // WhatsApp: < 500 KB para animados
const MAX_OUT_SEC = 10;          // WhatsApp: hasta 10 s
const MAX_SOUND_SEC = 5;         // WhatsApp conserva hasta 5 s de audio en stickers de video

const state = {
  file: null, url: null, vw: 0, vh: 0, dur: 0,
  start: 0, len: 3, speed: 1,
  mode: 'crop', cx: 0, cy: 0, zoom: 0, shape: 'square',
  text: '', textPos: 'bottom', textColor: '#ffffff', textSize: 64,
  fps: 15, bg: '#ffffff', makeVideo: true, emoji: '😂', kind: 'sticker',
};

// Dentro de la app de Android existe window.StickerBoomApp
const APP = window.StickerBoomApp || null;
const IS_ANDROID = /Android/i.test(navigator.userAgent);
if (!APP && IS_ANDROID) document.querySelector('#homeApp').classList.remove('hidden');

const video = $('#video');
const stage = $('#stage');
const cropbox = $('#cropbox');
const previewCanvas = $('#preview');
const pctx = previewCanvas.getContext('2d');

/* ======================= utilidades ======================= */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const fmt = (t) => { const m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(1).padStart(4, '0')}`; };
const kb = (n) => n > 1024 * 1024 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.round(n / 1024)} KB`;
let toastTimer;
function toast(msg, ms = 2600) {
  const t = $('#toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

/* ======================= ffmpeg ======================= */
let ffmpeg = null;
let ffLoad = null;
let writtenFile = null;
let inName = 'input.mp4';
let hasAudio = false;
let logBuf = [];
let progressCb = null;

function initFFmpeg() {
  if (ffLoad) return ffLoad;
  ffmpeg = new FFmpeg();
  ffmpeg.on('log', ({ message }) => {
    logBuf.push(message); if (logBuf.length > 400) logBuf.shift();
    const m = /time=\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(message);
    if (m && progressCb) progressCb(+m[1] * 3600 + +m[2] * 60 + +m[3]);
  });
  const base = new URL('./vendor/core/', location.href).href;
  ffLoad = ffmpeg.load({
    coreURL: base + 'ffmpeg-core.js',
    wasmURL: base + 'ffmpeg-core.wasm',
  }).catch((e) => { ffLoad = null; throw e; });
  return ffLoad;
}

async function run(args) {
  logBuf = [];
  const code = await ffmpeg.exec(args);
  if (code !== 0) {
    console.error(logBuf.join('\n'));
    throw new Error('ffmpeg falló: ' + (logBuf.slice(-3).join(' ') || code));
  }
}

async function ensureInput() {
  if (writtenFile === state.file) return;
  const ext = (state.file.name.match(/\.[a-z0-9]{2,5}$/i) || ['.mp4'])[0].toLowerCase();
  inName = 'input' + ext;
  await ffmpeg.writeFile(inName, new Uint8Array(await state.file.arrayBuffer()));
  logBuf = [];
  await ffmpeg.exec(['-hide_banner', '-i', inName]); // solo para leer info (devuelve error, es normal)
  hasAudio = logBuf.some((l) => /Stream #.*Audio:/.test(l));
  writtenFile = state.file;
}

/* ======================= carga del video ======================= */
const fileInput = $('#fileInput');
fileInput.addEventListener('change', () => { if (fileInput.files[0]) openFile(fileInput.files[0]); fileInput.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach((e) => drop.addEventListener(e, (ev) => { ev.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((e) => drop.addEventListener(e, () => drop.classList.remove('over')));
drop.addEventListener('drop', (ev) => { ev.preventDefault(); const f = ev.dataTransfer.files[0]; if (f) openFile(f); });
$('#btnNew').addEventListener('click', () => fileInput.click());

function openFile(file) {
  if (!file.type.startsWith('video/') && !/\.(mp4|mov|webm|mkv|m4v|3gp|avi)$/i.test(file.name)) {
    toast('Eso no parece un video'); return;
  }
  if (file.size > 400 * 1024 * 1024) toast('Video muy pesado: puede fallar en el móvil. Mejor recórtalo antes.', 4000);
  if (state.url) URL.revokeObjectURL(state.url);
  state.file = file;
  state.url = URL.createObjectURL(file);
  video.src = state.url;
  video.load();
  initFFmpeg().catch(() => {}); // precarga el motor en segundo plano
}

video.addEventListener('loadedmetadata', () => {
  state.vw = video.videoWidth; state.vh = video.videoHeight; state.dur = video.duration || 0;
  if (!state.vw || !isFinite(state.dur)) { toast('Tu navegador no puede leer este formato de video'); return; }
  state.start = 0;
  state.len = Math.min(3, state.dur);
  state.cx = state.vw / 2; state.cy = state.vh / 2; state.zoom = 0;
  $('#zoom').value = 0;
  $('#home').classList.add('hidden');
  $('#editor').classList.remove('hidden');
  $('#btnNew').classList.remove('hidden');
  layoutStage();
  updateTimeline();
  buildThumbs();
  video.currentTime = 0;
  video.play().then(() => setPlaying(true)).catch(() => setPlaying(false));
});
video.addEventListener('error', () => toast('No se pudo abrir el video en este navegador'));

/* ======================= escenario y encuadre ======================= */
let k = 1; // px pantalla por px de video
function layoutStage() {
  if (!state.vw) return;
  const W = $('#stageWrap').clientWidth;
  const H = Math.max(220, window.innerHeight * (window.innerWidth > window.innerHeight ? 0.6 : 0.46));
  k = Math.min(W / state.vw, H / state.vh);
  stage.style.width = Math.round(state.vw * k) + 'px';
  stage.style.height = Math.round(state.vh * k) + 'px';
  updateCropBox();
}
window.addEventListener('resize', () => { layoutStage(); updateTimeline(); });

const side = () => { const max = Math.min(state.vw, state.vh); return max - state.zoom * (max - max * 0.2); };
function clampCenter() {
  const h = side() / 2;
  state.cx = clamp(state.cx, h, state.vw - h);
  state.cy = clamp(state.cy, h, state.vh - h);
}
function getCrop() {
  clampCenter();
  let s = Math.floor(side() / 2) * 2;
  let x = Math.round(state.cx - s / 2), y = Math.round(state.cy - s / 2);
  x = clamp(x, 0, state.vw - s); y = clamp(y, 0, state.vh - s);
  return { x, y, s };
}
function updateCropBox() {
  const fit = state.mode === 'fit';
  cropbox.classList.toggle('hidden', fit);
  if (fit) return;
  const { x, y, s } = getCrop();
  Object.assign(cropbox.style, { left: x * k + 'px', top: y * k + 'px', width: s * k + 'px', height: s * k + 'px' });
  cropbox.classList.toggle('rounded', state.shape === 'rounded');
  cropbox.classList.toggle('circle', state.shape === 'circle');
}

// arrastrar (1 dedo) y pellizcar (2 dedos) sobre el escenario
const ptrs = new Map();
let pinch0 = null;
stage.addEventListener('pointerdown', (e) => {
  if (state.mode === 'fit') return;
  stage.setPointerCapture(e.pointerId);
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  cropbox.classList.add('dragging');
  if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    pinch0 = { d: Math.hypot(a.x - b.x, a.y - b.y), side: side() };
  }
});
stage.addEventListener('pointermove', (e) => {
  if (!ptrs.has(e.pointerId)) return;
  const prev = ptrs.get(e.pointerId);
  const cur = { x: e.clientX, y: e.clientY };
  ptrs.set(e.pointerId, cur);
  if (ptrs.size === 1) {
    state.cx += (cur.x - prev.x) / k;
    state.cy += (cur.y - prev.y) / k;
  } else if (ptrs.size === 2 && pinch0) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    setSide(pinch0.side * pinch0.d / Math.max(d, 1));
    state.cx += (cur.x - prev.x) / k / 2;
    state.cy += (cur.y - prev.y) / k / 2;
  }
  updateCropBox();
});
const endPtr = (e) => {
  ptrs.delete(e.pointerId);
  if (ptrs.size < 2) pinch0 = null;
  if (!ptrs.size) cropbox.classList.remove('dragging');
};
stage.addEventListener('pointerup', endPtr);
stage.addEventListener('pointercancel', endPtr);
stage.addEventListener('wheel', (e) => {
  if (state.mode === 'fit') return;
  e.preventDefault();
  setSide(side() * (1 + Math.sign(e.deltaY) * 0.06));
  updateCropBox();
}, { passive: false });

function setSide(s) {
  const max = Math.min(state.vw, state.vh);
  s = clamp(s, max * 0.2, max);
  state.zoom = (max - s) / (max - max * 0.2);
  $('#zoom').value = state.zoom;
}
$('#zoom').addEventListener('input', (e) => { state.zoom = +e.target.value; updateCropBox(); });
$('#btnCenter').addEventListener('click', () => { state.cx = state.vw / 2; state.cy = state.vh / 2; updateCropBox(); });

/* ======================= controles genéricos ======================= */
$$('.seg, .swatches, .emojis, .kind').forEach((g) => {
  g.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b || b.disabled) return;
    g.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    const key = g.dataset.key; let v = b.dataset.v;
    if (key === 'speed' || key === 'fps') v = +v;
    state[key] = v;
    onSetting(key);
  });
});
function onSetting(key) {
  if (key === 'kind') {
    const snd = state.kind === 'sound';
    $('#btnMakeLabel').textContent = snd ? 'Crear video con sonido' : 'Crear sticker';
    $('#hintMax').innerHTML = snd
      ? 'Para stickers con sonido WhatsApp conserva hasta <b>5 s</b> de audio.'
      : 'WhatsApp acepta stickers animados de hasta <b>10 s</b>.';
    $('#rowMakeVideo').classList.toggle('hidden', snd);
    if (snd && video.muted) $('#btnMute').click();
    setLen(state.len);
    toast(snd ? 'Modo sonido: clip de hasta 5 s 🔊' : 'Modo sticker animado');
  }
  if (key === 'mode') {
    const fit = state.mode === 'fit';
    $('#rowZoom').classList.toggle('hidden', fit);
    $$('[data-key=shape] button').forEach((b) => (b.disabled = fit && b.dataset.v !== 'square'));
    if (fit) { state.shape = 'square'; $$('[data-key=shape] button').forEach((b) => b.classList.toggle('on', b.dataset.v === 'square')); }
    updateCropBox();
  }
  if (key === 'shape') updateCropBox();
  if (key === 'speed') { video.playbackRate = state.speed; setLen(state.len); }
}
$$('.tab').forEach((t) => t.addEventListener('click', () => {
  $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.dataset.panel === t.dataset.tab));
}));
$('#txt').addEventListener('input', (e) => (state.text = e.target.value));
$('#txtSize').addEventListener('input', (e) => (state.textSize = +e.target.value));
$('#makeVideo').addEventListener('change', (e) => (state.makeVideo = e.target.checked));

/* ======================= reproducción ======================= */
function setPlaying(p) { $('#btnPlay').classList.toggle('on', p); }
$('#btnPlay').addEventListener('click', () => {
  if (video.paused) {
    if (video.currentTime < state.start || video.currentTime >= state.start + state.len - 0.05) video.currentTime = state.start;
    video.play().then(() => setPlaying(true)).catch(() => {});
  } else { video.pause(); setPlaying(false); }
});
$('#btnMute').addEventListener('click', () => {
  video.muted = !video.muted;
  $('#btnMute').classList.toggle('on', !video.muted);
  if (!video.muted && video.paused) $('#btnPlay').click();
});
video.addEventListener('pause', () => setPlaying(false));
video.addEventListener('play', () => setPlaying(true));

/* ======================= línea de tiempo ======================= */
const tl = $('#timeline');
const maxLen = () => Math.min(state.dur, (state.kind === 'sound' ? MAX_SOUND_SEC : MAX_OUT_SEC) * state.speed);
function setLen(l) {
  state.len = clamp(l, Math.min(0.3, state.dur), maxLen());
  state.start = clamp(state.start, 0, Math.max(0, state.dur - state.len));
  updateTimeline();
}
function setStart(s) { state.start = clamp(s, 0, Math.max(0, state.dur - state.len)); updateTimeline(); }

function updateTimeline() {
  if (!state.dur) return;
  const W = tl.clientWidth, pad = 22, inner = W - pad * 2;
  const x0 = pad + (state.start / state.dur) * inner;
  const x1 = pad + ((state.start + state.len) / state.dur) * inner;
  const sel = $('#sel');
  sel.style.left = x0 + 'px'; sel.style.width = Math.max(2, x1 - x0) + 'px';
  $('#dimL').style.width = x0 + 'px';
  $('#dimR').style.width = (W - x1) + 'px';
  const fin = state.len / state.speed;
  $('#tLen').textContent = fin.toFixed(1) + ' s';
  $('#oStart').textContent = state.start.toFixed(1) + ' s';
  $('#oLen').textContent = state.len.toFixed(1) + ' s';
  $('#oFinal').textContent = fin.toFixed(1) + ' s';
}
const tToX = (t) => 22 + (t / state.dur) * (tl.clientWidth - 44);
const xToT = (x) => ((x - 22) / (tl.clientWidth - 44)) * state.dur;

let tlDrag = null;
tl.addEventListener('pointerdown', (e) => {
  if (!state.dur) return;
  tl.setPointerCapture(e.pointerId);
  const r = tl.getBoundingClientRect();
  const t = xToT(e.clientX - r.left);
  const target = e.target.closest('.handle, .sel');
  let kind = 'move';
  if (target?.id === 'hl') kind = 'l';
  else if (target?.id === 'hr') kind = 'r';
  else if (!target) { setStart(t - state.len / 2); }
  tlDrag = { kind, t0: t, start: state.start, len: state.len, wasPlaying: !video.paused };
  video.pause();
  seekPreview(kind);
});
tl.addEventListener('pointermove', (e) => {
  if (!tlDrag) return;
  const r = tl.getBoundingClientRect();
  const dt = xToT(e.clientX - r.left) - tlDrag.t0;
  const end = tlDrag.start + tlDrag.len;
  if (tlDrag.kind === 'move') setStart(tlDrag.start + dt);
  else if (tlDrag.kind === 'l') {
    const ns = clamp(tlDrag.start + dt, Math.max(0, end - maxLen()), end - 0.3);
    state.start = ns; state.len = end - ns; updateTimeline();
  } else {
    const ne = clamp(end + dt, tlDrag.start + 0.3, Math.min(state.dur, tlDrag.start + maxLen()));
    state.len = ne - tlDrag.start; updateTimeline();
  }
  seekPreview(tlDrag.kind);
});
const tlEnd = () => {
  if (!tlDrag) return;
  const play = tlDrag.wasPlaying; tlDrag = null;
  video.currentTime = state.start;
  if (play) video.play().catch(() => {});
};
tl.addEventListener('pointerup', tlEnd);
tl.addEventListener('pointercancel', tlEnd);
let seekRaf = 0;
function seekPreview(kind) {
  cancelAnimationFrame(seekRaf);
  seekRaf = requestAnimationFrame(() => {
    video.currentTime = kind === 'r' ? Math.max(state.start, state.start + state.len - 0.05) : state.start;
  });
}

$$('[data-step]').forEach((b) => b.addEventListener('click', () => {
  const d = +b.dataset.d;
  if (b.dataset.step === 'start') setStart(state.start + d); else setLen(state.len + d);
  video.currentTime = state.start;
}));
$('#btnSetStart').addEventListener('click', () => { setStart(video.currentTime); toast('Inicio marcado en ' + fmt(state.start)); });
$('#btnSetEnd').addEventListener('click', () => {
  const end = video.currentTime;
  if (end <= state.start + 0.3) { toast('El fin debe estar después del inicio'); return; }
  setLen(end - state.start); toast('Duración: ' + state.len.toFixed(1) + ' s');
});

async function buildThumbs() {
  const c = $('#thumbs');
  const W = tl.clientWidth, H = tl.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
  c.width = W * dpr; c.height = H * dpr;
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, c.width, c.height);
  const url = state.url;
  const v = document.createElement('video');
  v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
  try {
    await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = rej; setTimeout(rej, 8000); });
    const th = H * dpr, tw = th * (state.vw / state.vh);
    const n = Math.ceil(c.width / tw);
    for (let i = 0; i < n; i++) {
      if (state.url !== url) return;
      v.currentTime = Math.min(state.dur - 0.05, ((i + 0.5) / n) * state.dur);
      await new Promise((res) => { v.onseeked = res; setTimeout(res, 1500); });
      ctx.drawImage(v, i * tw, 0, tw, th);
    }
  } catch { /* miniaturas opcionales */ }
  v.removeAttribute('src'); v.load();
}

/* ======================= dibujo (preview + overlays) ======================= */
function shapePath(ctx, S, shape) {
  ctx.beginPath();
  if (shape === 'circle') ctx.arc(S / 2, S / 2, S / 2, 0, Math.PI * 2);
  else if (shape === 'rounded') roundRect(ctx, 0, 0, S, S, S * 0.18);
  else ctx.rect(0, 0, S, S);
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
function wrapLines(ctx, text, maxW) {
  const words = text.trim().split(/\s+/); const lines = []; let line = '';
  for (const w of words) {
    const test = line ? line + ' ' + w : w;
    if (ctx.measureText(test).width > maxW && line) { lines.push(line); line = w; } else line = test;
  }
  if (line) lines.push(line);
  return lines;
}
function drawText(ctx, S) {
  const text = state.text.trim(); if (!text) return;
  let fs = state.textSize * S / OUT;
  ctx.save();
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  let lines;
  for (;;) { // reduce si no entra
    ctx.font = `900 ${fs}px Impact, "Arial Black", "Helvetica Neue", system-ui, sans-serif`;
    lines = wrapLines(ctx, text, S * 0.9);
    const widest = Math.max(...lines.map((l) => ctx.measureText(l).width));
    if ((widest <= S * 0.92 && lines.length * fs * 1.1 <= S * 0.45) || fs < 14 * S / OUT) break;
    fs *= 0.92;
  }
  const lh = fs * 1.08, block = lh * lines.length, padY = S * 0.07;
  let y = state.textPos === 'top' ? padY + lh / 2 : S - padY - block + lh / 2;
  const dark = state.textColor === '#111111';
  ctx.lineWidth = Math.max(2, fs * 0.18);
  ctx.strokeStyle = dark ? '#ffffff' : '#000000';
  ctx.fillStyle = state.textColor;
  for (const l of lines) { ctx.strokeText(l, S / 2, y); ctx.fillText(l, S / 2, y); y += lh; }
  ctx.restore();
}
function drawFrame(ctx, S) {
  ctx.clearRect(0, 0, S, S);
  ctx.save();
  shapePath(ctx, S, state.shape); ctx.clip();
  if (state.mode === 'crop') {
    const { x, y, s } = getCrop();
    ctx.drawImage(video, x, y, s, s, 0, 0, S, S);
  } else {
    const sc = Math.min(S / state.vw, S / state.vh);
    const w = state.vw * sc, h = state.vh * sc;
    ctx.drawImage(video, (S - w) / 2, (S - h) / 2, w, h);
  }
  ctx.restore();
  drawText(ctx, S);
}

function tick() {
  if (state.vw && !$('#editor').classList.contains('hidden')) {
    // bucle dentro de la selección
    if (!video.paused && !tlDrag && (video.currentTime >= state.start + state.len || video.currentTime < state.start - 0.15)) {
      video.currentTime = state.start;
    }
    $('#playhead').style.left = tToX(video.currentTime) + 'px';
    $('#tCur').textContent = fmt(video.currentTime);
    if (video.readyState >= 2) drawFrame(pctx, previewCanvas.width);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

function canvasToBytes(c) {
  return new Promise((res) => c.toBlob(async (b) => res(new Uint8Array(await b.arrayBuffer())), 'image/png'));
}
async function makeOverlays() {
  const out = {};
  if (state.mode === 'crop' && state.shape !== 'square') {
    const c = document.createElement('canvas'); c.width = c.height = OUT;
    const x = c.getContext('2d');
    x.fillStyle = '#000'; x.fillRect(0, 0, OUT, OUT);
    shapePath(x, OUT, state.shape); x.fillStyle = '#fff'; x.fill();
    out.mask = await canvasToBytes(c);
  }
  if (state.text.trim()) {
    const c = document.createElement('canvas'); c.width = c.height = OUT;
    drawText(c.getContext('2d'), OUT);
    out.text = await canvasToBytes(c);
  }
  return out;
}

/* ======================= render ======================= */
let cancelled = false;
const busy = {
  show(t) { $('#busy').classList.remove('hidden'); this.set(t, 0, ''); },
  set(t, p, sub) {
    if (t != null) $('#busyTitle').textContent = t;
    if (p != null) $('#busyBar').style.width = Math.round(clamp(p, 0, 1) * 100) + '%';
    if (sub != null) $('#busySub').textContent = sub;
  },
  hide() { $('#busy').classList.add('hidden'); },
};
$('#btnCancel').addEventListener('click', () => {
  cancelled = true;
  try { ffmpeg?.terminate(); } catch {}
  ffmpeg = null; ffLoad = null; writtenFile = null;
  busy.hide(); toast('Cancelado');
});

function buildGraph({ fps, ov, forVideo }) {
  const sp = state.speed;
  const pts = sp === 1 ? 'setpts=PTS-STARTPTS' : `setpts=(PTS-STARTPTS)/${sp}`;
  let chain = `[0:v]${pts},fps=${fps},`;
  if (state.mode === 'crop') {
    const { x, y, s } = getCrop();
    chain += `crop=${s}:${s}:${x}:${y},scale=${OUT}:${OUT}:flags=lanczos,format=rgba`;
  } else {
    chain += `scale=${OUT}:${OUT}:force_original_aspect_ratio=decrease:flags=lanczos,format=rgba,pad=${OUT}:${OUT}:(ow-iw)/2:(oh-ih)/2:color=black@0`;
  }
  let g = chain + '[v0]', last = 'v0', idx = 1;
  if (ov.mask) { g += `;[${idx}:v]format=gray,scale=${OUT}:${OUT}[m];[${last}][m]alphamerge[v1]`; last = 'v1'; idx++; }
  if (ov.text) { g += `;[${last}][${idx}:v]overlay=0:0:format=auto:shortest=1[v2]`; last = 'v2'; idx++; }
  if (forVideo) {
    g += `;color=c=0x${state.bg.slice(1)}:s=${OUT}x${OUT}:r=${fps}[bg];[bg][${last}]overlay=0:0:shortest=1,format=yuv420p[vo]`;
    if (hasAudio) g += sp === 1 ? ';[0:a]asetpts=PTS-STARTPTS[ao]' : `;[0:a]atempo=${sp},asetpts=PTS-STARTPTS[ao]`;
  } else {
    g += `;[${last}]null[vo]`;
  }
  return g;
}
function inputArgs(ov) {
  const a = ['-hide_banner', '-ss', state.start.toFixed(3), '-t', state.len.toFixed(3), '-i', inName];
  if (ov.mask) a.push('-loop', '1', '-i', 'mask.png');
  if (ov.text) a.push('-loop', '1', '-i', 'text.png');
  return a;
}

async function encodeSticker(ov, q, fps, outDur) {
  const args = [...inputArgs(ov),
    '-filter_complex', buildGraph({ fps, ov }),
    '-map', '[vo]', '-an', '-t', outDur.toFixed(3),
    '-c:v', 'libwebp_anim', '-lossless', '0', '-q:v', String(q), '-compression_level', '4',
    '-loop', '0', '-y', 'out.webp'];
  await run(args);
  return await ffmpeg.readFile('out.webp');
}

// Añade el bloque EXIF que llevan los stickers de WhatsApp (datos del paquete),
// para que WhatsApp lo reconozca como sticker y no como foto.
function addStickerExif(webp) {
  const src = new Uint8Array(webp);
  const tag = (o) => String.fromCharCode(...src.slice(o, o + 4));
  if (tag(0) !== 'RIFF' || tag(8) !== 'WEBP' || tag(12) !== 'VP8X') return src;
  const id = crypto.randomUUID ? crypto.randomUUID() : String(Date.now());
  const json = new TextEncoder().encode(JSON.stringify({
    'sticker-pack-id': id,
    'sticker-pack-name': 'StickerBoom',
    'sticker-pack-publisher': 'StickerBoom',
    'emojis': ['😀'],
  }));
  // TIFF little-endian con 1 entrada: tag 0x5741, tipo UNDEFINED, datos JSON en offset 22
  const exif = new Uint8Array(22 + json.length);
  const dv = new DataView(exif.buffer);
  exif.set([0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57, 0x07, 0x00]);
  dv.setUint32(14, json.length, true);
  dv.setUint32(18, 22, true);
  exif.set(json, 22);
  const pad = exif.length & 1;
  const out = new Uint8Array(src.length + 8 + exif.length + pad);
  out.set(src);
  let o = src.length;
  out.set([0x45, 0x58, 0x49, 0x46], o); // 'EXIF'
  new DataView(out.buffer).setUint32(o + 4, exif.length, true);
  out.set(exif, o + 8);
  out[20] |= 0x08; // VP8X: bandera "tiene EXIF"
  new DataView(out.buffer).setUint32(4, out.length - 8, true); // tamaño RIFF
  return out;
}

async function encodeVideo(ov, outDur) {
  const args = [...inputArgs(ov),
    '-filter_complex', buildGraph({ fps: 30, ov, forVideo: true }),
    '-map', '[vo]'];
  if (hasAudio) args.push('-map', '[ao]', '-c:a', 'aac', '-b:a', '128k');
  args.push('-t', outDur.toFixed(3), '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-y', 'out.mp4');
  await run(args);
  return await ffmpeg.readFile('out.mp4');
}

let results = {};
$('#btnMake').addEventListener('click', makeSticker);
async function makeSticker() {
  if (!state.file) return;
  cancelled = false;
  video.pause();
  const outDur = state.len / state.speed;
  busy.show('Cargando motor de video…');
  busy.set(null, 0.02, 'Solo la primera vez (~30 MB)');
  try {
    await initFFmpeg();
    if (cancelled) return;
    busy.set('Leyendo tu video…', 0.05, kb(state.file.size));
    await ensureInput();
    const ov = await makeOverlays();
    if (ov.mask) await ffmpeg.writeFile('mask.png', ov.mask);
    if (ov.text) await ffmpeg.writeFile('text.png', ov.text);

    results.video?.url && URL.revokeObjectURL(results.video.url);
    results.video = null;
    if (state.kind === 'sound') {
      busy.set('Creando video con sonido…', 0.1, hasAudio ? 'Video 512×512 + audio' : '⚠️ Tu video no tiene audio');
      progressCb = (sec) => busy.set(null, 0.1 + 0.9 * clamp(sec / outDur, 0, 1), null);
      const mp4 = await encodeVideo(ov, outDur);
      if (cancelled) return;
      const vBlob = new Blob([mp4.buffer], { type: 'video/mp4' });
      results.video = { blob: vBlob, url: URL.createObjectURL(vBlob) };
      progressCb = null;
      busy.hide();
      showResult();
      if (!hasAudio) toast('Tu video original no tiene sonido', 4000);
      return;
    }

    // Sticker: baja calidad / fps hasta que pese < 500 KB
    const tries = [];
    for (const q of [80, 65, 50, 38, 28]) tries.push({ q, fps: state.fps });
    if (state.fps > 12) tries.push({ q: 30, fps: 12 }, { q: 22, fps: 10 });
    else tries.push({ q: 20, fps: 8 });
    const span = state.makeVideo ? 0.5 : 1;
    let webp = null, used = null;
    for (let i = 0; i < tries.length; i++) {
      const t = tries[i];
      busy.set(i === 0 ? 'Creando sticker…' : 'Optimizando peso del sticker…', null, `Calidad ${t.q} · ${t.fps} fps`);
      progressCb = (sec) => busy.set(null, span * clamp(sec / outDur, 0, 1), null);
      webp = await encodeSticker(ov, t.q, t.fps, outDur);
      used = t;
      if (cancelled) return;
      if (webp.byteLength + 512 <= MAX_STICKER) break; // +512: margen para el EXIF
    }
    results.sticker?.url && URL.revokeObjectURL(results.sticker.url);
    const sBlob = new Blob([addStickerExif(webp)], { type: 'image/webp' });
    results.sticker = { blob: sBlob, url: URL.createObjectURL(sBlob), q: used.q, fps: used.fps };

    results.tray = await makeTray();
    if (state.makeVideo) {
      busy.set('Creando clip con sonido…', null, hasAudio ? 'Video 512×512 + audio' : 'Tu video no tiene audio');
      progressCb = (sec) => busy.set(null, 0.5 + 0.5 * clamp(sec / outDur, 0, 1), null);
      const mp4 = await encodeVideo(ov, outDur);
      if (cancelled) return;
      const vBlob = new Blob([mp4.buffer], { type: 'video/mp4' });
      results.video = { blob: vBlob, url: URL.createObjectURL(vBlob) };
    }
    progressCb = null;
    busy.hide();
    showResult();
  } catch (err) {
    console.error(err);
    progressCb = null;
    busy.hide();
    if (!cancelled) toast('Algo salió mal: ' + (err?.message || err), 5000);
  }
}

/* ======================= resultado y compartir ======================= */
function makeTray() { // icono 96x96 del paquete (lo pide WhatsApp)
  const c = document.createElement('canvas'); c.width = c.height = 96;
  drawFrame(c.getContext('2d'), 96);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}
function blobToB64(blob) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result).split(',')[1]);
    r.onerror = rej;
    r.readAsDataURL(blob);
  });
}
function showResult() {
  const snd = state.kind === 'sound';
  $('#addWA').classList.toggle('hidden', !APP || snd);
  $('#addWA').disabled = false;
  $('#addWAHint').classList.toggle('hidden', !APP || snd);
  $('#getApp').classList.toggle('hidden', !!APP || !IS_ANDROID || snd);
  $('#soundSteps').classList.toggle('hidden', !snd);
  $('#stickerCard').classList.toggle('hidden', snd);
  $('#videoTitle').textContent = snd ? 'Video para tu sticker 🔊' : 'Clip con sonido 🔊';
  if (!snd) showStickerResult();
  showVideoResult();
  $('#result').classList.remove('hidden');
}
function showStickerResult() {
  const s = results.sticker;
  $('#outSticker').src = s.url;
  const ok = s.blob.size <= MAX_STICKER;
  $('#outStickerInfo').innerHTML = `512×512 · ${kb(s.blob.size)} · ${(state.len / state.speed).toFixed(1)} s` +
    (ok ? ' ✅' : '<br>⚠️ Pesa más de 500 KB: acorta el clip o baja los fps.');
  $('#dlSticker').href = s.url;
  $('#dlSticker').download = `sticker-${Date.now()}.webp`;
}
function showVideoResult() {
  $('#videoCard').classList.toggle('hidden', !results.video);
  if (results.video) {
    $('#outVideo').src = results.video.url;
    $('#outVideoInfo').textContent = `512×512 · ${kb(results.video.blob.size)}` + (hasAudio ? ' · con audio' : ' · sin audio (el original no tenía)');
    $('#dlVideo').href = results.video.url;
    $('#dlVideo').download = `sticker-sonido-${Date.now()}.mp4`;
  }
}
$('#saveSound').addEventListener('click', async () => {
  if (!results.video) return;
  const name = `sticker-sonido-${Date.now()}.mp4`;
  if (APP) { APP.save(await blobToB64(results.video.blob), 'video/mp4', name); return; }
  const a = $('#dlVideo'); a.download = name; a.click();
  toast('Video descargado. Ahora ábrelo desde WhatsApp → stickers → Crear', 4500);
});
$('#btnClose').addEventListener('click', () => { $('#outVideo').pause(); $('#result').classList.add('hidden'); });
$('#result').addEventListener('click', (e) => { if (e.target.id === 'result') $('#btnClose').click(); });

$('#addWA').addEventListener('click', async () => {
  if (!APP || !results.sticker) return;
  $('#addWA').disabled = true;
  toast('Abriendo WhatsApp…');
  try {
    const [w, t] = await Promise.all([blobToB64(results.sticker.blob), results.tray ? blobToB64(results.tray) : '']);
    APP.addToWhatsApp(w, t, state.emoji);
  } catch (e) { $('#addWA').disabled = false; toast('Error: ' + e.message); }
});
window.__sbAppResult = (r) => {
  $('#addWA').disabled = false;
  if (r.ok) toast('¡Listo! Ya está en tus stickers de WhatsApp ✅', 4000);
  else if (r.error === 'cancelled') toast('Guardado en tu paquete. Si WhatsApp no lo mostró, ábrelo y revisa el paquete “StickerBoom”.', 5000);
  else toast('WhatsApp respondió: ' + r.error, 6000);
};
async function shareFile(blob, name, fallbackLink) {
  if (APP) { APP.share(await blobToB64(blob), blob.type, name); return; }
  const file = new File([blob], name, { type: blob.type });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file] }); return; }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  toast('Tu navegador no permite compartir directo: se descargará el archivo');
  fallbackLink.click();
}
async function appSave(e, blob, name) {
  if (!APP) return; // en el navegador el enlace descarga normal
  e.preventDefault();
  APP.save(await blobToB64(blob), blob.type, name);
}
$('#dlSticker').addEventListener('click', (e) => appSave(e, results.sticker.blob, `sticker-${Date.now()}.webp`));
$('#dlVideo').addEventListener('click', (e) => appSave(e, results.video.blob, `sticker-sonido-${Date.now()}.mp4`));
$('#shareSticker').addEventListener('click', () => shareFile(results.sticker.blob, 'sticker.webp', $('#dlSticker')));
$('#shareVideo').addEventListener('click', () => shareFile(results.video.blob, 'sticker-sonido.mp4', $('#dlVideo')));

/* ======================= PWA ======================= */
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
