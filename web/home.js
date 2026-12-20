/* ===================== start page ===================== */
const dayLabel = d => new Date(Date.now() - 4 * 3600e3 - (dayNow() - d) * 86400000).toLocaleDateString([], { month: 'short', day: 'numeric' });

async function showStartPage() {
  cancelFlow();
  document.body.classList.add('home');
  document.body.classList.remove('daily', 'daily-screen', 'open');
  $('home').hidden = false;
  try { await ensureCatalog(); }
  catch { enterBrowse(false); return; }            // no daily data: fall back to the plain trainer

  const n = streak();
  $('st-streak').textContent = n ? `🔥 ${n} day${n > 1 ? 's' : ''}` : 'No streak yet';

  const p = plan(), dueN = Math.min(MAX_REVIEWS, p.due.length), todo = p.newN + dueN;
  $('st-today').textContent = todo ? `${p.newN} new · ${dueN} due` : 'All done ✓';

  const mine = catalog.filter(e => !removed.has(e.id));
  const doneN = mine.filter(e => st(e.id).done).length;
  $('st-total').textContent = `${doneN} / ${mine.length}`;
  $('st-bar').style.width = (mine.length ? 100 * doneN / mine.length : 0) + '%';

  const today = dayNow(), days = new Set(dlog.days);
  $('st-dots').replaceChildren(...Array.from({ length: 14 }, (_, i) => {
    const d = today - 13 + i, dot = document.createElement('i');
    dot.title = dayLabel(d);
    dot.className = (days.has(d) ? 'on ' : '') + (d === today ? 'today' : '');
    return dot;
  }));

  const first = !dlog.days.length && !Object.keys(srs).length;
  $('home-daily').firstElementChild.textContent = todo ? (first ? '★ Start your first session' : '★ Daily practice') : '✓ Done for today';
  $('home-daily-sub').textContent = todo
    ? `${p.newN} new · ${dueN} reviews · about ${Math.max(1, Math.round(todo / 2))} min`
    : (p.pool.length ? `Practise ${Math.min(NEW_STEP, p.pool.length)} more` : 'Come back tomorrow');
  const chapters = new Set(mine.map(e => `${e.ds}:${e.chapter}`)).size;
  $('home-browse-sub').textContent = `${mine.length} sentences · ${chapters} chapters`;
}

function enterBrowse(push = true) {
  document.body.classList.remove('home');
  $('home').hidden = true;
  if (push) history.pushState({ browse: 1 }, '', '#browse');
}

function initHome() {
  $('home-daily').onclick = () => openDaily('home', true);
  $('home-cats').onclick = () => openDaily('home', false);
  $('home-browse').onclick = () => enterBrowse();
  $('home-back').onclick = () => { if (history.state && history.state.browse) history.back(); else showStartPage(); };
}
