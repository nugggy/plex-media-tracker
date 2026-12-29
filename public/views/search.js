/**
 * Discover, Search.
 */

import { KIND_TAG, plural } from '../feed.js';
import { $, $$, el } from '../lib/dom.js';
import { api, latest } from '../lib/api.js';
import { state } from '../lib/state.js';
import {
  addToWatchlistButton,
  artwork,
  releaseArtwork,
  togglePlayer,
  wireChips,
} from '../components.js';

/* ---------------------------------------------------------------- search */

async function runSearch() {
  state.searchPerson = null;
  const q = $('#search-box').value.trim();
  if (q.length < 2) {
    // Anything still on its way is for an older question.
    latest('search');
    state.searchBusy = false;
    state.searchHits = [];
    state.searchNotes = ['Type at least two characters.'];
    renderSearch();
    return;
  }
  if (state.searchKinds.size === 0) {
    latest('search');
    state.searchBusy = false;
    state.searchHits = [];
    state.searchNotes = ['Turn on at least one of Films, Shows, Artists or People.'];
    renderSearch();
    return;
  }
  // A second search sent before the first answers must not be overwritten by it.
  const current = latest('search');
  state.searchBusy = true;
  renderSearch();
  try {
    const kinds = [...state.searchKinds].join(',');
    const r = await api(`/api/search?q=${encodeURIComponent(q)}&kinds=${kinds}`);
    if (!current()) return;
    state.searchHits = r.hits;
    state.searchNotes = r.notes;
  } catch (err) {
    if (!current()) return;
    state.searchHits = [];
    state.searchNotes = [err.message];
  }
  state.searchBusy = false;
  renderSearch();
}

export function renderSearch() {
  if (state.searchPerson) {
    renderPerson();
    return;
  }
  const list = $('#search-results');
  $('#search-summary').textContent = state.searchBusy
    ? 'Searching…'
    : state.searchHits.length
      ? plural(state.searchHits.length, 'result')
      : '';

  releaseArtwork(list);
  list.replaceChildren();
  for (const note of state.searchNotes) list.append(el('div', { class: 'banner' }, note));
  if (state.searchBusy) return;

  if (state.searchHits.length === 0 && state.searchNotes.length === 0) {
    list.append(
      el(
        'div',
        { class: 'empty' },
        el('strong', {}, 'Nothing searched yet'),
        'Look up a film, show, artist or actor, then add it without leaving the app.',
      ),
    );
    return;
  }
  for (const hit of state.searchHits) list.append(searchCard(hit));
}

/* ---------------------------------------------------------------- people */

/**
 * A person's films and shows take the place of the results until Back is
 * pressed or another search is run. The results themselves are kept, so Back
 * returns to them without asking again.
 */
async function openPerson(hit) {
  const current = latest('search');
  state.searchPerson = { id: hit.id, name: hit.title, busy: true, credits: [], error: null };
  renderSearch();
  try {
    const r = await api(`/api/search/person?id=${encodeURIComponent(hit.id)}`);
    if (!current()) return;
    state.searchPerson.name = r.name || hit.title;
    state.searchPerson.credits = r.credits.map(creditHit);
  } catch (err) {
    if (!current()) return;
    state.searchPerson.error = err.message;
  }
  state.searchPerson.busy = false;
  renderSearch();
}

function closePerson() {
  latest('search');
  state.searchPerson = null;
  renderSearch();
}

/** Credits narrowed by the Films and Shows chips. With both off, nothing is hidden. */
function visibleCredits(credits) {
  const kinds = state.searchKinds;
  if (!kinds.has('movie') && !kinds.has('show')) return credits;
  return credits.filter((c) => kinds.has(c.kind));
}

/** A credit, shaped like a search hit. Its Plex key is found when it is first needed. */
function creditHit(c) {
  const what = c.kind === 'movie' ? 'Film' : 'Show';
  const episodes = c.episodes ? `, ${plural(c.episodes, 'episode')}` : '';
  return {
    ...c,
    id: null,
    subtitle: c.role ? `as ${c.role}${episodes}` : `${what}${episodes}`,
  };
}

function renderPerson() {
  const p = state.searchPerson;
  const list = $('#search-results');
  const shown = visibleCredits(p.credits);
  $('#search-summary').textContent = p.busy
    ? `Finding films and shows with ${p.name}…`
    : `${p.name}, ${shown.length} ${shown.length === 1 ? 'film or show' : 'films and shows'}`;

  releaseArtwork(list);
  list.replaceChildren(
    el(
      'div',
      { class: 'card-actions' },
      el('button', { class: 'btn btn-tiny', onclick: closePerson }, '← Back to results'),
    ),
  );
  if (p.error) list.append(el('div', { class: 'banner' }, p.error));
  if (p.busy || p.error) return;

  if (shown.length === 0) {
    list.append(
      el(
        'div',
        { class: 'empty' },
        el('strong', {}, 'Nothing listed'),
        p.credits.length
          ? 'Turn Films or Shows back on to see the rest.'
          : `TMDB lists no films or shows for ${p.name}.`,
      ),
    );
    return;
  }
  for (const hit of shown) list.append(searchCard(hit));
}

/**
 * The Discover key for a credit from a person's page. Asked for once, then
 * kept on the hit, so Details and Add do not both go looking.
 */
async function ensureKey(hit) {
  if (hit.id) return hit.id;
  const params = new URLSearchParams({ kind: hit.kind, title: hit.title });
  if (hit.year) params.set('year', String(hit.year));
  const r = await api(`/api/search/match?${params}`);
  hit.id = r.id;
  return r.id;
}

/**
 * Synopsis and cast, fetched only when asked for and folded back into the card,
 * exactly as the trailer player is. Opening one closes any other.
 */
async function toggleDetails(hit, card) {
  const existing = card.querySelector('.details');
  if (existing) {
    existing.remove();
    return;
  }
  $$('.details').forEach((d) => d.remove());

  const holder = el('div', { class: 'details' }, el('div', { class: 'muted small' }, 'Looking it up…'));
  card.append(holder);

  try {
    const params = new URLSearchParams({ kind: hit.kind, id: await ensureKey(hit) });
    const d = await api(`/api/search/details?${params}`);
    holder.replaceChildren(...detailBody(d));
  } catch (err) {
    holder.replaceChildren(el('div', { class: 'muted small' }, err.message));
  }
}

/** The facts worth reading, in the order you would want to read them. */
function detailBody(d) {
  const facts = [
    d.runtime_minutes ? `${d.runtime_minutes} min` : null,
    d.content_rating || null,
    d.rating ? `${d.rating.toFixed(1)} / 10` : null,
    d.genres.length ? d.genres.join(', ') : null,
    d.studio || null,
  ].filter(Boolean);

  return [
    d.tagline ? el('p', { class: 'detail-tagline' }, d.tagline) : null,
    el('p', { class: 'detail-summary' }, d.summary || 'No synopsis available.'),
    facts.length ? el('p', { class: 'muted small' }, facts.join(' · ')) : null,
    d.directors.length
      ? el(
          'p',
          { class: 'small' },
          el('span', { class: 'muted' }, d.directors.length > 1 ? 'Directors: ' : 'Director: '),
          d.directors.join(', '),
        )
      : null,
    d.cast.length
      ? el(
          'div',
          { class: 'detail-cast' },
          ...d.cast.map((c) =>
            el(
              'span',
              { class: 'detail-actor' },
              c.name,
              c.role ? el('span', { class: 'muted' }, ` as ${c.role}`) : null,
            ),
          ),
        )
      : null,
    d.note ? el('p', { class: 'muted small' }, d.note) : null,
  ].filter(Boolean);
}

/** People and their credits carry TMDB pictures; everything else is a Discover path. */
function thumbSrc(thumb) {
  return thumb.startsWith('https://image.tmdb.org/')
    ? `/thumb?url=${encodeURIComponent(thumb)}`
    : `/thumb?t=${encodeURIComponent(thumb)}`;
}

function personCard(hit) {
  const card = el('article', { class: 'card' });
  card.append(
    hit.thumb
      ? artwork(thumbSrc(hit.thumb), hit.title)
      : el('div', { class: 'art art-fallback' }, (hit.title || '?').charAt(0).toUpperCase()),
    el(
      'div',
      {},
      el('p', { class: 'card-title' }, hit.title),
      el('p', { class: 'card-artist' }, hit.subtitle),
      el('div', { class: 'card-meta' }, el('span', { class: 'tag' }, 'person')),
    ),
    el(
      'div',
      { class: 'card-actions' },
      el(
        'button',
        { class: 'btn btn-tiny btn-primary', onclick: () => openPerson(hit) },
        'Films and shows',
      ),
    ),
  );
  return card;
}

function searchCard(hit) {
  if (hit.kind === 'person') return personCard(hit);
  const card = el('article', { class: 'card' });
  const thumb = hit.thumb
    ? artwork(thumbSrc(hit.thumb), hit.title)
    : el('div', { class: 'art art-fallback' }, (hit.title || '?').charAt(0).toUpperCase());

  const action = hit.tracked
    ? el(
        'span',
        { class: 'tag held' },
        hit.kind === 'artist' ? '✓ Watched' : '✓ On watchlist',
      )
    : addToWatchlistButton({
        label: hit.kind === 'artist' ? 'Watch artist' : 'Add to watchlist',
        payload: async () => ({ kind: hit.kind, id: await ensureKey(hit), title: hit.title }),
        onAdded: () => {
          hit.tracked = true;
          renderSearch();
        },
      });

  card.append(
    thumb,
    el(
      'div',
      {},
      el('p', { class: 'card-title' }, hit.title),
      el('p', { class: 'card-artist' }, hit.subtitle),
      el(
        'div',
        { class: 'card-meta' },
        el('span', { class: 'tag' }, KIND_TAG[hit.kind] ?? hit.kind),
        hit.year ? el('span', {}, String(hit.year)) : null,
        hit.in_library ? el('span', { class: 'tag held' }, '✓ In Plex') : null,
      ),
    ),
    el(
      'div',
      { class: 'card-actions' },
      el(
        'button',
        {
          class: 'btn btn-tiny',
          onclick: () =>
            togglePlayer(
              {
                kind: hit.kind === 'artist' ? 'single' : hit.kind,
                title: hit.title,
                subtitle: hit.kind === 'artist' ? hit.title : '',
                year: hit.year,
              },
              card,
            ),
        },
        hit.kind === 'artist' ? 'Play' : 'Trailer',
      ),
      hit.kind === 'artist'
        ? null
        : el(
            'button',
            { class: 'btn btn-tiny', onclick: () => toggleDetails(hit, card) },
            'Details',
          ),
      action,
    ),
  );
  return card;
}

$('#search-go').addEventListener('click', runSearch);
$('#search-box').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') runSearch();
});

// On a person's page the Films and Shows chips narrow their credits straight away.
wireChips('#search-chips', 'sk', () => state.searchKinds, () => {
  if (state.searchPerson) renderSearch();
});
