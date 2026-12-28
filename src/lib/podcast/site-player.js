/* The player of the finished website. Plain JavaScript: it runs in visitors' browsers, without Benchtop. */
(() => {
  const $ = (s, from = document) => from.querySelector(s);
  const all = (s, from = document) => [...from.querySelectorAll(s)];
  const audio = $('audio[data-main]');
  if (!audio) return;
  document.documentElement.classList.add('js');
  const keep = {
    get(k) {
      try {
        return JSON.parse(localStorage.getItem(k) || 'null');
      } catch {
        return null;
      }
    },
    set(k, v) {
      try {
        localStorage.setItem(k, JSON.stringify(v));
      } catch {
        /* storage is off */
      }
    },
  };
  const clock = (t) => {
    const s = Math.max(0, Math.floor(t || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor(s / 60) % 60;
    return `${h ? `${h}:${String(m).padStart(2, '0')}` : m}:${String(s % 60).padStart(2, '0')}`;
  };
  const bar = $('.player');
  const play = $('.play', bar);
  const seek = $('.seek', bar);
  const now = $('.now', bar);
  const left = $('.left', bar);
  const title = $('.playing', bar);
  const speed = $('.speed', bar);
  const rows = all('[data-audio]');
  const place = `place:${location.pathname}`;
  let row = null;
  let marks = [];

  const say = () => {
    const d = Number.isFinite(audio.duration) ? audio.duration : Number(row?.dataset.seconds || 0);
    now.textContent = clock(audio.currentTime);
    left.textContent = `-${clock(d - audio.currentTime)}`;
    if (document.activeElement !== seek || audio.paused) {
      seek.max = String(Math.max(1, Math.round(d)));
      seek.value = String(Math.round(audio.currentTime));
    }
    seek.setAttribute('aria-valuetext', clock(audio.currentTime));
    let on = null;
    for (const m of marks) if (m.at <= audio.currentTime + 0.05) on = m;
    for (const m of marks) m.el.classList.toggle('on', m === on);
  };
  const paint = () => {
    const on = !audio.paused;
    play.setAttribute('aria-label', on ? 'Pause' : 'Play');
    play.classList.toggle('is-on', on);
    for (const r of rows) {
      r.classList.toggle('is-on', r === row);
      const b = $('button', r);
      if (b) b.setAttribute('aria-pressed', String(r === row && on));
    }
  };
  const load = (r, start) => {
    if (r !== row) {
      row = r;
      audio.src = r.dataset.audio;
      title.textContent = r.dataset.title || '';
      bar.hidden = false;
      marks = all('[data-at]')
        .filter((e) => !e.dataset.for || e.dataset.for === r.id)
        .map((el) => ({ at: Number(el.dataset.at), el }));
      const kept = start === undefined ? keep.get(place)?.[r.dataset.audio] : start;
      if (kept)
        audio.addEventListener(
          'loadedmetadata',
          () => {
            if (kept < audio.duration - 5) audio.currentTime = kept;
          },
          { once: true },
        );
    } else if (start !== undefined) audio.currentTime = start;
  };
  const start = (r, at) => {
    load(r, at);
    audio.play().catch(() => {});
  };

  for (const r of rows) $('button', r)?.addEventListener('click', () => (r === row && !audio.paused ? audio.pause() : start(r)));
  play.addEventListener('click', () => (audio.paused ? (row ? audio.play().catch(() => {}) : start(rows[0])) : audio.pause()));
  $('.back', bar).addEventListener('click', () => (audio.currentTime = Math.max(0, audio.currentTime - 15)));
  $('.forward', bar).addEventListener('click', () => (audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + 30)));
  seek.addEventListener('input', () => (audio.currentTime = Number(seek.value)));
  speed.addEventListener('change', () => {
    audio.playbackRate = Number(speed.value);
    keep.set('speed', speed.value);
  });
  const fast = keep.get('speed');
  if (fast) {
    speed.value = fast;
    audio.playbackRate = Number(fast);
    audio.defaultPlaybackRate = Number(fast);
  }
  for (const e of all('[data-at]'))
    e.addEventListener('click', () => {
      const r = e.dataset.for ? document.getElementById(e.dataset.for) : row || rows[0];
      if (r) start(r, Number(e.dataset.at));
    });
  audio.addEventListener('timeupdate', say);
  audio.addEventListener('loadedmetadata', say);
  audio.addEventListener('play', paint);
  audio.addEventListener('pause', paint);
  let last = 0;
  audio.addEventListener('timeupdate', () => {
    if (!row || Date.now() - last < 3000) return;
    last = Date.now();
    keep.set(place, { ...keep.get(place), [row.dataset.audio]: audio.currentTime });
  });
  audio.addEventListener('ended', () => {
    keep.set(place, { ...keep.get(place), [row.dataset.audio]: 0 });
    const next = rows[rows.indexOf(row) + 1];
    if (next && document.body.dataset.kind === 'audiobook') start(next, 0);
    else paint();
  });
  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea, button, a') || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === ' ') {
      e.preventDefault();
      play.click();
    } else if (e.key === 'ArrowLeft') audio.currentTime -= 5;
    else if (e.key === 'ArrowRight') audio.currentTime += 5;
  });
  if ('mediaSession' in navigator) {
    audio.addEventListener('play', () => {
      const art = $('link[rel="icon"]')?.href;
      navigator.mediaSession.metadata = new MediaMetadata({
        title: row?.dataset.title || document.title,
        artist: document.body.dataset.by || '',
        album: document.body.dataset.show || '',
        artwork: art ? [{ src: art }] : [],
      });
    });
    for (const [name, run] of [
      ['seekbackward', () => (audio.currentTime -= 15)],
      ['seekforward', () => (audio.currentTime += 30)],
      ['play', () => audio.play()],
      ['pause', () => audio.pause()],
    ]) {
      try {
        navigator.mediaSession.setActionHandler(name, run);
      } catch {
        /* not known to this browser */
      }
    }
  }
  if (rows.length === 1) load(rows[0]);

  /* The number keys of an audio guide. */
  const pad = $('.keypad');
  if (pad) {
    const show = $('.typed', pad);
    let typed = '';
    let timer;
    const put = (t) => {
      typed = t;
      show.textContent = t || '–';
    };
    const go = () => {
      clearTimeout(timer);
      const r = rows.find((x) => x.dataset.number === String(Number(typed)));
      if (r) {
        start(r, 0);
        r.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
      } else show.textContent = typed ? `${typed}: no such number` : '–';
      typed = '';
    };
    const press = (k) => {
      if (k === 'clear') put('');
      else if (k === 'go') go();
      else {
        put((typed + k).slice(-4));
        clearTimeout(timer);
        // Goes by itself when no other number starts the same way.
        const more = rows.some((r) => r.dataset.number !== typed && r.dataset.number.startsWith(typed));
        timer = setTimeout(go, more ? 1600 : 500);
      }
    };
    for (const b of all('button', pad)) b.addEventListener('click', () => press(b.dataset.key));
    document.addEventListener('keydown', (e) => {
      if (/^\d$/.test(e.key) && !e.target.closest('input')) press(e.key);
      else if (e.key === 'Escape') press('clear');
    });
    const wanted = new URLSearchParams(location.search).get('n');
    const first = wanted && rows.find((r) => r.dataset.number === wanted);
    if (first) load(first, 0);
  }

  /* Keeps the whole guide on the phone, so it works without a network. */
  const save = $('.offline');
  if (save && 'serviceWorker' in navigator && isSecureContext) {
    save.hidden = false;
    navigator.serviceWorker.register('sw.js').catch(() => (save.hidden = true));
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (typeof e.data?.done !== 'number') return;
      save.textContent = e.data.done >= e.data.of ? 'Saved on this phone' : `Saving ${e.data.done} of ${e.data.of}`;
      save.disabled = e.data.done < e.data.of;
    });
    save.addEventListener('click', async () => {
      save.disabled = true;
      const ready = await navigator.serviceWorker.ready;
      ready.active.postMessage('save');
    });
  }
})();
