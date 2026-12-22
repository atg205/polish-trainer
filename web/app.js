const $ = id => document.getElementById(id);
const CHAPTER_SIZE = 20;
const KEEP = 3;

let allEntries = [], entries = [], cur = 0, filter = 'all';
let removed = new Set(JSON.parse(localStorage.getItem('pl-removed') || '[]')), lastRemoved = null, toastTimer = null;
let progress = JSON.parse(localStorage.getItem('pl-progress') || '{}');
const openChapters = new Set();
let urls = [];
let speed = +(localStorage.getItem('pl-speed') || 1);

/* flow state: idle -> listen -> speak -> compare -> review */
let stage = 'idle', flowId = 0, nativeOk = true;
let micWait = null, micStream = null, recorder = null, mineAudio = null;
const SILENCE_MS = 1400, NO_SPEECH_MS = 8000, MAX_MS = 60000;   // long sentences can take 20+ s to read
const DATASETS = [
  { id: 'cv', name: 'Common Voice · short sentences', manifest: '../data/manifest.json', base: '../data/',
    note: 'Many different voices. Grouped by the sound you practise.' },
  { id: 'clarin', name: 'Clarin studio · long sentences', manifest: '../data/clarin/manifest.json', base: '../data/clarin/',
    note: 'Studio recordings, 150+ characters, lowercase transcripts. Personal use only (no redistribution).' },
];
let datasetId = localStorage.getItem('pl-dataset') || 'cv', base = '../data/';
let autoStop = localStorage.getItem('pl-autostop') !== '0', audioCtx = null;
let replayNative = localStorage.getItem('pl-replay') !== '0', comparePhase = null, comparePlay = null;
let manual = localStorage.getItem('pl-manual') === '1', pendingCompare = false;

/* ---------- storage: progress (localStorage) + recordings (IndexedDB) ---------- */
const saveProgress = () => localStorage.setItem('pl-progress', JSON.stringify(progress));

const dbp = new Promise((res, rej) => {
  const r = indexedDB.open('pl-trainer', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('rec', { keyPath: 'key', autoIncrement: true })
                                   .createIndex('entry', 'entry');
  r.onsuccess = () => res(r.result);
  r.onerror = () => rej(r.error);
});
async function tx(mode, fn) {
  const db = await dbp;
  return new Promise((res, rej) => {
    const t = db.transaction('rec', mode), s = t.objectStore('rec');
    const out = fn(s);
    t.oncomplete = () => res(out.result);
    t.onerror = () => rej(t.error);
  });
}
const recsFor = id => tx('readonly', s => s.index('entry').getAll(id))
  .then(a => a.sort((x, y) => y.ts - x.ts));
const addRec = rec => tx('readwrite', s => s.add(rec));
const delRec = key => tx('readwrite', s => s.delete(key));

/* ---------- setup ---------- */
async function fetchDataset(ds) {
  const res = await fetch(ds.manifest, { cache: 'no-store' });   // never show a stale sentence list
  if (!res.ok) throw new Error('manifest not found');
  // chapters come from the manifest; inside a chapter, short sentences first
  const list = (await res.json()).map((e, i) => ({ ...e, _i: i, base: ds.base, ds: ds.id }))
    .sort((a, b) => (a.chapter_no ?? 99) - (b.chapter_no ?? 99) || a.text.length - b.text.length || a._i - b._i);
  list.forEach((e, i) => { e.chapter = e.chapter || `Chapter ${Math.floor(i / CHAPTER_SIZE) + 1}`; });
  return list;
}

async function loadDataset(id) {
  const ds = DATASETS.find(d => d.id === id) || DATASETS[0];
  const list = await fetchDataset(ds);
  datasetId = ds.id; base = ds.base;
  localStorage.setItem('pl-dataset', ds.id);
  allEntries = list;
  lastRemoved = null;
  applyRemoved();
  const idx = entries.findIndex(e => e.id === localStorage.getItem('pl-last:' + ds.id));
  cur = idx >= 0 ? idx : 0;
  $('dataset').value = ds.id;
  $('dataset-note').textContent = ds.note;
}

async function init() {
  // Clarin is not redistributable, so it is absent on a fresh clone / the hosted site: drop datasets whose manifest is missing
  const present = await Promise.all(DATASETS.map(d => fetch(d.manifest, { method: 'HEAD' }).then(r => r.ok, () => false)));
  DATASETS.splice(0, DATASETS.length, ...DATASETS.filter((_, i) => present[i] || i === 0));
  if (!DATASETS.some(d => d.id === datasetId)) datasetId = DATASETS[0].id;
  for (const d of DATASETS) $('dataset').append(new Option(d.name, d.id));
  $('dataset').hidden = DATASETS.length < 2;
  document.querySelectorAll('.credit-clarin').forEach(el => { el.hidden = !DATASETS.some(d => d.id === 'clarin'); });
  try { await loadDataset(datasetId); }
  catch { await loadDataset('cv'); }
  $('dataset').onchange = async ev => {
    cancelFlow();
    hideToast();
    try { await loadDataset(ev.target.value); }
    catch { $('status').textContent = 'Could not load that dataset.'; ev.target.value = datasetId; return; }
    show(cur);
  };

  $('prev').onclick = () => step(-1);
  $('next').onclick = () => step(1);
  $('primary').onclick = onPrimary;
  $('stopflow').onclick = cancelFlow;
  $('remove').onclick = removeCurrent;
  $('toast-undo').onclick = undoRemove;
  $('restore').onclick = () => {
    const keep = entries[cur];
    removed.clear(); saveRemoved(); applyRemoved();
    show(entries.indexOf(keep));
  };
  $('replay').checked = replayNative;
  $('replay').onchange = e => { replayNative = e.target.checked; localStorage.setItem('pl-replay', replayNative ? '1' : '0'); };
  $('autostop').checked = autoStop;
  $('autostop').onchange = e => { autoStop = e.target.checked; localStorage.setItem('pl-autostop', autoStop ? '1' : '0'); };
  $('m-listen').onclick = manualListen;
  $('m-rec').onclick = manualRecord;
  $('m-mine').onclick = manualMine;
  $('m-compare').onclick = manualCompare;
  $('manual-toggle').checked = manual;
  $('manual-toggle').onchange = e => setManual(e.target.checked);
  document.body.classList.toggle('manual', manual);
  const nat = $('native');
  nat.addEventListener('play', () => { $('m-listen').textContent = '⏸ Pause'; });
  ['pause', 'ended'].forEach(ev => nat.addEventListener(ev, () => { $('m-listen').textContent = '▶ Listen'; }));
  $('done').onclick = () => setP(entries[cur].id, { done: !st(entries[cur].id).done });
  document.querySelectorAll('.lvl').forEach(b => b.onclick = () => {
    const lv = st(entries[cur].id).level === b.dataset.level ? null : b.dataset.level;
    setP(entries[cur].id, { level: lv });
  });
  $('delall').onclick = async () => {
    const id = entries[cur].id;
    cancelFlow();
    for (const r of await recsFor(id)) await delRec(r.key);
    renderHistory();
  };
  document.querySelectorAll('.spd').forEach(b => b.onclick = () => setSpeed(+b.dataset.speed));
  $('native').onloadedmetadata = () => { $('native').playbackRate = speed; };
  setSpeed(speed);
  $('filter').onchange = e => { filter = e.target.value; renderSidebar(); };
  $('menu').onclick = () => document.body.classList.toggle('open');
  document.addEventListener('keydown', onKey);
  // drop focus after a mouse click so Space always means "next step"
  document.addEventListener('click', ev => ev.target.closest('button')?.blur());
  // one thing plays at a time; playing an old take interrupts a running flow
  document.addEventListener('play', ev => {
    const t = ev.target;
    if (t.closest && t.closest('#history') && stage !== 'idle') { cancelFlow(); t.play(); return; }
    document.querySelectorAll('audio').forEach(a => { if (a !== t) a.pause(); });
  }, true);
  initTags();
  initDaily();
  initHome();
  show(cur);
  if (location.hash === '#browse') enterBrowse(false); else showStartPage();
}

const st = id => progress[id] || {};
function setP(id, patch) {
  progress[id] = { ...st(id), ...patch };
  saveProgress();
  renderMeta();
  renderSidebar();
}

function setSpeed(s) {
  speed = s;
  localStorage.setItem('pl-speed', s);
  $('native').playbackRate = s;
  document.querySelectorAll('.spd').forEach(b => b.classList.toggle('on', +b.dataset.speed === s));
}

/* ---------- removing sentences (hidden in this browser; the data files are untouched) ---------- */
const saveRemoved = () => localStorage.setItem('pl-removed', JSON.stringify([...removed]));
function applyRemoved() {
  entries = allEntries.filter(e => !removed.has(e.id));
  if (!entries.length) { removed.clear(); saveRemoved(); entries = allEntries.slice(); }   // never end up empty
}

function removeCurrent() {
  if (entries.length <= 1) return;
  const gone = entries[cur];
  const next = entries[cur + 1] || entries[cur - 1];
  removed.add(gone.id);
  saveRemoved();
  applyRemoved();
  lastRemoved = gone;
  show(entries.indexOf(next));
  showToast(`Removed “${gone.text}”`);
}

function undoRemove() {
  if (!lastRemoved) return;
  removed.delete(lastRemoved.id);
  saveRemoved();
  const back = lastRemoved;
  lastRemoved = null;
  applyRemoved();
  hideToast();
  show(entries.indexOf(back));
}

function showToast(msg) {
  $('toast-msg').textContent = msg;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, 7000);
}
function hideToast() { $('toast').hidden = true; clearTimeout(toastTimer); }

/* ---------- navigation ---------- */
const matches = e => {
  const p = st(e.id);
  if (filter.startsWith('tag:')) return tagsOf(e.id).includes(filter.slice(4));
  return filter === 'all' || (filter === 'todo' && !p.done) || (filter === 'done' && p.done) || p.level === filter;
};
function step(dir) {
  const vis = entries.filter(e => matches(e) || e === entries[cur]);
  const i = vis.indexOf(entries[cur]);
  show(entries.indexOf(vis[(i + dir + vis.length) % vis.length]));
}

function show(n) {
  cancelFlow();
  if (document.body.classList.contains('home')) enterBrowse();   // picking a sentence leaves the start page
  cur = n;
  const e = entries[cur];
  if (!daily) localStorage.setItem('pl-last:' + datasetId, e.id);
  openChapters.add(e.chapter);
  renderText(e);
  $('tip').textContent = e.tip || '';
  $('ipa').textContent = e.ipa ? `/${e.ipa}/` : '';
  nativeOk = true;
  $('noaudio').hidden = true;
  const native = $('native');
  native.onerror = () => { nativeOk = false; $('noaudio').hidden = false; };
  native.src = (e.base || base) + e.audio;
  renderMeta();
  renderSidebar();
  renderTags();
  renderHistory();
  document.body.classList.remove('open');
}

function renderText(e) {
  const h = $('text');
  h.replaceChildren();
  h.classList.toggle('long', e.text.length > 100);
  if (!e.focus) { h.textContent = e.text; return; }
  const re = new RegExp(e.focus, 'giu');
  let last = 0, m;
  while ((m = re.exec(e.text))) {
    if (!m[0]) { re.lastIndex++; continue; }
    h.append(e.text.slice(last, m.index));
    const k = document.createElement('mark');
    k.textContent = m[0];
    h.append(k);
    last = m.index + m[0].length;
  }
  h.append(e.text.slice(last));
}

/* ---------- the flow: listen -> speak -> compare ---------- */
const LABEL = { idle: '▶ Start', listen: 'Skip to my turn →', ready: 'Get ready…', speak: '■ Stop & compare',
                compare: 'Skip', review: '↻ Try again' };
const HINT = { idle: '', listen: 'Listen to the native speaker…', ready: 'Recording starts in a moment.', speak: 'Your turn: speak now, then stop.',
               compare: 'Native speaker, then you.', review: 'Rate it, try again, or go to the next sentence.' };
const ORDER = ['listen', 'speak', 'compare'];

function setCue(color, label) {
  const dot = document.createElement('span'); dot.className = 'light ' + color;
  const txt = document.createElement('span'); txt.textContent = label;
  $('cue').replaceChildren(dot, txt);
}

function setStage(s) {
  stage = s;
  document.body.classList.toggle('stage-review', s === 'review');
  $('primary').textContent = LABEL[s];
  $('primary').classList.toggle('recording', s === 'speak');
  $('status').textContent = s === 'speak' && autoStop ? 'Speak now. It stops by itself when you finish.' : HINT[s];
  const at = { listen: 0, ready: 1, speak: 1, compare: 2 }[s] ?? -1;
  const cue = $('cue');
  cue.hidden = s !== 'ready' && s !== 'speak';
  if (!cue.hidden) setCue(s === 'ready' ? 'yellow' : 'green', s === 'ready' ? 'Get ready' : 'Speak now');
  $('stopflow').hidden = !['listen', 'ready', 'speak', 'compare'].includes(s);
  document.querySelectorAll('.step').forEach(li => {
    const i = ORDER.indexOf(li.dataset.s);
    li.classList.toggle('on', i === at);
    li.classList.toggle('done', s === 'review' || (at >= 0 && i < at));
  });
}

function onPrimary() {
  ensureAudio();
  if (stage === 'idle' || stage === 'review') startFlow();
  else if (stage === 'listen') toSpeak();
  else if (stage === 'ready') return;
  else if (stage === 'speak') stopSpeak();
  else if (stage === 'compare') skipCompare();
}

function stopAllPlayback() {
  const n = $('native');
  n.onended = null;
  document.querySelectorAll('audio').forEach(a => a.pause());
  if (mineAudio) { mineAudio.onended = null; mineAudio.pause(); mineAudio = null; }
}

// abort whatever is running and go back to idle (also used when leaving the sentence)
function cancelFlow() {
  flowId++;
  if (recorder && recorder.state === 'recording') { recorder.discard = true; recorder.stop(); }
  recorder = null;
  if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null; }
  micWait = null;
  comparePhase = null;
  stopAllPlayback();
  setStage('idle');
}

function isMobile() {
  return (navigator.maxTouchPoints > 0 && matchMedia('(pointer: coarse)').matches) || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function requestMic(id) {
  micWait = navigator.mediaDevices.getUserMedia({ audio: true }).then(s => {
    if (id !== flowId) { s.getTracks().forEach(t => t.stop()); return null; }
    micStream = s;
    return s;
  });
  micWait.catch(err => {
    if (id !== flowId) return;
    cancelFlow();
    $('status').textContent = 'Microphone unavailable: ' + err.message;
  });
}

function startFlow() {
  cancelFlow();
  const id = flowId;
  // Desktop: ask for the mic while the native clip plays, so recording can begin the instant it ends.
  // Phones: an open mic switches the audio session to "record" mode and mutes/ducks playback, so the
  // native clip would be silent. There the mic is only requested once the clip has finished.
  if (!isMobile() || !nativeOk) requestMic(id);
  if (!nativeOk) { toSpeak(); return; }
  setStage('listen');
  const n = $('native');
  n.currentTime = 0;
  n.onended = () => { n.onended = null; setTimeout(() => { if (id === flowId && stage === 'listen') toSpeak(); }, 350); };
  n.play().catch(() => { if (id === flowId && stage === 'listen') toSpeak(); });
}

async function toSpeak() {
  const id = flowId;
  const n = $('native');
  n.onended = null;
  n.pause();
  setStage('ready');                           // yellow light
  const t0 = Date.now();
  if (!micWait) requestMic(id);
  const stream = await micWait?.catch(() => null);
  if (id !== flowId || !stream) return;
  await new Promise(r => setTimeout(r, Math.max(0, 1000 - (Date.now() - t0))));   // yellow lasts one second
  if (id !== flowId) return;
  record(stream, blob => { if (id === flowId) startCompare(blob); }, stopSpeak);
  setStage('speak');                           // green light
}

// the audio context must be started from a click/key press, so it is created there
function ensureAudio() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === 'suspended') audioCtx.resume();
}

// level meter + silence detection. Calls onEnd('done') after you spoke and went quiet,
// or onEnd('none') if nothing was heard at all. Returns a function that stops watching.
function watchLevel(stream, onEnd) {
  if (!audioCtx || audioCtx.state !== 'running') return () => {};
  const src = audioCtx.createMediaStreamSource(stream);
  const an = audioCtx.createAnalyser();
  an.fftSize = 1024;
  src.connect(an);
  const buf = new Float32Array(an.fftSize);
  const t0 = performance.now();
  let last = t0, lastLoud = t0, loudMs = 0, floor = Infinity, spoke = false, fired = false;
  $('meter').hidden = false;
  const timer = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let sum = 0;
    for (const v of buf) sum += v * v;
    const rms = Math.sqrt(sum / buf.length), now = performance.now(), dt = now - last;
    last = now;
    $('meter-fill').style.width = Math.min(100, rms * 400) + '%';
    if (!autoStop || fired) return;
    if (now - t0 < 400) { floor = Math.min(floor, rms); return; }       // learn the background noise
    // if you started talking straight away, `floor` is really your voice: don't trust it above 0.016
    const thr = Math.min(0.04, Math.max(0.015, Math.min(floor, 0.016) * 2.5));
    if (rms > thr) { loudMs += dt; lastLoud = now; if (loudMs >= 250) spoke = true; }
    const why = spoke ? (now - lastLoud > SILENCE_MS ? 'done' : null)
                      : (now - t0 > NO_SPEECH_MS ? 'none' : null);
    if (why || now - t0 > MAX_MS) { fired = true; onEnd(why || 'done'); }
  }, 50);
  return () => { clearInterval(timer); src.disconnect(); $('meter').hidden = true; };
}

// shared by guided and manual mode: record from `stream`, save the take, then call onSaved(blob)
function record(stream, onSaved, onAutoStop) {
  const entryId = entries[cur].id;
  const chunks = [];
  const rec = recorder = new MediaRecorder(stream);
  rec.ondataavailable = ev => chunks.push(ev.data);
  rec.onstop = async () => {
    stream.getTracks().forEach(t => t.stop());
    if (micStream === stream) micStream = null;
    stopWatching();
    setRecUI(false);
    if (rec.discard) { pendingCompare = false; return; }
    const blob = new Blob(chunks, { type: rec.mimeType });
    await addRec({ entry: entryId, ts: Date.now(), blob });
    for (const old of (await recsFor(entryId)).slice(KEEP)) await delRec(old.key);   // keep newest three
    if (entries[cur].id === entryId) renderHistory();
    onSaved(blob);
  };
  const stopWatching = watchLevel(stream, why => {
    if (why === 'none') { cancelFlow(); $('status').textContent = 'I didn’t hear anything. Check your microphone and try again.'; }
    else onAutoStop();
  });
  rec.start();
}

function stopSpeak() {
  if (recorder && recorder.state === 'recording') recorder.stop();
  setStage('compare');
  $('status').textContent = 'Saving your take…';
}

// (native clip, then) your take. Space during the native part jumps straight to your take.
function startCompare(blob) {
  const id = flowId;
  mineAudio = new Audio(URL.createObjectURL(blob));
  mineAudio.onended = () => { comparePhase = null; if (id === flowId && !manual) setStage('review'); };
  comparePlay = () => {
    if (id !== flowId || !mineAudio) return;
    comparePhase = 'mine';
    $('status').textContent = 'Your recording.';
    refreshCompareLabel();
    mineAudio.play();
  };
  if (!nativeOk || !replayNative) { comparePlay(); return; }
  comparePhase = 'native';
  $('status').textContent = HINT.compare;
  refreshCompareLabel();
  const n = $('native');
  n.currentTime = 0;
  n.onended = () => { n.onended = null; comparePlay(); };
  n.play().catch(() => comparePlay());
}

function refreshCompareLabel() {
  if (stage === 'compare') $('primary').textContent = comparePhase === 'native' ? 'Skip to my recording →' : 'Skip';
}

// Space / the main button during compare
function skipCompare() {
  if (comparePhase === 'native' && comparePlay) {
    const n = $('native');
    n.onended = null;
    n.pause();
    comparePlay();
  } else finishCompare();
}

function finishCompare() {
  flowId++;
  comparePhase = null;
  stopAllPlayback();
  setStage('review');
}

/* ---------- manual mode: every step on its own button ---------- */
function setManual(on) {
  cancelFlow();
  manual = on;
  localStorage.setItem('pl-manual', on ? '1' : '0');
  document.body.classList.toggle('manual', on);
  $('manual-toggle').checked = on;
}
const isRecording = () => recorder && recorder.state === 'recording';
function setRecUI(on) {
  $('m-rec').classList.toggle('recording', on);
  $('m-rec').textContent = on ? '■ Stop' : '● Record';
  if (manual) $('status').textContent = on ? 'Recording…' : '';
}

function manualListen() {
  const n = $('native');
  if (!n.paused) { n.pause(); return; }
  if (!nativeOk) { $('status').textContent = 'No native recording for this entry.'; return; }
  stopAllPlayback();
  n.currentTime = 0;
  n.play();
}

async function manualRecord() {
  ensureAudio();
  if (isRecording()) { recorder.stop(); return; }
  stopAllPlayback();
  const id = ++flowId;                       // invalidate anything stale
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
  catch (err) { $('status').textContent = 'Microphone unavailable: ' + err.message; return; }
  if (id !== flowId) { stream.getTracks().forEach(t => t.stop()); return; }
  micStream = stream;
  record(stream, () => { if (pendingCompare) { pendingCompare = false; manualCompare(); } }, () => recorder.stop());
  setRecUI(true);
}

function manualMine() {
  const a = document.querySelector('#history audio');
  if (!a) { $('status').textContent = 'No takes yet. Record something first.'; return; }
  if (!a.paused) { a.pause(); return; }
  a.currentTime = 0;
  a.play();
}

// native clip, then your newest take; while recording it stops and compares that take
async function manualCompare() {
  if (isRecording()) { pendingCompare = true; recorder.stop(); return; }
  const [latest] = await recsFor(entries[cur].id);
  if (!latest) { $('status').textContent = 'Record something first, then compare.'; return; }
  stopAllPlayback();
  startCompare(latest.blob);
}

function onKey(ev) {
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
  const tag = ev.target.tagName;
  if (['SELECT', 'INPUT', 'AUDIO', 'SUMMARY', 'BUTTON'].includes(tag) && ev.key === ' ') return;
  if (tag === 'SELECT' || tag === 'INPUT') return;
  const k = ev.key.length === 1 ? ev.key.toLowerCase() : ev.key;
  if (document.body.classList.contains('home')) return;
  if (daily) { dailyKey(ev, k); return; }
  if (manual && k.length === 1 && ' rcp'.includes(k)) {
    ev.preventDefault();
    ({ ' ': manualListen, r: manualRecord, c: manualCompare, p: manualMine })[k]();
  }
  else if (k === ' ') { ev.preventDefault(); onPrimary(); }
  else if (k === 'Escape') cancelFlow();
  else if (k === 'ArrowRight') step(1);
  else if (k === 'ArrowLeft') step(-1);
  else if (k === 'd') $('done').click();
  else if (k === 'x' || k === 'Delete') removeCurrent();
  else if (k === 'u' && lastRemoved) undoRemove();
  else if (k >= '1' && k <= '3') document.querySelector(`.lvl[data-level=${['easy', 'medium', 'hard'][k - 1]}]`).click();
}

/* ---------- rendering ---------- */
function renderMeta() {
  const e = entries[cur], p = st(e.id);
  $('chapter-label').textContent = e.chapter;
  $('counter').textContent = `${cur + 1} / ${entries.length}`;
  $('done').classList.toggle('on', !!p.done);
  document.querySelectorAll('.lvl').forEach(b => b.classList.toggle('on', p.level === b.dataset.level));
  if (daily) dailyMeta();
}

function renderSidebar() {
  refreshTagFilter();
  const doneN = entries.filter(e => st(e.id).done).length;
  $('total').textContent = `${doneN} of ${entries.length} done`;
  $('bar-fill').style.width = (100 * doneN / entries.length) + '%';

  const box = $('chapters');
  box.replaceChildren();
  const byCh = new Map();
  entries.forEach(e => { if (!byCh.has(e.chapter)) byCh.set(e.chapter, []); byCh.get(e.chapter).push(e); });

  for (const [name, list] of byCh) {
    const shown = list.filter(matches);
    if (!shown.length) continue;
    const d = document.createElement('details');
    d.open = openChapters.has(name);
    d.ontoggle = () => d.open ? openChapters.add(name) : openChapters.delete(name);
    const sum = document.createElement('summary');
    const small = document.createElement('small');
    small.textContent = `${list.filter(e => st(e.id).done).length}/${list.length}`;
    sum.append(name, small);
    if (list[0].tip) sum.title = list[0].tip;
    d.append(sum);
    for (const e of shown) {
      const b = document.createElement('button');
      b.className = 'item' + (e === entries[cur] ? ' current' : '');
      const p = st(e.id);
      const tick = document.createElement('span'); tick.className = 'tick'; tick.textContent = p.done ? '✓' : '';
      const t = document.createElement('span'); t.className = 't'; t.textContent = e.text;
      const lv = document.createElement('span'); lv.className = 'lv ' + (p.level || '');
      b.append(tick, t, lv);
      b.onclick = () => show(entries.indexOf(e));
      d.append(b);
    }
    box.append(d);
  }
  if (!box.children.length) {
    const p = document.createElement('p'); p.className = 'empty'; p.textContent = 'Nothing matches this filter.';
    box.append(p);
  }
  box.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  const nGone = allEntries.length - entries.length;
  $('removed-note').hidden = nGone === 0;
  $('restore').textContent = `↺ Restore ${nGone} removed`;
  updateDailyBadge();
}

async function renderHistory() {
  const id = entries[cur].id;
  const recs = await recsFor(id);
  if (entries[cur].id !== id) return;           // user moved on meanwhile
  urls.forEach(URL.revokeObjectURL); urls = [];
  $('delall').hidden = recs.length === 0;
  $('take-count').textContent = recs.length ? `(${Math.min(recs.length, KEEP)})` : '(none yet)';
  const ul = $('history');
  ul.replaceChildren();
  for (const r of recs.slice(0, KEEP)) {
    const url = URL.createObjectURL(r.blob); urls.push(url);
    const li = document.createElement('li');
    const when = document.createElement('span'); when.className = 'when';
    when.textContent = new Date(r.ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const a = document.createElement('audio'); a.controls = true; a.src = url;
    const del = document.createElement('button'); del.className = 'del'; del.textContent = 'Delete';
    del.onclick = async () => { await delRec(r.key); renderHistory(); };
    li.append(when, a, del);
    ul.append(li);
  }
}

init();
