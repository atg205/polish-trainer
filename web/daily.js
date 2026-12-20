/* Daily practice (a small spaced-repetition game) and light problem tags.
   Loaded before app.js; it only defines things and uses app.js globals inside functions. */

/* ===================== tags ===================== */
const PRESET_TAGS = ['sz/s', 'cz/c', 'ż/z', 'soft ś ć ź', 'r', 'ł', 'nasals', 'clusters', 'speed', 'stress'];
let tags = JSON.parse(localStorage.getItem('pl-tags') || '{}');                // sentence id -> [tag]
let customTags = JSON.parse(localStorage.getItem('pl-customtags') || '[]');
let tagSig = '';
const tagsOf = id => tags[id] || [];

function toggleTag(id, t) {
  const a = tagsOf(id);
  tags[id] = a.includes(t) ? a.filter(x => x !== t) : [...a, t];
  if (!tags[id].length) delete tags[id];
  localStorage.setItem('pl-tags', JSON.stringify(tags));
  renderTags();
  renderSidebar();
}

function renderTags() {
  const box = $('tags');
  box.replaceChildren();
  const e = entries[cur];
  if (!e) return;
  const mine = tagsOf(e.id);
  for (const t of [...PRESET_TAGS, ...customTags]) {
    const b = document.createElement('button');
    b.className = 'chip tg' + (mine.includes(t) ? ' on' : '');
    b.textContent = t;
    b.onclick = () => toggleTag(e.id, t);
    box.append(b);
  }
}

// the sidebar filter lists every tag that is in use, with a count
function refreshTagFilter() {
  const counts = {};
  for (const e of allEntries) for (const t of tagsOf(e.id)) counts[t] = (counts[t] || 0) + 1;
  const sig = JSON.stringify(counts) + '|' + filter;
  if (sig === tagSig) return;
  tagSig = sig;
  const sel = $('filter');
  sel.querySelectorAll('option[data-tag]').forEach(o => o.remove());
  for (const [t, n] of Object.entries(counts).sort()) {
    const o = new Option(`Tag: ${t} (${n})`, 'tag:' + t);
    o.dataset.tag = '1';
    sel.append(o);
  }
  sel.value = filter;
  if (sel.value !== filter) { filter = 'all'; sel.value = 'all'; }
}

function initTags() {
  $('tag-new').onkeydown = ev => {
    if (ev.key !== 'Enter') return;
    const t = ev.target.value.trim().toLowerCase().slice(0, 20);
    if (!t) return;
    if (!PRESET_TAGS.includes(t) && !customTags.includes(t)) {
      customTags.push(t);
      localStorage.setItem('pl-customtags', JSON.stringify(customTags));
    }
    ev.target.value = '';
    if (!tagsOf(entries[cur].id).includes(t)) toggleTag(entries[cur].id, t); else renderTags();
  };
}

/* ===================== daily practice ===================== */
const NEW_PER_DAY = 5, NEW_STEP = 5, MAX_REVIEWS = 15, BACKLOG_STOP_NEW = 30;
let daily = false, sess = null, prevManual = false, catalog = null, dailyFrom = 'browse';
// selected categories ('all' = empty list); keys look like "cv:*" (whole set) or "cv:2 · Hushing sounds"
let dailyCats = (() => {
  try { const v = JSON.parse(localStorage.getItem('pl-daily-cats') || 'null'); if (Array.isArray(v)) return v; } catch { /* fall through */ }
  const old = localStorage.getItem('pl-daily-cat');       // earlier single-select version
  return old && old !== 'all' ? [old] : [];
})();
const saveCats = () => localStorage.setItem('pl-daily-cats', JSON.stringify(dailyCats));
let srs = JSON.parse(localStorage.getItem('pl-srs') || '{}');                  // id -> {ease, ivl, due, reps, lapses}
let dlog = JSON.parse(localStorage.getItem('pl-daily') || '{"newByDay":{},"days":[]}');
const saveSrs = () => localStorage.setItem('pl-srs', JSON.stringify(srs));
const saveLog = () => localStorage.setItem('pl-daily', JSON.stringify(dlog));

// local day number; the "day" rolls over at 4 am so late-night practice counts for the day before
const dayNow = () => {
  const d = new Date(Date.now() - 4 * 3600e3);
  return Math.floor((d.getTime() - d.getTimezoneOffset() * 60000) / 86400000);
};
const newLeft = () => Math.max(0, NEW_PER_DAY + ((dlog.bonus || {})[dayNow()] || 0) - (dlog.newByDay[dayNow()] || 0));
const dueIds = () => Object.entries(srs).filter(([, c]) => c.due <= dayNow())
  .sort((a, b) => a[1].due - b[1].due).map(x => x[0]);
function streak() {
  const days = new Set(dlog.days);
  let d = dayNow(), n = 0;
  if (!days.has(d)) d--;
  while (days.has(d)) { n++; d--; }
  return n;
}
function updateDailyBadge() {
  $('daily-badge').textContent = `${newLeft()} new · ${dueIds().length} due`;
}

// "increase limit": allow NEW_STEP more new sentences today
function increaseLimit(startNow) {
  dlog.bonus = dlog.bonus || {};
  dlog.bonus[dayNow()] = (dlog.bonus[dayNow()] || 0) + NEW_STEP;
  saveLog();
  updateDailyBadge();
  if (startNow) startSession(); else showHome();
}

// simplified Anki/SM-2 style scheduling. r is 'hard' | 'medium' | 'easy'
function schedule(id, r) {
  const t = dayNow();
  let c = srs[id];
  if (!c) {                                        // first time
    c = { ease: 2.5, ivl: 1, due: t + 1, reps: 1, lapses: 0 };
    if (r === 'hard') c.ease = 2.3;
    else if (r === 'easy') { c.ivl = 3; c.due = t + 3; c.ease = 2.65; }
    dlog.newByDay[t] = (dlog.newByDay[t] || 0) + 1;
  } else {
    c.reps++;
    if (r === 'hard') { c.lapses++; c.ease = Math.max(1.3, c.ease - 0.2); c.ivl = 1; }
    else if (r === 'medium') c.ivl = Math.max(c.ivl + 1, Math.round(c.ivl * c.ease));
    else { c.ease += 0.15; c.ivl = Math.max(c.ivl + 1, Math.round(c.ivl * c.ease * 1.3)); }
    c.due = t + c.ivl;
  }
  srs[id] = c;
  saveSrs();
  if (!dlog.days.includes(t)) dlog.days.push(t);
  saveLog();
}

async function ensureCatalog() {
  if (!catalog) catalog = (await Promise.all(DATASETS.map(fetchDataset))).flat();
}
const isUnseen = e => !srs[e.id] && !removed.has(e.id);
const inCategory = (e, cats) => !cats.length || cats.some(v => v === `${e.ds}:*` || v === `${e.ds}:${e.chapter}`);
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

// UI model: a checkbox per chapter, grouped by set with a tri-state "whole set" checkbox.
// dailyCats stores chapter keys ("cv:2 · Hushing sounds"); empty = everything.
const chapterKeys = () => catalog.map(e => `${e.ds}:${e.chapter}`).filter((k, i, a) => a.indexOf(k) === i);
const NONE = '!none';   // sentinel: nothing ticked
const selectedKeys = () => new Set(dailyCats.includes(NONE) ? [] : dailyCats.length ? dailyCats.flatMap(k => k.endsWith(':*')
  ? chapterKeys().filter(c => c.startsWith(k.slice(0, -1))) : [k]) : chapterKeys());

function fillCategories() {
  const box = $('daily-cat-list');
  box.replaceChildren();
  const n = list => list.filter(isUnseen).length;
  const all = chapterKeys();
  dailyCats = dailyCats.filter(k => k === NONE || k.endsWith(':*') || all.includes(k));   // forget vanished choices
  const sel = selectedKeys();
  for (const ds of DATASETS) {
    const mine = catalog.filter(e => e.ds === ds.id);
    const group = document.createElement('div');
    group.className = 'catgroup';
    const mk = (cls, key, name, count) => {
      const l = document.createElement('label');
      l.className = cls;
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.dataset.key = key;
      cb.dataset.name = name;
      const t = document.createElement('span');
      t.className = 'catname';
      t.textContent = name;
      const c = document.createElement('span');
      c.className = 'catcount';
      c.textContent = `${count} new`;
      l.append(cb, t, c);
      return [l, cb];
    };
    const [hl, hcb] = mk('cathead', `${ds.id}:*`, ds.name, n(mine));
    hcb.dataset.head = ds.id;
    hcb.onchange = () => setSet(ds.id, hcb.checked);
    group.append(hl);
    for (const ch of [...new Set(mine.map(e => e.chapter))]) {
      const key = `${ds.id}:${ch}`;
      const [l, cb] = mk('catrow', key, ch, n(mine.filter(e => e.chapter === ch)));
      cb.checked = sel.has(key);
      cb.onchange = () => onCatChange(cb);
      group.append(l);
    }
    box.append(group);
  }
  syncCats();
}

function currentSel() {
  return new Set([...$('daily-cat-list').querySelectorAll('input[data-key]:not([data-head])')].filter(b => b.checked).map(b => b.dataset.key));
}
function setSet(dsId, on) {
  $('daily-cat-list').querySelectorAll('input:not([data-head])').forEach(b => { if (b.dataset.key.startsWith(dsId + ':')) b.checked = on; });
  commitCats();
}
function onCatChange() { commitCats(); }
function commitCats() {
  const sel = currentSel(), all = chapterKeys();
  dailyCats = !sel.size ? [NONE] : sel.size === all.length ? [] : [...sel];
  saveCats();
  syncCats();
  showHome();
}

// refresh tri-state headers, the summary line and the quick links from dailyCats
function syncCats() {
  const sel = selectedKeys(), box = $('daily-cat-list');
  box.querySelectorAll('input:not([data-head])').forEach(b => { b.checked = sel.has(b.dataset.key); });
  box.querySelectorAll('input[data-head]').forEach(h => {
    const rows = [...box.querySelectorAll('input:not([data-head])')].filter(b => b.dataset.key.startsWith(h.dataset.head + ':'));
    const on = rows.filter(b => b.checked).length;
    h.checked = on === rows.length;
    h.indeterminate = on > 0 && on < rows.length;
  });
  const total = chapterKeys().length;
  $('daily-cat-label').textContent = sel.size === total ? `all ${total} categories` : sel.size ? `${sel.size} of ${total} selected` : 'nothing selected';
}

function plan() {
  const byId = new Map(catalog.map(e => [e.id, e]));
  const due = dueIds().map(id => byId.get(id)).filter(e => e && !removed.has(e.id));
  const pool = catalog.filter(e => isUnseen(e) && inCategory(e, dailyCats));
  const allowNew = due.length <= BACKLOG_STOP_NEW;
  return { due, pool, allowNew, newN: allowNew ? Math.min(newLeft(), pool.length) : 0 };
}

function buildQueue() {
  const p = plan();
  const fresh = p.allowNew ? shuffle(p.pool.slice()).slice(0, newLeft()) : [];
  return [...p.due.slice(0, MAX_REVIEWS).map(e => ({ e, kind: 'review' })), ...fresh.map(e => ({ e, kind: 'new' }))];
}

function showHome() {
  const p = plan();
  const dueN = Math.min(MAX_REVIEWS, p.due.length);
  $('daily-end').hidden = true;
  $('daily-home').hidden = false;
  $('daily-plan').textContent = `Today: ${p.newN} new · ${dueN} reviews`;
  let note = '';
  if (p.due.length > MAX_REVIEWS) note = `${p.due.length} sentences are due; today's limit is ${MAX_REVIEWS}. `;
  if (!p.allowNew) note += 'Catch up on reviews first: no new sentences today. ';
  else if (newLeft() === 0) note += 'Today\'s new sentences are done. ';
  else if (p.pool.length === 0) note += 'Nothing unseen left in this category. ';
  $('daily-note').textContent = note;
  $('daily-streak').textContent = streak() ? `Streak: ${streak()} day${streak() > 1 ? 's' : ''}` : 'No streak yet';
  $('daily-start').disabled = p.newN + dueN === 0;
  const more = $('daily-more');
  more.hidden = !(p.allowNew && newLeft() === 0 && p.pool.length > 0);
  more.textContent = `＋ ${Math.min(NEW_STEP, p.pool.length)} more new sentences today`;
}

async function openDaily(from = 'browse', autostart = false) {
  cancelFlow();
  try { await ensureCatalog(); }
  catch { showToast('Could not load the sentences.'); return; }
  dailyFrom = from;
  document.body.classList.remove('home');
  $('home').hidden = true;
  $('daily-home-exit').textContent = $('daily-end-exit').textContent = from === 'home' ? 'Back to home' : 'Back to the trainer';
  prevManual = manual;
  if (manual) setManual(false);                    // the daily game always uses the guided flow
  daily = true;
  history.pushState({ daily: 1 }, '', '#daily');   // so the browser's Back button leaves daily practice
  document.body.classList.add('daily', 'daily-screen');
  document.body.classList.remove('open');
  fillCategories();
  showHome();
  if (autostart && !$('daily-start').disabled) startSession();
}

function startSession() {
  const queue = buildQueue();
  if (!queue.length) { showHome(); return; }
  sess = { queue, idx: 0, counts: { hard: 0, medium: 0, easy: 0 } };
  entries = queue.map(q => q.e);
  $('daily-home').hidden = true;
  $('daily-end').hidden = true;
  document.body.classList.remove('daily-screen');
  show(0);
}

// called from renderMeta while a session is running
function dailyMeta() {
  if (!sess) return;
  sess.idx = cur;
  const it = sess.queue[cur];
  $('chapter-label').textContent = (it.kind === 'new' ? 'New' : 'Review') + ' · ' + it.e.chapter;
  $('counter').textContent = `${cur + 1} / ${sess.queue.length}`;
  $('daily-progress').textContent = `Card ${cur + 1} of ${sess.queue.length}`;
  $('daily-fill').style.width = (100 * cur / sess.queue.length) + '%';
}

function dailyRate(r) {
  if (!sess || stage !== 'review') return;
  const item = sess.queue[sess.idx], e = item.e;
  schedule(e.id, r);
  setP(e.id, { level: r, done: true });
  sess.counts[r]++;
  if (sess.idx + 1 >= sess.queue.length) finishSession(); else show(sess.idx + 1);
}

function finishSession() {
  cancelFlow();
  const c = sess.counts, total = c.hard + c.medium + c.easy;
  $('daily-fill').style.width = '100%';
  document.body.classList.add('daily-screen');
  $('daily-end').hidden = false;
  $('daily-summary').textContent = `${total} cards: ${c.easy} easy · ${c.medium} medium · ${c.hard} hard`;
  const tomorrow = Object.values(srs).filter(x => x.due <= dayNow() + 1).length;
  $('daily-tomorrow').textContent = `${tomorrow} sentence${tomorrow === 1 ? '' : 's'} due by tomorrow.`;
  $('daily-end-streak').textContent = streak() ? `Streak: ${streak()} day${streak() > 1 ? 's' : ''}` : '';
  sess = null;
  updateDailyBadge();
  // offer to keep going: more new sentences (raises today's limit) and/or the reviews still waiting
  const p = plan();
  const more = $('daily-more-end'), due = $('daily-due-end');
  more.hidden = !(p.allowNew && p.pool.length > 0);
  more.textContent = `＋ ${Math.min(NEW_STEP, p.pool.length)} more new sentences`;
  due.hidden = p.due.length === 0;
  due.textContent = `Review ${Math.min(MAX_REVIEWS, p.due.length)} more due sentence${p.due.length === 1 ? '' : 's'}`;
}

// exit buttons go through history so Back and the buttons behave the same
function leaveDaily() { if (history.state && history.state.daily) history.back(); else exitDaily(); }
window.addEventListener('popstate', () => {
  if (daily) exitDaily();
  else if (history.state && history.state.browse) { if (document.body.classList.contains('home')) enterBrowse(false); }
  else if (!document.body.classList.contains('home')) showStartPage();   // Back from browsing
});

async function exitDaily() {
  if (!daily) return;
  cancelFlow();
  daily = false;
  sess = null;
  document.body.classList.remove('daily', 'daily-screen');
  $('daily-home').hidden = true;
  $('daily-end').hidden = true;
  if (prevManual) setManual(true);
  try { await loadDataset(datasetId); } catch { /* keep what we have */ }
  show(cur);
  updateDailyBadge();
  if (dailyFrom === 'home') showStartPage();
}

function dailyKey(ev, k) {
  if (k === ' ') { ev.preventDefault(); if (!document.body.classList.contains('daily-screen')) onPrimary(); }
  else if (k === 'Escape') cancelFlow();
  else if (stage === 'review' && k.length === 1 && '123'.includes(k)) dailyRate(['easy', 'medium', 'hard'][k - 1]);
}

function initDaily() {
  $('daily-btn').onclick = () => openDaily(document.body.classList.contains('home') ? 'home' : 'browse');
  ['daily-exit', 'daily-home-exit', 'daily-end-exit'].forEach(id => { $(id).onclick = leaveDaily; });
  if (location.hash === '#daily') history.replaceState(null, '', location.pathname + location.search);
  $('daily-start').onclick = startSession;
  $('cat-all').onclick = () => { dailyCats = []; saveCats(); syncCats(); showHome(); };
  $('cat-none').onclick = () => { dailyCats = [NONE]; saveCats(); syncCats(); showHome(); };
  $('daily-more').onclick = () => increaseLimit(false);
  $('daily-more-end').onclick = () => increaseLimit(true);
  $('daily-due-end').onclick = startSession;
  document.querySelectorAll('.dr').forEach(b => { b.onclick = () => dailyRate(b.dataset.r); });
  updateDailyBadge();
}
