/* Microphone test: live level meter, a 3 s test recording, playback and a verdict. */
(() => {
  const dlg = $('mictest'), fill = $('mt-fill'), msg = $('mt-msg'), dev = $('mt-dev'), go = $('mt-go');
  let stream = null, ctx = null, timer = null, rec = null, audio = null, peak = 0, url = null;

  const say = t => { msg.textContent = t; };

  function teardown() {
    clearInterval(timer); timer = null;
    if (rec && rec.state === 'recording') { rec.onstop = null; rec.stop(); }
    rec = null;
    if (audio) { audio.pause(); audio = null; }
    if (url) { URL.revokeObjectURL(url); url = null; }
    if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
    if (ctx) { ctx.close(); ctx = null; }
    fill.style.width = '0'; go.disabled = false; go.textContent = '● Record 3 s test';
  }

  async function open() {
    if (typeof cancelFlow === 'function') cancelFlow();      // never fight the trainer for the mic
    dlg.showModal();
    say('Asking for the microphone…'); dev.textContent = '';
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      say(err.name === 'NotAllowedError' ? 'Microphone blocked. Allow it in the browser’s site settings and try again.'
          : err.name === 'NotFoundError' ? 'No microphone found. Plug one in and try again.'
          : 'Microphone unavailable: ' + err.message);
      go.disabled = true; return;
    }
    if (!dlg.open) { teardown(); return; }                   // closed while the prompt was showing
    dev.textContent = stream.getAudioTracks()[0]?.label || '';
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    timer = setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let sum = 0, pk = 0;
      for (const v of buf) { sum += v * v; pk = Math.max(pk, Math.abs(v)); }
      const rms = Math.sqrt(sum / buf.length);
      if (rec) peak = Math.max(peak, pk);
      fill.style.width = Math.min(100, rms * 400) + '%';
    }, 50);
    say('Say something. The bar should move when you speak.');
  }

  function verdict() {
    if (peak < 0.02) return 'I heard almost nothing. Check that the right microphone is selected and not muted.';
    if (peak < 0.1)  return 'Very quiet. Move closer to the microphone or raise its input volume.';
    if (peak > 0.97) return 'Too loud and distorting. Lower the input volume or move back a little.';
    return 'Sounds good. Listen to the playback to hear what I hear.';
  }

  function test() {
    if (!stream || rec) return;
    const chunks = []; peak = 0;
    rec = new MediaRecorder(stream);
    rec.ondataavailable = e => chunks.push(e.data);
    rec.onstop = () => {
      rec = null; go.disabled = false; go.textContent = '● Record again';
      say(verdict());
      if (peak < 0.02) return;
      url = URL.createObjectURL(new Blob(chunks, { type: chunks[0]?.type }));
      audio = new Audio(url);
      audio.play().catch(() => {});
    };
    rec.start();
    go.disabled = true;
    let left = 3; go.textContent = `Recording… ${left}`; say('Speak normally, e.g. “Dzień dobry, jak się masz?”');
    const tick = setInterval(() => {
      if (!rec) return clearInterval(tick);
      if (--left <= 0) { clearInterval(tick); rec.stop(); } else go.textContent = `Recording… ${left}`;
    }, 1000);
  }

  document.querySelectorAll('.mictest-open').forEach(b => b.addEventListener('click', open));
  go.addEventListener('click', () => { if (url) { URL.revokeObjectURL(url); url = null; } test(); });
  $('mt-close').addEventListener('click', () => dlg.close());
  dlg.addEventListener('close', teardown);
  dlg.addEventListener('keydown', e => e.stopPropagation());   // keep trainer shortcuts (Space, R, …) out of the dialog
})();
