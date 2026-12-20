/**
 * The scan and refresh buttons, the progress bar and the banner that
 * reports how a sync went. refreshState polls the server and redraws the
 * counts on the tabs.
 */

import { $, banner, el } from '../lib/dom.js';
import { api, post } from '../lib/api.js';
import { state } from '../lib/state.js';
import { fraction, timeLeftText } from '../lib/progress.js';
import { loadArtists } from './artists.js';
import { showVersion } from './changelog.js';
import { loadFriends } from './friends.js';
import { loadLibrary } from './library.js';
import { loadReleases, prefetchFeed, updateFeedBadges } from './releases.js';
import { loadSuggestions } from './suggestions.js';
import { loadWatchlist } from './watchlist.js';
import { setBadge } from '../components.js';

/**
 * Each tab refreshes only what it shows. The full Check for updates is still
 * there for the slow parts: episode schedules and MusicBrainz.
 */
const REFRESH_LABELS = {
  releases: 'Refresh',
  watchlist: 'Refresh watchlist',
  library: 'Re-read my library',
  music: 'Check artists',
};

export function wireRefreshButtons(root = document) {
  for (const btn of root.querySelectorAll('[data-refresh]')) {
    if (btn.dataset.wired) continue;
    btn.dataset.wired = '1';
    btn.addEventListener('click', async () => {
      const job = btn.dataset.refresh;
      banner('');
      try {
        await post('/api/refresh', { job });
        refreshState();
      } catch (err) {
        banner(err.message);
      }
    });
  }
}

/* ------------------------------------------------------------------ scan */

$('#scan-btn').addEventListener('click', async () => {
  banner('');
  try {
    await post('/api/scan/start');
    refreshState();
  } catch (err) {
    banner(err.message);
  }
});

$('#stop-btn').addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await post('/api/scan/stop');
    refreshState();
  } catch (err) {
    banner(err.message);
  } finally {
    btn.disabled = false;
  }
});

/**
 * A full check runs the quick refresh alongside the MusicBrainz work, so the
 * phase names the MusicBrainz step and the quick refresh has its own line.
 */
const PHASE_TEXT = {
  refresh: 'Refreshing your Plex library, watchlist, episodes and film dates',
  watchlist: 'Syncing your Plex watchlist',
  plex: 'Reading your music library',
  identify: 'Identifying artists in MusicBrainz',
  releases: 'Checking artists for new records',
};

export async function refreshState() {
  try {
    const { configured, counts, progress, scans, machine_id, restart_needed, music_problem, version } =
      await api('/api/state');
    state.machineId = machine_id ?? null;
    showVersion(version);

    updateFeedBadges(counts);
    // Artists counts the active ones, which is what the Artists list opens on.
    const activeArtists = counts.artists_active ?? counts.artists ?? 0;
    setBadge('artists', activeArtists, `${activeArtists} active ${activeArtists === 1 ? 'artist' : 'artists'}, not muted`);
    const listed = counts.watchlist ?? 0;
    setBadge('watchlist', listed, `${listed} on your Plex watchlist`);

    const running = progress.running;
    $('#scan-btn').disabled = running || !configured;
    // Only the label changes: the button also holds an icon, shown alone on a phone.
    $('#scan-label').textContent = running ? 'Checking…' : 'Check for updates';
    for (const btn of document.querySelectorAll('[data-refresh]')) {
      btn.disabled = running || !configured;
      btn.textContent = running ? 'Working…' : REFRESH_LABELS[btn.dataset.refresh] ?? 'Refresh';
    }
    $('#stop-btn').hidden = !running;
    $('#progress').hidden = !running;

    if (running) {
      $('#progress-message').textContent = PHASE_TEXT[progress.phase] || progress.message;
      $('#progress-count').textContent = progress.total
        ? `${progress.done} of ${progress.total}`
        : '';
      $('#progress-fill').style.width = `${Math.round(fraction(progress) * 100)}%`;
      $('#progress-current').textContent = progress.current;
      // The artist check is most of a full scan's time, so its own pace is the better guide.
      $('#progress-eta').textContent = timeLeftText(progress, state.step, {
        paceWins: progress.phase === 'releases',
      });
      const alongside = progress.alongside ?? '';
      $('#progress-alongside').textContent = alongside ? `Alongside: ${alongside}` : '';
      $('#progress-alongside').hidden = !alongside;
    } else {
      state.step = {};
    }

    // The standing problems are repeated on every poll, since they hold until
    // fixed. A finished sync is reported once per run: this poll repeats
    // every fifteen seconds, and repeating the result would write over
    // whatever else the banner has said since, an error included.
    const standing = restart_needed
      ? 'The app has been updated. Close its window and open it again to finish, or new buttons will not work.'
      : !configured
        ? 'Plex is not set up yet. Open Settings and add your server URL and token.'
        : !running && music_problem
          ? `The last music check failed, so new albums are not being found. ${music_problem}`
          : null;
    if (standing) {
      banner(standing);
    } else if ($('#banner').textContent === state.standingBanner && !$('#banner').hidden) {
      // Fixed since the last poll, so the warning goes.
      banner('');
    }
    state.standingBanner = standing;

    const finished = !running && progress.finishedAt && progress.finishedAt !== state.shownFinishedAt;
    if (!standing && finished) {
      if (['failed', 'stopped'].includes(progress.phase)) {
        banner(progress.reason || progress.message);
      } else if (progress.phase === 'done') {
        banner('Sync successful.', 'ok');
      }
    }
    if (!running) state.shownFinishedAt = progress.finishedAt ?? null;

    if (!running && state.wasRunning) {
      if (state.tab === 'out' || state.tab === 'upcoming') loadReleases();
      // The badges count from the feeds, so both are read again after a sync.
      for (const view of ['out', 'upcoming']) if (state.tab !== view) prefetchFeed(view);
      if (state.tab === 'artists') loadArtists();
      if (state.tab === 'watchlist') loadWatchlist();
      if (state.tab === 'suggestions') loadSuggestions();
      // Friends' lists are marked against your library and watchlist, which a
      // Refresh there has just re-read.
      if (state.tab === 'friends') loadFriends();
      if (['missing', 'duplicates', 'upgrades'].includes(state.tab)) loadLibrary();
    }
    state.wasRunning = running;

    renderHistory(scans);
    scheduleNextPoll(running);
  } catch (err) {
    banner(err.message);
    scheduleNextPoll(false);
  }
}

function scheduleNextPoll(running) {
  clearTimeout(state.pollTimer);
  state.pollTimer = setTimeout(refreshState, running ? 1500 : 15000);
}

function renderHistory(scans) {
  const node = $('#scan-history');
  if (!node) return;
  node.replaceChildren();
  if (!scans.length) {
    node.append(el('p', { class: 'muted small' }, 'No scans yet.'));
    return;
  }
  for (const s of scans) {
    const when = new Date(s.started_at).toLocaleString('en-AU', {
      timeZone: 'Australia/Sydney',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    node.append(
      el(
        'div',
        { class: 'scan-row' },
        el('span', {}, when),
        el('span', {}, `${s.status} · ${s.artists_seen} artists · ${s.new_releases} new`),
      ),
    );
  }
}
