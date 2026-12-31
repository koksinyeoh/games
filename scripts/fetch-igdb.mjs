// Looks up every game in games.yaml and next.yaml on IGDB and writes
// data/igdb.json, keyed by game name: cover and artwork, developer and
// publisher, genres, critic score, a short summary, series, time to beat,
// the games inside a bundle and The Game Awards' Game of the Year wins.
//
//   TWITCH_CLIENT_ID=... TWITCH_CLIENT_SECRET=... node scripts/fetch-igdb.mjs [--refresh]
//
// Entries in data/igdb.json are reused for 30 days, unless --refresh is passed
// or the game's igdb_id changed. A title that IGDB's search misses gets one more
// request for the exact title. The games inside bundles (one or two requests),
// missing times to beat (one request), the games our remasters remaster (one
// request) and the Game of the Year winners (four requests) are asked for on
// every run. Without credentials it does nothing and
// the site shows generated cover art instead.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parse } from 'yaml';

const ROOT = new URL('..', import.meta.url);
const OUT = new URL('data/igdb.json', ROOT);
const PS5 = 167; // IGDB's PlayStation 5: among games of the same name, prefer the one on it
const VERSION = 4; // bump when the stored fields change, to refetch old entries
const STATUSES = ['playing', 'played', 'backlog', 'wishlist'];
const FIELDS = 'fields name,url,first_release_date,platforms,cover.image_id,artworks.image_id,artworks.alpha_channel,artworks.width,artworks.height,screenshots.image_id,'
  + 'genres.name,themes.name,aggregated_rating,summary,franchise.name,collections.name,'
  + 'involved_companies.developer,involved_companies.publisher,involved_companies.company.name,version_parent;';

const { TWITCH_CLIENT_ID: id, TWITCH_CLIENT_SECRET: secret } = process.env;
if (!id || !secret) {
  console.log('TWITCH_CLIENT_ID and TWITCH_CLIENT_SECRET are not set, so IGDB data was skipped.');
  process.exit(0);
}

const readYaml = async file => {
  try { return parse(await readFile(new URL(file, ROOT), 'utf8')) ?? {}; } catch (e) { if (e.code === 'ENOENT') return {}; throw e; }
};
const doc = await readYaml('games.yaml');
const next = await readYaml('next.yaml');
const games = [...STATUSES.flatMap(s => (Array.isArray(doc[s]) ? doc[s] : [])), ...(Array.isArray(next.picks) ? next.picks : [])]
  .map(e => (typeof e === 'string' ? { name: e } : e))
  .filter(e => e?.name != null);

let cache = {};
try { cache = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* first run */ }
const refresh = process.argv.includes('--refresh');
const MAX_AGE = 30 * 864e5;
const today = new Date().toISOString().slice(0, 10);

const tokenRes = await fetch(
  `https://id.twitch.tv/oauth2/token?client_id=${encodeURIComponent(id)}&client_secret=${encodeURIComponent(secret)}&grant_type=client_credentials`,
  { method: 'POST' },
);
if (!tokenRes.ok) throw new Error(`Twitch token request failed: ${tokenRes.status} ${await tokenRes.text()}`);
const { access_token: token } = await tokenRes.json();

const sleep = ms => new Promise(r => setTimeout(r, ms));
async function query(endpoint, body) {
  for (let attempt = 0; ; attempt++) {
    await sleep(300); // IGDB allows 4 requests per second
    const res = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: 'POST',
      headers: { 'Client-ID': id, Authorization: `Bearer ${token}`, Accept: 'application/json' },
      body,
    });
    if (res.status === 429 && attempt < 5) { await sleep(1000 * (attempt + 1)); continue; }
    if (!res.ok) throw new Error(`IGDB ${endpoint} ${res.status}: ${await res.text()}`);
    return res.json();
  }
}

const norm = s => String(s).toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '');
const releaseYear = r => (r.first_release_date ? new Date(r.first_release_date * 1000).getUTCFullYear() : null);

// year: the release year in games.yaml, which tells apart games of the same name
function pick(results, name, platformId, year) {
  let best = null, bestScore = -Infinity;
  results.forEach((r, i) => {
    let score = -i * 0.5; // IGDB's own relevance order breaks ties
    if (norm(r.name) === norm(name)) score += year && releaseYear(r) === year ? 20 : 8; // the right year outweighs every other hint
    if (platformId && r.platforms?.includes(platformId)) score += 3;
    if (r.cover) score += 2;
    if (score > bestScore) { best = r; bestScore = score; }
  });
  return best;
}

function entry(r) {
  const companies = r.involved_companies ?? [];
  const names = role => [...new Set(companies.filter(c => c[role] && c.company?.name).map(c => c.company.name))].slice(0, 2);
  const summary = r.summary?.replace(/\s+/g, ' ').trim();
  return {
    v: VERSION,
    at: today,
    id: r.id,
    base: r.version_parent ?? null, // the original game, when this is an edition of it
    name: r.name,
    url: r.url ?? null,
    year: releaseYear(r),
    cover: r.cover?.image_id ?? null,
    // The first wide, solid artwork: some are logos on a see-through background, which show blank.
    art: r.artworks?.find(a => !a.alpha_channel && a.width > a.height)?.image_id ?? r.screenshots?.[0]?.image_id ?? null,
    dev: names('developer'),
    pub: names('publisher'),
    genres: (r.genres ?? []).map(g => g.name).slice(0, 3),
    themes: (r.themes ?? []).map(t => t.name).slice(0, 4),
    critic: r.aggregated_rating ? Math.round(r.aggregated_rating) : null,
    summary: summary && summary.length > 320 ? `${summary.slice(0, 317).replace(/\s+\S*$/, '')}…` : summary ?? null,
    series: r.franchise?.name ?? r.collections?.[0]?.name ?? null,
    ttb: null,
  };
}

const out = {}, missing = [], fuzzy = [];
for (const g of games) {
  const name = String(g.name);
  if (name in out) continue;
  const igdbId = g.igdb_id != null ? Number(g.igdb_id) : null;
  const hit = cache[name];
  const fresh = hit?.v === VERSION && Date.now() - Date.parse(hit.at) < MAX_AGE;
  if (!refresh && fresh && (igdbId == null || hit.id === igdbId)) { out[name] = hit; continue; }

  const q = name.replace(/["\\]/g, ' ');
  let results = igdbId != null
    ? await query('games', `${FIELDS} where id = ${igdbId};`)
    : await query('games', `search "${q}"; ${FIELDS} limit 10;`);
  // A short title can rank below ten games that only contain it (Journey), and a name can
  // belong to games of several years (Need for Speed: Most Wanted). Then ask for that exact
  // title, best known first, and list the pick so it can be checked.
  const year = Number(/^\d{4}/.exec(String(g.released ?? ''))?.[0]) || null;
  const named = r => norm(r.name) === norm(name), dated = r => named(r) && (!year || releaseYear(r) === year);
  let exact = false;
  if (igdbId == null && !results.some(dated)) {
    const same = await query('games', `${FIELDS} where name ~ "${q}"; sort total_rating_count desc; limit 10;`);
    if (same.some(dated) || (same.length && !results.some(named))) [results, exact] = [same, true];
  }
  const r = pick(results, name, PS5, year);
  if (!r) { missing.push(name); continue; }
  out[name] = entry(r);
  if (igdbId == null && (exact || norm(r.name) !== norm(name)))
    fuzzy.push(`${name}  →  ${r.name}, ${out[name].year ?? 'unreleased'} (igdb_id ${r.id})`);
}

// Bundles: every game lists the bundles it is part of, so ask for the games that list one of ours.
const all = Object.values(out), parts = new Map(); // bundle id → the games in it
for (let i = 0; i < all.length; i += 100) {
  const ids = new Set(all.slice(i, i + 100).map(e => e.id));
  const rows = await query('games', `fields name,bundles,version_parent; where bundles = (${[...ids].join(',')}); limit 500;`);
  for (const r of rows) for (const b of r.bundles ?? []) if (ids.has(b)) parts.set(b, [...(parts.get(b) ?? []), r]);
}
for (const e of all) {
  const p = parts.get(e.id);
  if (p) e.bundle = p.map(r => ({ id: r.id, name: r.name, base: r.version_parent ?? null, ttb: null }));
  else delete e.bundle;
}

// Time to beat lives in its own endpoint; fetch it for entries that lack it and for the games in bundles, 500 ids at a time.
const needTtb = [...all.filter(e => !e.ttb?.main), ...all.flatMap(e => e.bundle ?? [])];
for (let i = 0; i < needTtb.length; i += 500) {
  const batch = needTtb.slice(i, i + 500);
  const rows = await query('game_time_to_beats', `fields game_id,hastily,normally,completely; where game_id = (${batch.map(e => e.id).join(',')}); limit 500;`);
  const byGame = new Map(rows.map(t => [t.game_id, t]));
  for (const e of batch) {
    const t = byGame.get(e.id);
    const h = s => (s ? Math.max(1, Math.round(s / 3600)) : null);
    // hastily = to the credits, normally = with some extras, completely = 100%
    e.ttb = { main: h(t?.hastily ?? t?.normally), extras: h(t?.normally), full: h(t?.completely) };
  }
}
// A bundle takes as long as all its games together, when IGDB has a time for each of them.
for (const e of all) {
  if (!e.bundle) continue;
  const sum = k => (e.bundle.every(p => p.ttb?.[k]) ? e.bundle.reduce((n, p) => n + p.ttb[k], 0) : null);
  if (sum('main')) e.ttb = { main: sum('main'), extras: sum('extras'), full: sum('full') };
}

// Remasters: IGDB lists them on the original game (`remasters`), so ask for the games that list one of ours.
const original = new Map(); // remaster id → the original game
for (let i = 0; i < all.length; i += 100) {
  const ids = all.slice(i, i + 100).map(e => e.id).join(',');
  for (const r of await query('games', `fields name,remasters; where remasters = (${ids}); limit 500;`))
    for (const m of r.remasters ?? []) original.set(m, { id: r.id, name: r.name });
}

// The Game Awards' Game of the Year winners: series → ceremonies → the category → winning entries.
const ids = list => list.map(x => x.id).join(',');
const goty = new Map(); // IGDB game id → ceremony year
const series = await query('award_series', 'fields id,name; where name = "The Game Awards"; limit 5;');
const ceremonies = series.length ? await query('award_ceremonies', `fields id,event.start_time; where award_series = (${ids(series)}); limit 100;`) : [];
const yearOf = new Map(ceremonies.map(c => [c.id, c.event?.start_time ? new Date(c.event.start_time * 1000).getUTCFullYear() : null]));
const cats = ceremonies.length ? await query('award_categories', `fields id,award_ceremony; where award_ceremony = (${ids(ceremonies)}) & name ~ "Game of the Year"; limit 100;`) : [];
const wins = cats.length ? await query('award_entries', `fields game,award_category; where award_category = (${ids(cats)}) & winner = true; limit 100;`) : [];
const catYear = new Map(cats.map(c => [c.id, yearOf.get(c.award_ceremony)]));
for (const w of wins) if (catYear.get(w.award_category)) goty.set(w.game, catYear.get(w.award_category));
for (const e of all) {
  delete e.goty; delete e.gotyGame;
  const y = goty.get(e.id) ?? goty.get(e.base);
  if (y) { e.goty = y; continue; }
  // A remaster wins through the game it remasters, which is then named.
  const o = original.get(e.id);
  if (o && goty.get(o.id)) { e.goty = goty.get(o.id); e.gotyGame = o.name; continue; }
  // A bundle wins through any of its games.
  const won = (e.bundle ?? []).find(p => goty.get(p.id) ?? goty.get(p.base));
  if (won) { e.goty = goty.get(won.id) ?? goty.get(won.base); e.gotyGame = won.name; }
}

await mkdir(new URL('data/', ROOT), { recursive: true });
await writeFile(OUT, `${JSON.stringify(out, null, 2)}\n`);

console.log(`${Object.keys(out).length} of ${new Set(games.map(g => String(g.name))).size} games found on IGDB.`);
if (fuzzy.length) console.log(`\nCheck these matches (set igdb_id in games.yaml if one is wrong):\n  ${fuzzy.join('\n  ')}`);
if (missing.length) console.log(`\nNot found:\n  ${missing.join('\n  ')}`);
const bundles = Object.entries(out).filter(([, e]) => e.bundle).map(([n, e]) => `${n}: ${e.bundle.map(p => p.name).join(', ')}`);
console.log(`\nBundles: ${bundles.length ? `\n  ${bundles.join('\n  ')}` : 'none'}`);
const bare = Object.entries(out).filter(([, e]) => !e.cover).map(([n]) => n);
if (bare.length) console.log(`\nNo cover of their own on IGDB, so they show generated art (set igdb_id if the wrong edition was picked):\n  ${bare.join('\n  ')}`);
const mine = Object.entries(out).filter(([, e]) => e.goty).map(([n, e]) => `${e.goty} ${n}${e.gotyGame ? ` (${e.gotyGame})` : ''}`).sort();
console.log(`\nGame of the Year winners on IGDB: ${goty.size} (${[...new Set(goty.values())].sort().join(', ') || 'none'}).`);
console.log(`In your list: ${mine.length ? `\n  ${mine.join('\n  ')}` : 'none'}`);
