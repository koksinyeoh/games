import { parse } from 'yaml';

const DAY = 864e5;
const now = new Date();
const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
const dayFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const fmt = d => dayFmt.format(d);
const monthFmt = new Intl.DateTimeFormat('en-GB', { month: 'short', year: 'numeric' });

// The IGDB details of a game, ready to show.
// "Role-playing (RPG)" → "RPG", "Hack and slash/Beat 'em up" → "Hack and slash"
const shortGenre = n => {
  const m = /\(([A-Z]{2,4})\)$/.exec(n);
  return m ? m[1] : n.split('/')[0].replace(/\s*\(.*\)$/, '').trim();
};

function details(g) {
  const i = g.igdb ?? {};
  const dev = i.dev?.[0], pub = i.pub?.[0];
  return {
    studio: dev ?? pub ?? '',
    dev: dev ?? '',
    pub: pub ?? '',
    genres: (i.genres ?? []).map(shortGenre).slice(0, 2),
    openWorld: (i.themes ?? []).includes('Open world'),
    ttb: i.ttb?.main ? `${i.ttb.main} h` : '',
    ttbFull: i.ttb?.full ? `${i.ttb.full} h` : '',
    critic: i.critic ?? null,
    summary: i.summary ?? '',
    bundle: i.bundle?.length ?? 0, // how many games, when this is a bundle
  };
}

// A bundle wins through one of its games, which is then named.
const awardLabel = a => (a ? `Game of the Year ${a.year}${a.game ? ` · ${a.game}` : ''}` : '');

const STATUS = {
  playing: { label: 'Playing', pass: 'Now playing', color: '#fa2d48' },
  played: { label: 'Played', pass: 'Played', color: '#30d158' },
  backlog: { label: 'Backlog', pass: 'Backlog', color: '#ff9f0a' },
  wishlist: { label: 'Wishlist', pass: 'Wishlist', color: '#64d2ff' },
  suggested: { label: 'Suggestion', pass: 'Up next', color: '#bf5af2' },
};
const LISTS = ['playing', 'played', 'backlog', 'wishlist'];
// The card's status pill: gamepad, tick, bookmark, heart; a sparkle for a Next up pick not in games.yaml.
const STATUS_ICON = {
  playing: '<path class="fill" fill-rule="evenodd" d="M7.5 6.5h9a5 5 0 0 1 4.9 4l1 4.9a2.7 2.7 0 0 1-4.6 2.4L15.5 16h-7l-2.3 1.8a2.7 2.7 0 0 1-4.6-2.4l1-4.9a5 5 0 0 1 4.9-4zM6.9 9.4v1.7H5.2v1.3h1.7v1.7h1.3v-1.7h1.7v-1.3H8.2V9.4zm9.6.4a1 1 0 1 0 0 2 1 1 0 1 0 0-2zm2.1 2.1a1 1 0 1 0 0 2 1 1 0 1 0 0-2z"/>',
  played: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  backlog: '<path d="M7 3.5h10a1 1 0 0 1 1 1v16l-6-4-6 4v-16a1 1 0 0 1 1-1z"/>',
  wishlist: '<path d="M12 20s-7.5-4.6-7.5-10.1A4.3 4.3 0 0 1 12 7.3a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20z"/>',
  suggested: '<path d="M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5z"/>',
};
const FROM = { backlog: 'From your backlog', wishlist: 'On your wishlist', new: 'New to you' };
const TABS = ['played', 'backlog', 'wishlist'];
const CHUNK = 30;

const $ = (sel, el = document) => el.querySelector(sel);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const daysBetween = (a, b) => Math.round((b - a) / DAY);
const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
const igdbImg = (id, size) => `https://images.igdb.com/igdb/image/upload/t_${size}/${id}.jpg`;
const fine = matchMedia('(hover: hover) and (pointer: fine)');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const SPRING = (() => {
  const v = getComputedStyle(document.documentElement).getPropertyValue('--spring').trim();
  return v && CSS.supports('transition-timing-function', v) ? v : 'cubic-bezier(.2, 1.15, .3, 1)';
})();

/* ---------- Data ---------- */

function parseDay(v) {
  if (v instanceof Date) return new Date(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate());
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(v ?? '').trim());
  return m ? new Date(+m[1], m[2] - 1, +m[3]) : null;
}

// finished can also be only a month (2026-04) or a year (2026) when that is all that's known:
// the game then sits in the middle of that month, or somewhere in that year.
function parseFinish(v) {
  const d = parseDay(v);
  if (d) return { finished: d, finishedLabel: fmt(d), finishedPart: null };
  const m = /^(\d{4})(?:-(\d{1,2}))?$/.exec(String(v ?? '').trim());
  if (!m) return { finished: null, finishedLabel: '', finishedPart: null };
  return m[2]
    ? { finished: new Date(+m[1], m[2] - 1, 15), finishedLabel: monthFmt.format(new Date(+m[1], m[2] - 1, 1)), finishedPart: 'month' }
    : { finished: new Date(+m[1], 6, 1), finishedLabel: m[1], finishedPart: 'year' };
}

function parseRelease(v) {
  const s = String(v ?? '').trim();
  if (!s) return { label: '', date: null, exact: false };
  const d = parseDay(s);
  if (d) return { label: fmt(d), date: d, exact: true, year: d.getFullYear() };
  let m = /^(\d{4})\s*Q([1-4])$/i.exec(s);
  if (m) return { label: `Q${m[2]} ${m[1]}`, date: new Date(+m[1], (m[2] - 1) * 3, 1), exact: false, year: +m[1] };
  m = /^(\d{4})$/.exec(s);
  if (m) return { label: m[1], date: new Date(+m[1], 0, 1), exact: false, year: +m[1] };
  return { label: /^tbd$/i.test(s) ? 'TBD' : s, date: null, exact: false };
}

function makeGame(e, status, i, ctx) {
  const name = String(e.name);
  // cover: another IGDB picture to show as the cover, by its image ID
  const igdb = e.cover ? { ...ctx.igdb[name], cover: String(e.cover) } : ctx.igdb[name] ?? null;
  const released = parseRelease(e.released);
  return {
    key: `${status}-${i}`,
    name,
    status,
    released,
    started: parseDay(e.started),
    ...parseFinish(e.finished),
    igdb,
    award: igdb?.goty ? { year: igdb.goty, game: igdb.gotyGame ?? null } : null, // The Game Awards, Game of the Year
    hue: hash(name) % 360,
    fav: 0,
  };
}

function buildGames(doc, igdb, nextDoc) {
  const ctx = { igdb };
  const games = [];
  for (const status of LISTS) {
    const list = Array.isArray(doc[status]) ? doc[status] : [];
    list.forEach((raw, i) => {
      const e = typeof raw === 'string' ? { name: raw } : raw ?? {};
      if (e.name != null) games.push(makeGame(e, status, i, ctx));
    });
  }
  const favs = [];
  for (const n of Array.isArray(doc.favourites) ? doc.favourites : []) {
    const g = games.find(x => x.name === String(n));
    if (!g) console.warn(`favourites: "${n}" is not in any list`);
    else if (!g.fav) { g.fav = favs.length + 1; favs.push(g); }
  }
  const picks = (Array.isArray(nextDoc.picks) ? nextDoc.picks : []).slice(0, 3).map((p, i) => {
    const e = typeof p === 'string' ? { name: p } : p ?? {};
    if (e.name == null) return null;
    const own = games.find(g => g.name === String(e.name));
    return { game: own ?? makeGame(e, 'suggested', i, ctx), from: String(e.from ?? (own ? own.status : 'new')), why: e.why ? String(e.why) : '', psPlus: e.ps_plus === true };
  }).filter(Boolean);
  return { games, favs, picks };
}

/* ---------- Shared bits ---------- */

// How wide each kind of cover shows, so the browser fetches the 264px file when it is enough.
const SIZES = {
  grid: '(max-width: 760px) 31vw, 230px', // the library grid and favourites
  stack: '(max-width: 760px) 92px, 152px',
  soon: '44px',
  pickTop: '(max-width: 1099px) 104px, 232px',
  pick: '(max-width: 760px) 72px, 104px',
};

function art(g, sizes = SIZES.grid, eager = false) {
  const c = g.igdb?.cover;
  const img = c
    ? `<img src="${igdbImg(c, 'cover_big')}" srcset="${igdbImg(c, 'cover_big')} 264w, ${igdbImg(c, 'cover_big_2x')} 528w" sizes="${sizes}" alt="" ${eager ? '' : 'loading="lazy"'} decoding="async" crossorigin="anonymous">`
    : '';
  return `<span class="art" style="--h:${g.hue}"><span class="art-fallback"><span>${esc(g.name)}</span></span>${img}<span class="glare"></span></span>`;
}

const colorCache = new Map(), colorDone = new Map(); // cover id → promise; cover id → colour once known
function coverColor(g) {
  const id = g.igdb?.cover;
  if (!id) return Promise.resolve(null);
  if (!colorCache.has(id)) {
    colorCache.set(id, new Promise(done => {
      const resolve = c => { colorDone.set(id, c); done(c); };
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => {
        try {
          const c = document.createElement('canvas');
          c.width = c.height = 16;
          const x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(im, 0, 0, 16, 16);
          const d = x.getImageData(0, 0, 16, 16).data;
          let r = 0, gr = 0, b = 0, w = 0;
          for (let i = 0; i < d.length; i += 4) {
            const mx = Math.max(d[i], d[i + 1], d[i + 2]), mn = Math.min(d[i], d[i + 1], d[i + 2]);
            const sat = mx ? (mx - mn) / mx : 0;
            const wt = 0.04 + sat * sat * (mx / 255);
            r += d[i] * wt; gr += d[i + 1] * wt; b += d[i + 2] * wt; w += wt;
          }
          resolve(toHsl(r / w, gr / w, b / w));
        } catch { resolve(null); }
      };
      im.onerror = () => resolve(null);
      im.src = igdbImg(id, 'cover_big');
    }));
  }
  return colorCache.get(id);
}

function toHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
  let h = 0, s = 0;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h *= 60;
  }
  return { h: Math.round(h), s: Math.round(s * 100) };
}

/* ---------- Library ---------- */

const nowMeta = g => [
  g.started && `Day ${daysBetween(g.started, today) + 1}`,
  g.started && `since ${fmt(g.started)}`,
].filter(Boolean).join(' · ');

function renderNow(playing) {
  const el = $('#now');
  if (!playing.length) {
    el.innerHTML = `<p class="now-empty">Nothing on the go. Put a game under <code>playing:</code> in games.yaml.</p>`;
    return;
  }
  el.innerHTML = `
    <div class="now-bg" aria-hidden="true"></div>
    <div class="now-body">
      <div class="now-text">
        <p class="eyebrow"><svg class="pad" viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M7.5 6.5h9a5 5 0 0 1 4.9 4l1 4.9a2.7 2.7 0 0 1-4.6 2.4L15.5 16h-7l-2.3 1.8a2.7 2.7 0 0 1-4.6-2.4l1-4.9a5 5 0 0 1 4.9-4zM6.9 9.4v1.7H5.2v1.3h1.7v1.7h1.3v-1.7h1.7v-1.3H8.2V9.4zm9.6.4a1 1 0 1 0 0 2 1 1 0 1 0 0-2zm2.1 2.1a1 1 0 1 0 0 2 1 1 0 1 0 0-2z"/></svg>Now playing</p>
        <h2 class="now-title"></h2>
        <p class="now-meta"></p>
        <div class="now-actions">${playing.length > 1 ? `<div class="dots">${playing.map((g, i) => `<button class="dot" data-dot="${i}" aria-label="${esc(g.name)}"></button>`).join('')}</div>` : ''}</div>
      </div>
      <div class="now-stack">${playing.map((g, i) => `<button class="stack-card" data-i="${i}" aria-label="${esc(g.name)}">${art(g, SIZES.stack, true)}</button>`).join('')}</div>
    </div>`;

  const cards = [...el.querySelectorAll('.stack-card')];
  const dots = [...el.querySelectorAll('.dot')];
  const text = $('.now-text', el), bg = $('.now-bg', el), lib = $('#library');
  let front = -1;

  const show = i => {
    if (i === front) return;
    const first = front < 0;
    front = i;
    const n = playing.length, g = playing[i];
    cards.forEach((c, j) => {
      const p = (j - i + n) % n;
      c.style.setProperty('--p', p);
      c.toggleAttribute('data-hidden', p > 2);
      c.tabIndex = p ? -1 : 0;
    });
    dots.forEach((d, j) => d.setAttribute('aria-current', String(j === i)));
    $('.now-title', el).textContent = g.name;
    $('.now-meta', el).textContent = nowMeta(g);
    if (!first) text.animate([{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], { duration: 500, easing: 'cubic-bezier(.2,.8,.2,1)' });

    const layer = document.createElement('div');
    layer.className = 'now-bg-layer';
    layer.style.setProperty('--h', g.hue);
    if (g.igdb?.cover) {
      const src = igdbImg(g.igdb.cover, 'cover_big');
      layer.innerHTML = `<img src="${src}" alt="" crossorigin="anonymous"><img src="${src}" alt="" crossorigin="anonymous">`;
    }
    bg.append(layer);
    requestAnimationFrame(() => requestAnimationFrame(() => layer.classList.add('in')));
    setTimeout(() => { while (bg.firstChild && bg.firstChild !== layer && bg.children.length > 1) bg.firstChild.remove(); }, 1300);

    lib.style.setProperty('--th', g.hue);
    coverColor(g).then(c => { if (c && front === i) lib.style.setProperty('--th', c.h); });
  };

  // Tap anywhere opens the front game's card; with more than one game, swipe the covers for the next:
  // up on phones, where the others peek out above; left on wide screens, where they peek out to the right.
  let drag = null, swiped = false, down = null;
  el.addEventListener('click', e => {
    // A swipe, or a drag in the other direction (it may end outside the covers), is not a tap.
    const moved = e.detail && down && Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8;
    down = null;
    if (swiped || moved) { swiped = false; return; }
    const card = e.target.closest('.stack-card'), dot = e.target.closest('[data-dot]');
    if (dot) show(+dot.dataset.dot);
    else if (card && +card.dataset.i !== front) show(+card.dataset.i);
    else openPass(playing[front], cards[front]);
  });
  const stack = $('.now-stack', el), n = playing.length, wide = matchMedia('(min-width: 1100px)');
  if (n > 1) {
    stack.classList.add('swipeable');
    el.addEventListener('pointerdown', e => { swiped = false; down = [e.clientX, e.clientY]; });
    stack.addEventListener('pointerdown', e => {
      if (!e.button) drag = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now(), d: 0, on: false, side: wide.matches };
    });
    stack.addEventListener('pointermove', e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y, [d, across] = drag.side ? [dx, dy] : [dy, dx];
      if (!drag.on) {
        if (Math.abs(d) < 8 || Math.abs(d) < Math.abs(across)) return;
        drag.on = true;
        stack.setPointerCapture(e.pointerId);
        cards[front].classList.add('dragging');
      }
      drag.d = d;
      cards[front].style.setProperty(drag.side ? '--dx' : '--dy', `${d}px`);
    });
    const end = e => {
      if (drag?.id !== e.pointerId) return;
      const d = drag;
      drag = null;
      if (!d.on) return;
      swiped = true;
      const c = cards[front], v = d.d / Math.max(1, performance.now() - d.t);
      c.classList.remove('dragging');
      c.style.removeProperty(d.side ? '--dx' : '--dy');
      if (d.d < -40 || v < -0.45) show((front + 1) % n);
      else if (d.d > 40 || v > 0.45) show((front - 1 + n) % n);
    };
    stack.addEventListener('pointerup', end);
    stack.addEventListener('pointercancel', end);
  }
  show(0);
}

// The wishlist games with a release date, closest first.
function renderSoon(games) {
  const soon = games.filter(g => g.status === 'wishlist' && g.released.exact && g.released.date >= today)
    .sort((a, b) => a.released.date - b.released.date).slice(0, 3);
  $('#soon-block').hidden = !soon.length;
  $('#soon').innerHTML = soon.map(g => {
    const n = daysBetween(today, g.released.date);
    const count = n ? `<b>${n}</b><small>${n === 1 ? 'day' : 'days'}</small>` : '<b>Out</b><small>today</small>';
    return `<li><button class="soon-item" data-key="${g.key}" style="--h:${g.hue}">${art(g, SIZES.soon)}<span class="soon-text"><span class="soon-name">${esc(g.name)}</span><span class="soon-date">${esc(fmt(g.released.date))}</span></span><span class="soon-count">${count}</span></button></li>`;
  }).join('');
}

function renderTop(favs) {
  $('#top').innerHTML = favs.length
    ? favs.map(g => `<li><button class="fav" data-key="${g.key}"><span class="rank" aria-hidden="true">${g.fav}</span>${art(g, SIZES.grid, true)}<span class="fav-name">${esc(g.name)}</span></button></li>`).join('')
    : `<li class="empty">Add names under <code>favourites:</code> in games.yaml.</li>`;
}

function cardSub(g) {
  const r = g.released;
  const when = g.status === 'played' ? (g.finished ? g.finishedLabel : r.year ?? r.label) : r.label;
  return [details(g).studio, when].filter(Boolean).join(' · ');
}

const card = (g, i) =>
  `<button class="card" data-key="${g.key}" style="--d:${Math.min(i, 14)}">${art(g)}<span class="card-title">${esc(g.name)}</span><span class="card-sub">${esc(cardSub(g))}</span></button>`;

function renderShelf(games) {
  const by = Object.fromEntries(TABS.map(t => [t, games.filter(g => g.status === t)]));
  const seg = $('#seg'), grid = $('#grid'), more = $('#more'), thumb = $('.seg-thumb', seg);
  seg.insertAdjacentHTML('beforeend', TABS.map(t =>
    `<button role="tab" data-tab="${t}" aria-selected="false">${STATUS[t].label}<span>${by[t].length}</span></button>`).join(''));

  let tab = null, shown = 0;
  const moveThumb = () => {
    const b = $(`[data-tab="${tab}"]`, seg);
    if (!b) return;
    thumb.style.setProperty('--x', `${b.offsetLeft}px`);
    thumb.style.setProperty('--w', `${b.offsetWidth}px`);
  };
  const fill = () => {
    const list = by[tab];
    if (!list.length) { grid.innerHTML = `<p class="empty">Nothing here yet.</p>`; return; }
    if (shown >= list.length) return;
    const next = list.slice(shown, shown + CHUNK);
    grid.insertAdjacentHTML('beforeend', next.map(card).join(''));
    shown += next.length;
    if (shown < list.length && more.getBoundingClientRect().top < innerHeight + 900) requestAnimationFrame(fill);
  };
  const select = (t, animate) => {
    if (t === tab) return;
    tab = t;
    seg.querySelectorAll('[role=tab]').forEach(b => b.setAttribute('aria-selected', String(b.dataset.tab === t)));
    moveThumb();
    const swap = () => { grid.classList.remove('swap'); grid.innerHTML = ''; shown = 0; fill(); };
    if (!animate) return swap();
    grid.classList.add('swap');
    setTimeout(swap, 180);
    const top = $('#shelf').getBoundingClientRect().top + scrollY - 70;
    if (scrollY > top) scrollTo({ top, behavior: reduced.matches ? 'auto' : 'smooth' });
  };

  seg.addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) select(b.dataset.tab, true); });
  new IntersectionObserver(es => { if (es[0].isIntersecting && tab) fill(); }, { rootMargin: '0px 0px 900px 0px' }).observe(more);
  addEventListener('resize', moveThumb);
  document.fonts?.ready.then(moveThumb);
  select('played', false);
}

/* ---------- Next up ---------- */

// The first pick is a banner like Now playing; the other two sit beside it.
function pickHTML({ game: g, from, why, psPlus }, top) {
  const d = details(g);
  const meta = [d.studio, d.genres[0], d.ttb && `~${d.ttb} to finish`].filter(Boolean).join(' · ');
  const chips = [
    g.award && `<span class="chip chip-award">★ ${esc(awardLabel(g.award))}</span>`,
    psPlus && '<span class="chip chip-plus"><svg viewBox="0 0 12 12" aria-hidden="true"><path d="M6 1.5v9M1.5 6h9"/></svg>In PS Plus</span>',
  ].filter(Boolean).join('');
  const src = g.igdb?.cover ? igdbImg(g.igdb.cover, 'cover_big') : '';
  const bg = top
    ? `<div class="now-bg" aria-hidden="true"><div class="now-bg-layer in" style="--h:${g.hue}">${src ? `<img src="${src}" alt="" crossorigin="anonymous"><img src="${src}" alt="" crossorigin="anonymous">` : ''}</div></div>`
    : '<span class="pick-glow" aria-hidden="true"></span>';
  return `<li class="pick${top ? ' pick-top' : ''}" style="--h:${g.hue}"${top ? ` data-key="${g.key}"` : ''}>
    ${bg}
    <button class="pick-art" data-key="${g.key}" aria-label="${esc(g.name)}">${art(g, top ? SIZES.pickTop : SIZES.pick, true)}</button>
    <div class="pick-body">
      <p class="pick-from">${esc(FROM[from] ?? from)}</p>
      <h2>${esc(g.name)}</h2>
      ${meta ? `<p class="pick-meta">${esc(meta)}</p>` : ''}
      ${chips ? `<div class="pick-chips">${chips}</div>` : ''}
      ${why ? `<p class="pick-why">${esc(why)}</p>` : ''}
    </div>
  </li>`;
}

function renderNext(picks) {
  $('#picks').innerHTML = picks.length
    ? picks.map((p, i) => pickHTML(p, i === 0)).join('')
    : `<li class="empty">No picks yet. They appear here once next.yaml has some.</li>`;
}

/* ---------- Pointer tilt ---------- */

function initTilt() {
  let cur = null;
  const reset = a => { a.classList.remove('tilting'); a.style.removeProperty('--rx'); a.style.removeProperty('--ry'); };
  addEventListener('pointermove', e => {
    if (!fine.matches || reduced.matches) return;
    const host = e.target.closest?.('.card, .fav, .stack-card, .pick-art, .soon-item');
    const a = host ? $('.art', host) : null;
    if (cur && cur !== a) reset(cur);
    cur = a;
    if (!a) return;
    const r = a.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    a.classList.add('tilting');
    a.style.setProperty('--rx', `${((0.5 - y) * 14).toFixed(2)}deg`);
    a.style.setProperty('--ry', `${((x - 0.5) * 16).toFixed(2)}deg`);
    a.style.setProperty('--gx', `${(x * 100).toFixed(1)}%`);
    a.style.setProperty('--gy', `${(y * 100).toFixed(1)}%`);
  }, { passive: true });
  document.documentElement.addEventListener('pointerleave', () => { if (cur) reset(cur); cur = null; });
}

/* ---------- Card (game detail) ---------- */

// The icons beside the card's journal rows: status uses the game's own status icon.
const ROW_ICON = {
  started: '<path d="M8.5 5.5v13l10-6.5z"/>',
  finished: '<path d="M6 20.5v-16"/><path d="M6 4.5h11.5l-2.5 4 2.5 4H6"/>',
  days: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  before: '<path d="M4.6 13.2A7.6 7.6 0 1 0 6.9 6.4"/><path d="M4.2 3.8v4.1h4.1"/><path d="M12 8.2v4.1l2.7 1.7"/>',
  fav: '<circle cx="12" cy="15" r="5.5"/><path d="m8.6 10.7-2.6-7.2M15.4 10.7l2.6-7.2M9 3.5h6"/>',
  released: '<rect x="4" y="5.5" width="16" height="15" rx="2.5"/><path d="M4 10.5h16M8.5 3.5v4M15.5 3.5v4"/>',
  wait: '<path d="M7 3.5h10M7 20.5h10"/><path d="M8.5 3.5v2.2c0 2 1.3 3.6 3.5 6.3 2.2-2.7 3.5-4.3 3.5-6.3V3.5M8.5 20.5v-2.2c0-2 1.3-3.6 3.5-6.3 2.2 2.7 3.5 4.3 3.5 6.3v2.2"/>',
};

function journalRows(g) {
  const rows = [[STATUS_ICON[g.status], 'Status', STATUS[g.status].pass]];
  if (g.started) rows.push([ROW_ICON.started, 'Started', fmt(g.started)]);
  if (g.finished) rows.push([ROW_ICON.finished, 'Finished', g.finishedLabel]);
  if (g.started && !g.finishedPart) rows.push([ROW_ICON.days, g.finished ? 'Days' : 'Day', String(daysBetween(g.started, g.finished ?? today) + 1)]);
  if (!g.started && !g.finished && g.status === 'played') rows.push([ROW_ICON.before, 'Dates', 'Before the journal']);
  if (g.fav) rows.push([ROW_ICON.fav, 'Favourite', `#${g.fav}`]);
  const r = g.released;
  if (r.label) {
    const future = !r.date || r.date > today;
    rows.push([ROW_ICON.released, future ? 'Releases' : 'Released', r.label]);
    if (future && r.exact) rows.push([ROW_ICON.wait, 'Out in', `${daysBetween(today, r.date)} days`]);
  }
  return rows.map(([icon, k, v]) => `<div><span><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
}

function cardHTML(g) {
  const st = STATUS[g.status], i = g.igdb, d = details(g);
  const pic = i?.art
    ? `<img src="${igdbImg(i.art, 'screenshot_big')}" srcset="${igdbImg(i.art, 'screenshot_big')} 1x, ${igdbImg(i.art, 'screenshot_big_2x')} 2x" alt="" decoding="async" crossorigin="anonymous">`
    : i?.cover ? `<img src="${igdbImg(i.cover, 'cover_big_2x')}" alt="" decoding="async" crossorigin="anonymous">` : art(g);
  const rar = g.award ? 'win' : 'none';
  const type = [d.bundle && `Bundle · ${d.bundle} games`, d.genres.join(' · '), d.openWorld && 'Open world'].filter(Boolean).join(' · ') || st.label;
  const year = i?.year ?? g.released.year ?? '—';
  const stats = [[d.ttb ? `~${d.ttb}` : '—', 'To finish'], [d.ttbFull || '—', 'For 100%'], [year, 'Released']]
    .map(([v, k]) => `<div><b>${esc(v)}</b><small>${k}</small></div>`).join('');
  // The bottom bar: the Game of the Year win on the left, the days played on the right, each only when known.
  const days = g.started && !g.finishedPart ? daysBetween(g.started, g.finished ?? today) + 1 : 0;
  const foot = (g.award ? `<span class="rar">${esc(`★ ${awardLabel(g.award)}`)}</span>` : '')
    + (days ? `<span class="tc-days"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>${days} ${days === 1 ? 'day' : 'days'}</span>` : '');
  const link = i?.url ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">IGDB ↗</a>` : '';
  // Developer, then publisher; one line when they are the same company.
  const makers = [d.dev, d.pub !== d.dev && d.pub].filter(Boolean)
    .map((n, k) => `<p class="${k ? 'tc-pub' : 'tc-studio'}">${esc(n)}</p>`).join('');
  return `
    <button class="pass-close" data-close aria-label="Close"><svg viewBox="0 0 14 14" aria-hidden="true"><path d="M2 2l10 10M12 2 2 12"/></svg></button>
    <article class="tc" role="dialog" aria-modal="true" aria-label="${esc(g.name)}" data-rar="${rar}" style="--h:${g.hue};--sc:${st.color}">
      <div class="tc-inner">
        ${EDGE}
        <div class="tc-face tc-front">
          <div class="tc-frame">
            <div class="tc-top"><div><h3>${esc(g.name)}</h3>${makers}</div>${d.critic ? `<span class="tc-power"><b>${d.critic}</b><small>CRITICS</small></span>` : ''}</div>
            <div class="tc-art">${pic}<span class="tc-status"><svg viewBox="0 0 24 24" aria-hidden="true">${STATUS_ICON[g.status]}</svg>${st.pass}</span><span class="tc-glitter"></span></div>
            <div class="tc-type"><span>${esc(type)}</span></div>
            ${d.summary ? `<p class="tc-text">${esc(d.summary)}</p>` : ''}
            <div class="tc-stats">${stats}</div>
            <div class="tc-foot">${foot}</div>
          </div>
          <span class="tc-glare"></span>
        </div>
        <div class="tc-face tc-back">
          <div class="tc-mark"><svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="8" fill="#fa2d48"/><path d="M12.5 6.5 8 25.5M19.5 6.5 24 25.5M16 8v3M16 14.5v3M16 21v3" stroke="#fff" stroke-width="2.2" stroke-linecap="round" fill="none"/></svg>Journal</div>
          <h3>${esc(g.name)}</h3>
          <div class="tc-rows">${journalRows(g)}</div>
          ${link ? `<div class="tc-num">${link}</div>` : ''}
          <span class="tc-glare"></span>
        </div>
      </div>
    </article>`;
}

// The card's edge: its sides and rounded corners as thin strips standing between the two faces.
// Sizes are in cqw (1% of the card's width), lit from the top left.
const EDGE = (() => {
  const W = 100, H = 100 * 88 / 63, R = 4.8, n = 3, step = 90 / n;
  const out = [];
  const strip = (w, x, y, deg) => {
    const a = (deg * Math.PI) / 180, l = 0.5 + 0.5 * (-0.5 * Math.cos(a) - 0.85 * Math.sin(a));
    out.push(`<i style="--w:${w.toFixed(2)}cqw;--x:${x.toFixed(2)}cqw;--y:${y.toFixed(2)}cqw;--a:${(deg + 90).toFixed(1)}deg;--l:${l.toFixed(2)}"></i>`);
  };
  strip(W - 2 * R, 0, -H / 2, -90); strip(W - 2 * R, 0, H / 2, 90);
  strip(H - 2 * R, -W / 2, 0, 180); strip(H - 2 * R, W / 2, 0, 0);
  const w = 2 * R * Math.sin((step / 2) * Math.PI / 180), d = R * Math.cos((step / 2) * Math.PI / 180);
  for (const [cx, cy, from] of [[1, -1, -90], [1, 1, 0], [-1, 1, 90], [-1, -1, 180]]) {
    for (let k = 0; k < n; k++) {
      const deg = from + step * (k + 0.5), a = (deg * Math.PI) / 180;
      strip(w, cx * (W / 2 - R) + d * Math.cos(a), cy * (H / 2 - R) + d * Math.sin(a), deg);
    }
  }
  return `<span class="tc-edge" aria-hidden="true">${out.join('')}</span>`;
})();

const layer = $('#pass-layer');
const tint = $('.bar-tint');
const backdrop = Object.assign(document.createElement('div'), { className: 'pass-backdrop', hidden: true });
document.body.append(backdrop);
backdrop.addEventListener('click', () => closePass());
let passOpen = false, passFrom = null;
// A spring that settles quickly with a 2% overshoot.
const OPEN = CSS.supports('transition-timing-function', 'linear(0, 1)')
  ? 'linear(0, .0518, .1718, .3195, .4692, .6059, .722, .8153, .8865, .9383, .9739, .9969, 1.0103, 1.017, 1.0192, 1.0186, 1.0164, 1.0135, 1.0105, 1.0077, 1.0053, 1.0034, 1.0019, 1.0008, 1)'
  : 'cubic-bezier(.2, .9, .3, 1)';

// Ready the card's colour and picture as soon as a finger or the mouse goes down, before the tap lands.
// The deploy moves summaries out of igdb.json into data/summaries.json: they are most of its size and
// only the open card shows them, so they load after the page appears. Locally igdb.json still has them.
let summaries = Promise.resolve();
function loadSummaries(igdb) {
  if (!Object.values(igdb).some(e => e && e.summary === undefined)) return;
  summaries = fetch('data/summaries.json', { cache: 'no-cache', priority: 'low' })
    .then(r => (r.ok ? r.json() : {}))
    .then(text => { for (const [name, s] of Object.entries(text)) if (igdb[name]) igdb[name].summary = s; })
    .catch(() => {});
}

const warmed = new Set();
function warm(g) {
  if (!g?.igdb || warmed.has(g.key)) return;
  warmed.add(g.key);
  coverColor(g);
  const i = g.igdb, hi = devicePixelRatio > 1;
  const src = i.art ? igdbImg(i.art, hi ? 'screenshot_big_2x' : 'screenshot_big') : i.cover ? igdbImg(i.cover, 'cover_big_2x') : null;
  if (src) { const im = new Image(); im.crossOrigin = 'anonymous'; im.src = src; im.decode?.().catch(() => {}); }
}

function fromTransform(src, card) {
  const to = card.getBoundingClientRect();
  const el = src?.isConnected ? ($('.art', src) ?? src) : null;
  const r = el?.getBoundingClientRect();
  if (!r || !r.width || r.bottom < 0 || r.top > innerHeight) return 'translateY(60px) scale(.9)';
  const dx = r.left + r.width / 2 - (to.left + to.width / 2);
  const dy = r.top + r.height / 2 - (to.top + to.height / 2);
  return `translate(${dx}px, ${dy}px) scale(${r.width / to.width})`;
}

function openPass(g, src) {
  if (!g || passOpen) return;
  passOpen = true;
  passFrom = src;
  layer.innerHTML = cardHTML(g);
  // Over the screen and 200px past its bottom, the part Safari's toolbar covers on iPhone. Not above the
  // screen's top: Chrome drops the blur there.
  backdrop.getAnimations().forEach(a => a.cancel());
  backdrop.style.top = `${scrollY}px`;
  backdrop.style.height = `${innerHeight + 200}px`;
  backdrop.hidden = false;
  layer.hidden = false;
  document.documentElement.classList.add('locked');
  sky();
  const card = $('.tc', layer), id = g.igdb?.cover;
  // Opened before the summaries arrived: add the text once they do.
  if (g.igdb && g.igdb.summary === undefined) summaries.then(() => {
    if (g.igdb.summary && card.isConnected && !$('.tc-text', card)) $('.tc-stats', card).insertAdjacentHTML('beforebegin', `<p class="tc-text">${esc(g.igdb.summary)}</p>`);
  });
  const paint = c => {
    if (!c || !card.isConnected) return;
    card.style.setProperty('--h', c.h);
    card.style.setProperty('--s', `${Math.max(28, Math.min(72, c.s))}%`);
  };
  // Colour the card before it moves when the colour is known; otherwise once it has landed, so it never repaints mid-flight.
  if (colorDone.has(id)) paint(colorDone.get(id));
  const quick = reduced.matches;
  tint.getAnimations().forEach(a => a.cancel());
  for (const el of [backdrop, tint]) el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: quick ? 1 : 280, easing: 'ease-out' });
  $('.pass-close', layer).animate([{ opacity: 0, transform: 'scale(.6)' }, { opacity: 1, transform: 'none' }], { duration: quick ? 1 : 380, delay: quick ? 0 : 120, easing: SPRING, fill: 'backwards' });
  const fly = card.animate([{ transform: fromTransform(src, card), opacity: 0 }, { opacity: 1, offset: 0.15 }, { transform: 'none', opacity: 1 }], { duration: quick ? 1 : 520, easing: OPEN });
  if (!colorDone.has(id)) coverColor(g).then(c => fly.finished.then(() => paint(c), () => {}));
  $('.pass-close', layer).focus({ preventScroll: true });
}

function closePass() {
  if (!passOpen) return;
  passOpen = false;
  const card = $('.tc', layer);
  // A card swiped away leaves from where the finger let go.
  const [dx = 0, dy = 0] = card.style.translate.split(' ').map(v => parseFloat(v) || 0);
  card.style.translate = '';
  const opts = { duration: reduced.matches ? 1 : 340, easing: 'cubic-bezier(.4, 0, .2, 1)', fill: 'forwards' };
  for (const el of [backdrop, tint]) el.animate([{ opacity: 1 }, { opacity: 0 }], opts);
  $('.pass-close', layer).animate([{ opacity: 1 }, { opacity: 0 }], { ...opts, duration: 160 });
  card.animate([{ transform: `translate(${dx}px, ${dy}px)`, opacity: 1 }, { opacity: 1, offset: 0.65 }, { transform: fromTransform(passFrom, card), opacity: 0 }], opts)
    .finished.then(() => {
      if (passOpen) return;
      layer.hidden = true;
      layer.innerHTML = '';
      backdrop.hidden = true;
      document.documentElement.classList.remove('locked');
      passFrom?.focus?.({ preventScroll: true });
      sky();
    });
}

// Swipe the open card in any direction to close it; a short, slow drag springs back.
let swipe = null, swiped = false;
layer.addEventListener('pointerdown', e => {
  swiped = false;
  const card = e.target.closest('.tc');
  if (!card || e.button || e.target.closest('a')) return;
  if (e.pointerType === 'mouse') e.preventDefault(); // no text selection or image drag
  swipe = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, dy: 0, vy: 0, on: false, card, t: performance.now(), far: 0, speed: 0 };
});
layer.addEventListener('pointermove', e => {
  if (swipe?.id !== e.pointerId) return;
  const dx = e.clientX - swipe.x, dy = e.clientY - swipe.y;
  if (!swipe.on) {
    if (Math.hypot(dx, dy) < 10) return;
    swipe.on = true;
    swipe.card.setPointerCapture(e.pointerId);
    $('.tc-inner', swipe.card).classList.remove('tilting');
    // Room above and below the card. Its layer clips it, and on iPhone so do Safari's bars.
    const r = swipe.card.getBoundingClientRect(), l = layer.getBoundingClientRect();
    swipe.up = Math.max(0, r.top - l.top - 8);
    swipe.down = Math.max(0, l.bottom - r.bottom - r.height * 0.04 - 8); // the glow reaches 4% below the card
  }
  // How fast the card is moving away, in px/ms, smoothed over the last few moves.
  const now = performance.now(), far = Math.hypot(dx, dy);
  if (now > swipe.t) swipe.speed = 0.6 * ((far - swipe.far) / (now - swipe.t)) + 0.4 * swipe.speed;
  // Up and down the card follows the finger, then slows to a stop before the edge: it never gets cut off.
  const room = dy < 0 ? swipe.up : swipe.down, vy = room ? Math.sign(dy) * room * Math.tanh(Math.abs(dy) / room) : 0;
  Object.assign(swipe, { dx, dy, vy, far, t: now });
  swipe.card.style.translate = `${dx}px ${vy}px`;
});
const swipeEnd = e => {
  if (swipe?.id !== e.pointerId) return;
  const s = swipe;
  swipe = null;
  if (!s.on) return;
  swiped = true;
  const flick = s.speed > 0.5 && performance.now() - s.t < 100; // still moving when let go
  if (s.far > 90 || (flick && s.far > 30)) { closePass(); return; }
  s.card.style.translate = '';
  s.card.animate([{ translate: `${s.dx}px ${s.vy}px` }, { translate: '0px 0px' }], { duration: reduced.matches ? 1 : 380, easing: OPEN });
};
layer.addEventListener('pointerup', swipeEnd);
layer.addEventListener('pointercancel', swipeEnd);

let flipUntil = 0;
layer.addEventListener('click', e => {
  if (swiped) { swiped = false; return; }
  if (e.target === layer || e.target.closest('[data-close]')) { closePass(); return; }
  const card = e.target.closest('.tc');
  if (!card || e.target.closest('a')) return;
  $('.tc-inner', card).classList.remove('tilting');
  flipUntil = performance.now() + 700;
  card.classList.toggle('flipped');
});
addEventListener('keydown', e => { if (e.key === 'Escape') closePass(); });
layer.addEventListener('pointermove', e => {
  if (!fine.matches || reduced.matches || swipe?.on) return;
  const card = $('.tc', layer), tilt = card && $('.tc-inner', card);
  if (!card || performance.now() < flipUntil) return;
  const r = card.getBoundingClientRect();
  const x = clamp((e.clientX - r.left) / r.width, 0, 1), y = clamp((e.clientY - r.top) / r.height, 0, 1);
  const inside = e.clientX > r.left - 20 && e.clientX < r.right + 20 && e.clientY > r.top - 20 && e.clientY < r.bottom + 20;
  const flipped = card.classList.contains('flipped');
  tilt.classList.toggle('tilting', inside);
  tilt.style.setProperty('--rx', inside ? `${((0.5 - y) * 22).toFixed(2)}deg` : '0deg');
  tilt.style.setProperty('--ry', inside ? `${((x - 0.5) * 28).toFixed(2)}deg` : '0deg');
  tilt.style.setProperty('--mxn', (flipped ? 1 - x : x).toFixed(3));
  tilt.style.setProperty('--myn', y.toFixed(3));
  tilt.style.setProperty('--hov', inside ? 1 : 0);
});

/* ---------- Library sky ---------- */

// Spring petals drifting over the road's spring sky. Drawn only while the library or Next up is on screen,
// the tab is visible and no card is open (the card's blurred backdrop would redo its blur every frame).
const sky = (() => {
  const GAP = 12; // the canvas stops this far above the bottom edge (styles.css)
  let ctx = null, parts = [], W = 0, H = 0, raf = 0, last = 0;
  const size = () => {
    const c = $('.sky-fx'), d = Math.min(2, devicePixelRatio);
    W = innerWidth; H = innerHeight - GAP;
    c.width = W * d; c.height = H * d;
    ctx = c.getContext('2d');
    ctx.setTransform(d, 0, 0, d, 0, 0);
    parts = Array.from({ length: W < 700 ? 60 : 110 }, () => {
      const r = Math.random();
      return { x: Math.random() * W, y: Math.random() * H, r, p: Math.random() * 6.28, c: `rgba(255,190,215,${(0.35 + r * 0.4).toFixed(2)})` };
    });
  };
  const tick = t => {
    raf = requestAnimationFrame(tick);
    const dt = Math.min(0.05, (t - last) / 1000 || 0);
    last = t;
    ctx.clearRect(0, 0, W, H);
    for (const o of parts) {
      o.p += dt;
      o.y += (10 + o.r * 14) * dt;
      o.x += (Math.sin(o.p * 1.3) * 22 + 8) * dt;
      if (o.y > H + 10) { o.y = -10; o.x = Math.random() * W; }
      if (o.x > W + 10) o.x = -10;
      ctx.fillStyle = o.c;
      ctx.beginPath();
      ctx.ellipse(o.x, o.y, 2.6 + o.r * 2, 1.4 + o.r, o.p, 0, 7);
      ctx.fill();
    }
  };
  return () => {
    cancelAnimationFrame(raf);
    raf = 0;
    if (view === 'road' || !view || document.hidden || passOpen || reduced.matches) return;
    if (!ctx || W !== innerWidth || H !== innerHeight - GAP) size();
    last = performance.now();
    raf = requestAnimationFrame(tick);
  };
})();

/* ---------- Views ---------- */

let data = null, view = null, road = null, roadMod = null, roadYear = null;
const memo = {};

const loadRoad = () => {
  if (!roadMod) {
    roadMod = import('./road.js');
    roadMod.catch(() => { roadMod = null; });
  }
  return roadMod;
};

// #/road is this year's trip; #/road/2025 drives back through 2025.
const roadYearWanted = years => {
  const y = +(/^#\/road\/(\d{4})$/.exec(location.hash)?.[1] ?? 0);
  return years.includes(y) ? y : years[0];
};

async function ensureRoad() {
  try {
    const { createRoad, tripYears } = await loadRoad();
    const years = tripYears(data.games, today), year = roadYearWanted(years);
    if (road && year === roadYear) return road;
    road?.destroy();
    roadYear = year;
    road = createRoad({
      games: data.games, today, fmt, igdbImg, openPass, year, years,
      onYear: y => { location.hash = y === years[0] ? '#/road' : `#/road/${y}`; },
    });
  } catch (err) {
    console.error(err);
    $('#road-ui').innerHTML = `<p class="road-msg">The road couldn't load: ${esc(err.message)}</p>`;
  }
  return road;
}

const wanted = () => (location.hash.startsWith('#/road') ? 'road' : location.hash.startsWith('#/next') ? 'next' : 'library');

async function route() {
  const next = wanted();
  if (next === 'road' && view === 'road') {
    // Another year's trip.
    const before = road;
    await ensureRoad();
    if (road !== before) { scrollTo(0, 0); road?.start(); }
    return;
  }
  if (next === view) return;
  closePass();
  // Build the 3D scene before switching, so the transition itself stays smooth.
  if (next === 'road') await ensureRoad();
  if (wanted() !== next || next === view) return;
  const prev = view;
  const apply = () => {
    if (prev) memo[prev] = scrollY;
    view = next;
    document.body.dataset.view = next;
    scrollTo(0, memo[next] ?? 0);
  };
  if (prev === 'road') road?.stop();
  if (prev && document.startViewTransition && !reduced.matches) await document.startViewTransition(apply).updateCallbackDone;
  else apply();
  if (view === 'road') road?.start();
  sky();
}

async function main() {
  initTilt();
  document.addEventListener('load', e => { if (e.target.tagName === 'IMG') e.target.classList.add('in'); }, true);
  document.addEventListener('error', e => { if (e.target.tagName === 'IMG' && e.target.closest('.art')) e.target.remove(); }, true);
  let doc, nextDoc, igdb;
  try {
    const yamlFile = (file, required) => fetch(file, { cache: 'no-cache' }).then(r => {
      if (r.ok) return r.text().then(t => {
        try { return parse(t) ?? {}; } catch (err) { throw new Error(`${file}: ${err.message}`); }
      });
      if (required) throw new Error(`Couldn't load ${file} (HTTP ${r.status})`);
      return {};
    });
    [doc, nextDoc, igdb] = await Promise.all([
      yamlFile('games.yaml', true),
      yamlFile('next.yaml', false),
      fetch('data/igdb.json', { cache: 'no-cache' }).then(r => (r.ok ? r.json() : {})).catch(() => ({})),
    ]);
    data = buildGames(doc, igdb, nextDoc);
  } catch (err) {
    $('#library').insertAdjacentHTML('beforeend', `<pre class="load-error">${esc(err.message)}</pre>`);
    document.body.classList.add('ready');
    return;
  }
  const byKey = new Map([...data.games, ...data.picks.map(p => p.game)].map(g => [g.key, g]));
  renderNow(data.games.filter(g => g.status === 'playing'));
  renderSoon(data.games);
  renderTop(data.favs);
  renderShelf(data.games);
  renderNext(data.picks);
  loadSummaries(igdb);
  // The Played / Backlog / Wishlist bar is sticky only while in the top half of the screen (styles.css).
  const seg = $('.seg-wrap');
  new IntersectionObserver(([e]) => seg.classList.toggle('pin', e.isIntersecting || e.boundingClientRect.top < 0), { rootMargin: '0px 0px -50% 0px' }).observe(seg);
  document.addEventListener('pointerdown', e => {
    const b = e.target.closest('.card, .fav, .pick-art, .soon-item, .pick-top');
    if (b) warm(byKey.get(b.dataset.key));
  }, { passive: true });
  document.addEventListener('click', e => {
    const b = e.target.closest('.card, .fav, .pick-art, .soon-item, .pick-top');
    if (b) openPass(byKey.get(b.dataset.key), b.matches('.pick-top') ? $('.pick-art', b) : b);
  });
  document.body.classList.add('ready');
  addEventListener('hashchange', route);
  document.addEventListener('visibilitychange', sky);
  reduced.addEventListener('change', sky);
  addEventListener('resize', () => { if (view !== 'road') sky(); });
  route();
  setTimeout(loadRoad, 1500);
}

main();
