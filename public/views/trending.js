/**
 * Discover, Trending and Country. Both pages are views of the same charts and
 * the same build: Trending shows the TMDB films and shows, Country shows
 * Billboard's top 40 country albums and, with Singles ticked, the top 40
 * singles. One page config per view keeps the two from drifting apart.
 */

import { fold, plural, formatDate, relativeDays, filterCatalogue, daysSince } from '../feed.js';
import { $, banner, el } from '../lib/dom.js';
import { api, poller, post } from '../lib/api.js';
import { renderJobProgress } from '../lib/progress.js';
import { loadPref, savePref, state } from '../lib/state.js';
import {
  addToWatchlistButton,
  artwork,
  confirmingButton,
  gridPlayer,
  linkButton,
  releaseArtwork,
  wireChips,
} from '../components.js';

/**
 * Each page: the element id prefix, which charts it shows and in what order,
 * what its build button rebuilds, and how stale its charts may get before the
 * notice says so (films and shows are weekly, the country charts daily).
 */
const PAGES = {
  trending: {
    prefix: 'tr',
    kinds: ['movie', 'show'],
    button: '#trending-btn',
    buttonLabel: 'Build trending',
    staleDays: 7,
    filters: () => state.trFilters,
  },
  country: {
    prefix: 'co',
    kinds: ['album', 'song'],
    button: '#country-btn',
    buttonLabel: 'Rebuild charts',
    staleDays: 1,
    filters: () => state.coFilters,
  },
};

const KIND_LABEL = {
  movie: 'Films',
  show: 'Shows',
  album: 'Country top 40 albums',
  song: 'Country top 40 singles',
};

const isVideoKind = (kind) => kind === 'movie' || kind === 'show';

export async function loadTrending() {
  try {
    const r = await api('/api/trending');
    state.trending = r.items;
    state.trendingBuiltAt = r.built_at;
    state.trendingHasKey = r.has_tmdb_key;
    state.trendingBuilding = Boolean(r.building);
    // The server can start a build by itself, on start-up or when this tab is
    // opened, so a build already under way is followed here too.
    if (state.trendingBuilding) trendingPoll.start();
    renderAll();
  } catch (err) {
    banner(err.message);
  }
}

function renderAll() {
  for (const page of Object.values(PAGES)) renderPage(page);
}

/** Days since the oldest of a page's charts was built, or null when none has been. */
function chartAge(page) {
  const ages = page.kinds
    .map((kind) => daysSince(state.trendingBuiltAt?.[kind]))
    .filter((n) => n !== null);
  return ages.length ? Math.max(...ages) : null;
}

/**
 * The notice above a page's charts. The small "built 18 days ago" beside each
 * heading was too easy to miss, so an old chart says so in a line of its own
 * with the button to fix it. A build under way shows in its own strip instead.
 */
function renderNotice(page) {
  const notice = $(`#${page.prefix}-notice`);
  const age = chartAge(page);
  const shown = state.trending.some((t) => page.kinds.includes(t.kind));
  if (state.trendingBuilding || !shown || age === null || age <= page.staleDays) {
    notice.hidden = true;
    notice.replaceChildren();
    return;
  }
  notice.replaceChildren(
    el('span', {}, `These charts are ${plural(age, 'day')} old.`),
    el(
      'button',
      { type: 'button', class: 'btn btn-tiny', onclick: (e) => startBuild(page, e.currentTarget) },
      'Rebuild',
    ),
  );
  notice.hidden = false;
}

/**
 * The advice line under "Nothing matches". Pulled out of the render function
 * because nesting a third condition into the inline ternary is exactly how
 * the catalogue-already-ticked case slipped through twice.
 */
function matchHint(f) {
  if (f.kinds && f.kinds.size === 0) return 'Turn at least one type back on.';
  if (f.held !== 'all') return 'Try a different search, or set the Plex filter back to In Plex or not.';
  if (f.catalogue) return 'Try a different search.';
  return 'Try a different search, or tick Catalogue to include older records.';
}

/** Which of the page's charts are switched on. Singles start hidden. */
function kindShown(page, kind) {
  const f = page.filters();
  if (kind === 'song') return f.singles;
  return f.kinds ? f.kinds.has(kind) : true;
}

function emptyText(page) {
  if (page === PAGES.country) return 'Press Rebuild charts. It takes a minute or two the first time.';
  return state.trendingHasKey
    ? 'Press Build trending. It takes a minute or so the first time.'
    : 'Films and shows need a free TMDB key in Settings.';
}

function renderPage(page) {
  const f = page.filters();
  const q = fold(f.q).trim();
  const mine = state.trending.filter((t) => page.kinds.includes(t.kind));
  // Counted against the charts switched on, so hidden singles do not swell the total.
  const shown = mine.filter((t) => kindShown(page, t.kind));
  const rows = filterCatalogue(
    shown
      .filter((t) => !q || fold(t.title).includes(q) || fold(t.subtitle).includes(q))
      // "Not in Plex" keeps rows that could not be checked as well, since
      // nothing says they are held and this filter is for finding what to get.
      .filter((t) => f.held === 'all' || (f.held === 'held') === t.in_library),
    f.catalogue,
  );

  $(`#${page.prefix}-summary`).textContent = shown.length ? `${rows.length} of ${plural(shown.length, 'item')}` : '';

  renderNotice(page);
  const list = $(`#${page.prefix}-list`);
  releaseArtwork(list);
  list.replaceChildren();

  if (rows.length === 0) {
    list.append(
      el(
        'div',
        { class: 'empty' },
        el('strong', {}, mine.length ? 'Nothing matches' : 'Nothing built yet'),
        mine.length ? matchHint(f) : emptyText(page),
      ),
    );
    return;
  }

  // One run of posters per chart, under its own heading. Without this the
  // charts read as one flat list, so a row numbered 1 appears twice with
  // nothing saying which chart it belongs to.
  for (const kind of page.kinds) {
    const group = rows.filter((t) => t.kind === kind);
    if (group.length === 0) continue;
    list.append(headingRow(kind, group.length));
    for (const t of group) list.append(chartCard(t));
  }
}

/**
 * The heading above one chart's run of posters. Built per kind rather than
 * once for the page: after a partial rebuild one chart can be a lot older
 * than the other, and labelling a stale chart with today's date is the
 * single worst outcome this feature can produce.
 */
function headingRow(kind, count) {
  const built = state.trendingBuiltAt?.[kind];
  const relative = built ? `built ${relativeDays(built)}` : null;
  return el(
    'div',
    { class: 'day-head' },
    el('span', { class: 'day-name' }, KIND_LABEL[kind] ?? kind),
    el('span', { class: 'muted small' }, [relative, plural(count, 'item')].filter(Boolean).join(' · ')),
  );
}

/**
 * One chart entry as a poster: the rank over the corner, the title and who or
 * what it is under it, a status chip, and the actions in a row beneath. The
 * actions are ordinary buttons and links in reading order, so the keyboard
 * reaches each one without any hovering.
 */
function chartCard(t) {
  const card = el('article', { class: 'poster-card' });
  const isVideo = isVideoKind(t.kind);
  // Artwork always goes through the /thumb proxy, the same as every other
  // card, so the page never contacts Billboard or TMDB directly.
  const art = artwork(t.thumb ? `/thumb?url=${encodeURIComponent(t.thumb)}` : null, t.title, isVideo);

  card.append(
    el(
      'div',
      { class: `poster-art${isVideo ? '' : ' is-square'}` },
      art,
      // The rank is the chart position, not the row's position in this list,
      // so it keeps counting from the real chart even when catalogue rows are
      // filtered out and the visible numbers skip.
      el('span', { class: 'rank', 'aria-hidden': 'true' }, String(t.rank)),
    ),
    el(
      'div',
      { class: 'poster-body' },
      el(
        'p',
        { class: 'poster-title', title: t.title },
        el('span', { class: 'sr-only' }, `Number ${t.rank}: `),
        t.title,
      ),
      el('p', { class: 'poster-meta' }, [t.subtitle, chartDate(t)].filter(Boolean).join(' · ')),
      el('div', { class: 'card-meta' }, heldTag(t), trackedTag(t)),
      el(
        'div',
        { class: 'poster-actions' },
        el(
          'button',
          {
            type: 'button',
            class: 'btn btn-tiny',
            onclick: () =>
              gridPlayer(
                {
                  // 'single' here only tells the YouTube lookup to search for
                  // music rather than a trailer.
                  kind: isVideo ? t.kind : 'single',
                  title: t.title,
                  subtitle: t.subtitle,
                },
                card,
              ),
          },
          isVideo ? 'Trailer' : 'Play',
        ),
        linkButton(t.link, 'Details'),
        chartAction(t),
        confirmingButton(
          'Not for me',
          'Hide, sure?',
          async () => {
            await post('/api/trending/hide', { kind: t.kind, id: t.id, hidden: true });
            loadTrending();
          },
          'Hiding…',
        ),
      ),
    ),
  );
  return card;
}

/**
 * Billboard gives no release date, so a country row carries the week it
 * first charted instead, and says so rather than passing it off as a release.
 */
function chartDate(t) {
  if (!t.release_date) return null;
  const when = formatDate(t.release_date);
  return isVideoKind(t.kind) ? when : `charting since ${when}`;
}

/**
 * "Not in Plex" only when the row could actually be checked: a film or show
 * needs a resolved Plex GUID, an album a resolved artist. Without one, a
 * missing tick means "don't know", and labelling that as not held would be a
 * guess. A single is never checked, since the library is read album by album.
 */
function heldTag(t) {
  if (t.in_library) return el('span', { class: 'tag held' }, '✓ In Plex');
  if (t.kind === 'song') return null;
  const checked = isVideoKind(t.kind) ? t.guid : t.mbid;
  return checked ? el('span', { class: 'tag not-held' }, 'Not in Plex') : null;
}

/** On watchlist, or Watched for music, once followed. */
function trackedTag(t) {
  if (!t.tracked) return null;
  return el('span', { class: 'tag held' }, isVideoKind(t.kind) ? '✓ On watchlist' : '✓ Watched');
}

/**
 * A film or show goes onto the real Plex watchlist. Music has no Plex
 * equivalent, so the action is to watch the artist, as Suggestions does.
 */
function chartAction(t) {
  const isVideo = isVideoKind(t.kind);
  // Already followed: the chip says so, and there is nothing left to press.
  if (t.tracked) return null;
  // With no resolved Plex key or MusicBrainz id there is nothing to add, so
  // offer no button rather than one that would fail.
  if (isVideo && !t.rating_key) return null;
  if (!isVideo && !t.mbid) return null;

  return addToWatchlistButton({
    label: isVideo ? 'Add to watchlist' : 'Watch artist',
    payload: {
      kind: isVideo ? t.kind : 'artist',
      id: isVideo ? t.rating_key : t.mbid,
      title: isVideo ? t.title : t.subtitle,
    },
    onAdded: () => {
      // The charts repeat artists heavily, across both country charts too,
      // so marking only the clicked row would leave every other occurrence
      // still offering the button.
      for (const other of state.trending) {
        if (isVideo ? other.rating_key === t.rating_key : other.mbid === t.mbid) {
          other.tracked = true;
        }
      }
      renderAll();
    },
  });
}

/* ------------------------------------------------------------- filters */

for (const page of Object.values(PAGES)) {
  const f = page.filters();
  $(`#${page.prefix}-filter`).addEventListener('input', (e) => {
    f.q = e.target.value;
    renderPage(page);
  });
  $(`#${page.prefix}-held`).addEventListener('change', (e) => {
    f.held = e.target.value;
    renderPage(page);
  });
  $(`#${page.prefix}-catalogue`).addEventListener('change', (e) => {
    f.catalogue = e.target.checked;
    renderPage(page);
  });
  $(page.button).addEventListener('click', (e) => startBuild(page, e.currentTarget));
}

wireChips('#tr-chips', 'tr', () => state.trFilters.kinds, () => renderPage(PAGES.trending));

// Remembered between visits, like the Artists filter.
state.coFilters.singles = loadPref('co-singles', false, [true, false]);
$('#co-singles').checked = state.coFilters.singles;
$('#co-singles').addEventListener('change', (e) => {
  state.coFilters.singles = e.target.checked;
  savePref('co-singles', e.target.checked);
  renderPage(PAGES.country);
});

/* --------------------------------------------------------------- build */

/**
 * Starts a rebuild of a page's charts, from its button or its notice. The
 * server may already be building by itself and answers with an error saying
 * so. That is not a failure, so the page simply follows the build under way.
 */
async function startBuild(page, btn) {
  btn.disabled = true;
  try {
    await post('/api/trending/build', { kinds: page.kinds });
  } catch (err) {
    if (!/already/i.test(err.message)) {
      banner(err.message);
      btn.disabled = false;
      return;
    }
  }
  state.trendingBuilding = true;
  renderAll();
  trendingPoll.start();
}

/** Kept between polls for the time-left estimate, one per strip. */
const clocks = { tr: {}, co: {} };

/** Both pages show the one build, since either can start it. */
function showBuild(p) {
  for (const page of Object.values(PAGES)) {
    const btn = $(page.button);
    btn.disabled = Boolean(p?.running);
    btn.textContent = p?.running ? 'Building…' : page.buttonLabel;
    renderJobProgress($(`#${page.prefix}-progress`), p, clocks[page.prefix]);
  }
}

async function pollTrending() {
  try {
    const p = await api('/api/trending/progress');
    const { running, message, ok } = p;
    showBuild(p);
    if (state.trendingBuilding !== running) {
      state.trendingBuilding = running;
      renderAll();
    }
    // banner(), not the summary line: loadTrending() below re-renders the
    // summary straight after this, which would overwrite it in milliseconds
    // and the finished message (in particular which chart failed and is
    // showing stale data) would never actually be read. While running, the
    // strip above the list carries the detail instead.
    if (!running && message) banner(message, ok === false ? undefined : 'ok');
    if (!running) loadTrending();
    return running;
  } catch {
    state.trendingBuilding = false;
    showBuild(null);
    renderAll();
    return false;
  }
}

export const trendingPoll = poller(pollTrending, 1500);
