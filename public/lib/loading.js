/**
 * The loading bar along the top of the page. Every request the page makes
 * through api() is tracked here, and anything that takes longer than a blink
 * shows a bar and roughly how long is left.
 *
 * The estimate comes from how long the same request took the last few times
 * on this device, kept in browser storage. The first time a request is made
 * there is no history, so a couple of seconds is assumed. Polls the page
 * makes on its own in the background (the sync strip, a build's progress,
 * the Dashboard's now-playing) are left out, since nobody is waiting on them.
 */

import { shortDuration } from './progress.js';

/** Background polls, by path. Nobody is waiting on these. */
const QUIET = [/^\/api\/state$/, /\/progress$/, /^\/api\/dash\/sessions$/, /^\/api\/auth\//];

/** What each request is doing, in words. Anything not listed is "Loading" or "Saving". */
const LABELS = {
  'GET /api/releases': 'Loading releases',
  'GET /api/artists': 'Loading artists',
  'GET /api/watchlist': 'Loading your watchlist',
  'GET /api/watchlist/gaps': 'Finding missing episodes',
  'GET /api/library': 'Reading your library',
  'GET /api/dash/library': 'Loading library numbers',
  'GET /api/dash/history': 'Loading what was watched',
  'GET /api/search': 'Searching',
  'GET /api/search/details': 'Looking it up',
  'GET /api/search/person': 'Finding their films and shows',
  'GET /api/search/match': 'Finding it on Plex',
  'GET /api/youtube': 'Finding it on YouTube',
  'GET /api/suggestions': 'Loading suggestions',
  'GET /api/trending': 'Loading the charts',
  'GET /api/friends': 'Loading your friends',
  'GET /api/friends/watchlist': "Reading friends' watchlists from plex.tv",
  'GET /api/lyrics/tracks': 'Reading tracks from Plex',
  'GET /api/lyrics/summary': 'Counting lyrics',
  'GET /api/lyrics/one': 'Loading the lyric',
  'GET /api/settings': 'Loading settings',
  'POST /api/settings': 'Saving settings',
  'POST /api/plex/servers': 'Asking plex.tv for your servers',
  'POST /api/plex/test': 'Testing the connection',
  'POST /api/watchlist/test': 'Checking the watchlist',
  'POST /api/search/add': 'Adding',
  'POST /api/friends/refresh': 'Refreshing',
};

/** Assumed for a request never timed on this device. */
const FIRST_GUESS_MS = 2000;
/** Shorter than this and the bar never shows, so quick answers do not flicker. */
const SHOW_AFTER_MS = 250;
const STORE_PREFIX = 'pmt.load.';

const inflight = new Map();
let nextId = 0;
let timer = null;

/**
 * How a request is timed: its method, path and the names (not values) of its
 * query, so reading the whole library and reading one artist are timed apart.
 */
function timingKey(method, url) {
  const names = [...new Set(url.searchParams.keys())].sort().join(',');
  return `${method} ${url.pathname}${names ? `?${names}` : ''}`;
}

function remembered(key) {
  try {
    const ms = Number(window.localStorage.getItem(STORE_PREFIX + key));
    return ms > 0 ? ms : null;
  } catch {
    return null;
  }
}

/** Kept as a running average, so one slow answer does not throw every estimate after it. */
function remember(key, ms) {
  const before = remembered(key);
  const next = before ? Math.round(before * 0.6 + ms * 0.4) : Math.round(ms);
  try {
    window.localStorage.setItem(STORE_PREFIX + key, String(next));
  } catch {
    // Not kept, which only means the next estimate is a guess.
  }
}

/**
 * Wraps one request. Returns what the request returns; the bar follows it
 * while it is out.
 */
export async function track(method, url, run) {
  const parsed = new URL(url, window.location.href);
  const path = parsed.pathname;
  if (QUIET.some((re) => re.test(path))) return run();
  const key = timingKey(method, parsed);
  const id = (nextId += 1);
  const label = LABELS[`${method} ${path}`] ?? (method === 'GET' ? 'Loading' : 'Saving');
  inflight.set(id, { label, started: Date.now(), expected: remembered(key) ?? FIRST_GUESS_MS });
  schedule();
  const started = Date.now();
  try {
    const result = await run();
    remember(key, Date.now() - started);
    return result;
  } finally {
    inflight.delete(id);
    draw();
  }
}

function schedule() {
  if (timer) return;
  timer = setInterval(draw, 200);
  setTimeout(draw, SHOW_AFTER_MS);
}

function draw() {
  const bar = document.getElementById('loadbar');
  if (!bar) return;
  const now = Date.now();
  const showing = [...inflight.values()].filter((r) => now - r.started >= SHOW_AFTER_MS);
  if (showing.length === 0) {
    bar.hidden = true;
    if (inflight.size === 0) {
      clearInterval(timer);
      timer = null;
    }
    return;
  }

  // The one with the most left decides the bar.
  let worst = null;
  for (const r of showing) {
    const left = r.expected - (now - r.started);
    if (!worst || left > worst.left) worst = { ...r, left };
  }
  const elapsed = now - worst.started;
  const share = Math.min(0.95, elapsed / worst.expected);
  const more = showing.length > 1 ? ` and ${showing.length - 1} more` : '';
  const when =
    worst.left > 500
      ? `about ${shortDuration(worst.left / 1000)} left`
      : elapsed > worst.expected * 1.5
        ? `taking longer than usual, ${shortDuration(elapsed / 1000)} so far`
        : 'nearly there';

  bar.querySelector('.loadbar-fill').style.width = `${Math.round(share * 100)}%`;
  bar.querySelector('.loadbar-text').textContent = `${worst.label}${more}, ${when}`;
  bar.hidden = false;
}
