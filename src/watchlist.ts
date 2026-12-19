/**
 * Two-way sync between the Plex Watchlist and the local copy.
 *
 * Plex offers no webhook for watchlist changes, so this polls and does a
 * three-way merge. Each item remembers the state Plex and the app last agreed
 * on, which is what lets "you removed it in Plex" be told apart from "you
 * removed it in the app".
 */
import * as store from './db.ts';
import * as wl from './watchlist-db.ts';
import type { WatchlistRow } from './watchlist-db.ts';
import {
  fetchWatchlist,
  removeFromWatchlist,
  addToWatchlist,
  type WatchlistItem,
} from './plexdiscover.ts';
import { fetchLibraryGuids, listVideoSections, fetchAlbums } from './plex.ts';
import { syncEpisodes, syncLocalEpisodes, type EpisodeSyncResult } from './episodes.ts';
import { syncFilmDates } from './tmdb.ts';
import { fetchMachineId } from './library.ts';
import { ensurePlexUrl, withPlex } from './plexconnect.ts';
import { nowIso } from './dates.ts';
import { plainReason } from './plainerror.ts';
import { runRefreshPlan, ALL_PARTS, type RefreshPart } from './refreshplan.ts';

export { ALL_PARTS, type RefreshPart };

/**
 * A sync that wants to push more removals than this has almost certainly gone
 * wrong. Stopping is cheaper than emptying someone's watchlist.
 */
const MAX_PUSHED_REMOVALS = 10;

export interface SyncResult {
  added: number;
  removedInPlex: number;
  pushedToPlex: number;
  relisted: number;
  events: number;
  inLibrary: number;
  total: number;
  importOnly: boolean;
  blocked: string | null;
}

export async function syncWatchlist(
  onProgress?: (message: string) => void,
): Promise<SyncResult> {
  const settings = store.getSettings();
  const token = settings.plex_token;
  if (!token) throw new Error('No Plex token stored.');

  const result: SyncResult = {
    added: 0,
    removedInPlex: 0,
    pushedToPlex: 0,
    relisted: 0,
    events: 0,
    inLibrary: 0,
    total: 0,
    importOnly: false,
    blocked: null,
  };

  // An empty table means this is the first sync. Import only: never push a
  // removal before there is a baseline to judge against.
  const firstSync = wl.watchlistCount() === 0;
  result.importOnly = firstSync;

  onProgress?.('Reading your Plex watchlist');
  const remote = await fetchWatchlist(token);
  const remoteByKey = new Map(remote.map((i) => [i.rating_key, i]));
  result.total = remote.length;

  const local = wl.allWatchlistRows();
  const localByKey = new Map(local.map((r) => [r.rating_key, r]));

  // Work out the pushes first so the cap can be checked before anything is sent.
  const toPush: WatchlistRow[] = [];
  for (const row of local) {
    if (row.state === 'removed' && row.baseline === 'listed' && remoteByKey.has(row.rating_key)) {
      toPush.push(row);
    }
  }
  if (!firstSync && toPush.length > MAX_PUSHED_REMOVALS) {
    result.blocked =
      `Stopped: ${toPush.length} items were queued for removal from Plex in one go. ` +
      'That looks wrong, so nothing was sent. Restore what you did not mean to remove, then sync again.';
    return result;
  }

  onProgress?.('Comparing against the last sync');

  for (const row of local) {
    const remoteItem = remoteByKey.get(row.rating_key);

    if (row.state === 'listed' && row.baseline === 'listed' && !remoteItem) {
      // Gone from Plex since the last sync: follow it here.
      wl.setWatchlistState(row.rating_key, 'removed', 'removed');
      wl.logRemoval(row, 'plex');
      result.removedInPlex += 1;
      continue;
    }

    if (row.state === 'removed' && row.baseline === 'removed' && remoteItem) {
      // Added back in Plex.
      wl.setWatchlistState(row.rating_key, 'listed', 'listed');
      wl.markRemovalRestored(row.rating_key);
      result.relisted += 1;
    }

    if (remoteItem && row.state === 'listed') {
      const event = detectEvent(row, remoteItem);
      wl.refreshWatchlistItem(row.rating_key, toNewItem(remoteItem), event);
      if (event) result.events += 1;
    }
  }

  // Push the removals the app is responsible for.
  if (!firstSync) {
    for (const row of toPush) {
      onProgress?.(`Removing ${row.title} from Plex`);
      try {
        await removeFromWatchlist(token, row.rating_key);
        wl.setWatchlistState(row.rating_key, 'removed', 'removed');
        result.pushedToPlex += 1;
      } catch {
        // Leave the baseline alone so the next sync tries again.
      }
    }
  } else {
    // First sync: adopt whatever Plex says without pushing anything.
    for (const row of toPush) {
      wl.setWatchlistState(row.rating_key, 'listed', 'listed');
    }
  }

  onProgress?.('Recording new items');
  for (const item of remote) {
    if (localByKey.has(item.rating_key)) continue;
    wl.insertWatchlistItem(toNewItem(item));
    result.added += 1;
  }

  // Which of these are already on the server, going by the last library read.
  // The holdings part of a refresh is what re-reads the server.
  result.inLibrary = wl.refreshInLibraryFlags();

  return result;
}

/** A show reports when its last episode or season date moves forward. */
function detectEvent(
  row: WatchlistRow,
  next: WatchlistItem,
): { kind: string; at: string } | null {
  if (next.type !== 'show') return null;

  const seasonMoved =
    next.last_season_at !== null &&
    (row.last_season_at === null || next.last_season_at > row.last_season_at);
  if (seasonMoved) return { kind: 'new season', at: next.last_season_at! };

  const episodeMoved =
    next.last_episode_at !== null &&
    row.last_episode_at !== null &&
    next.last_episode_at > row.last_episode_at;
  if (episodeMoved) return { kind: 'new episode', at: next.last_episode_at! };

  return null;
}

function toNewItem(i: WatchlistItem): wl.NewItem {
  return {
    rating_key: i.rating_key,
    guid: i.guid,
    type: i.type,
    title: i.title,
    year: i.year,
    thumb: i.thumb,
    release_date: i.release_date,
    last_episode_at: i.last_episode_at,
    last_season_at: i.last_season_at,
    season_count: i.season_count,
    episode_count: i.episode_count,
    continuing: i.continuing,
    public_url: i.public_url,
    added_at: i.added_at,
  };
}

/**
 * Removing from the app marks the item locally and pushes straight away, so the
 * change lands in Plex without waiting for the next sync.
 */
export async function removeItem(ratingKey: string): Promise<void> {
  const row = wl.getWatchlistRow(ratingKey);
  if (!row) throw new Error('That item is not on the watchlist.');
  const token = store.getSetting('plex_token');
  if (!token) throw new Error('No Plex token stored.');

  // Record locally first. If the push fails the next sync retries it, rather
  // than the removal being silently lost.
  wl.setWatchlistState(ratingKey, 'removed', row.baseline);
  wl.logRemoval(row, 'app');

  await removeFromWatchlist(token, ratingKey);
  wl.setWatchlistState(ratingKey, 'removed', 'removed');
}

/** Undo. Puts an item back on the Plex watchlist and relists it here. */
export async function restoreItem(ratingKey: string): Promise<void> {
  const token = store.getSetting('plex_token');
  if (!token) throw new Error('No Plex token stored.');

  await addToWatchlist(token, ratingKey);
  if (wl.getWatchlistRow(ratingKey)) {
    wl.setWatchlistState(ratingKey, 'listed', 'listed');
  }
  wl.markRemovalRestored(ratingKey);
}

export interface RefreshResult {
  owned: number;
  inLibrary: number;
  heldEpisodes: number;
  watchlist: SyncResult | null;
  episodes: EpisodeSyncResult | null;
  message: string;
  /** The first thing that went wrong, in plain words, or null for a clean run. */
  problem: string | null;
  /** True when Stop was pressed and some parts were cut short or skipped. */
  stopped: boolean;
}

/** The parts that only mean anything with the watchlist switched on. */
const WATCHLIST_PARTS: RefreshPart[] = ['watchlist', 'schedules', 'filmdates'];

/**
 * Several parts report at once, so the strip shows every part still running,
 * joined, rather than whichever spoke last.
 */
function progressBoard(onProgress?: (m: string) => void) {
  const lines = new Map<string, string>();
  return (part: string) => (m: string | null) => {
    if (m === null) lines.delete(part);
    else lines.set(part, m);
    onProgress?.([...lines.values()].join(' · '));
  };
}

/**
 * The quick pass: re-read what Plex holds, drop anything from the lists that has
 * since arrived, and sync the watchlist. No MusicBrainz, so it takes seconds
 * rather than the half hour a full scan needs.
 *
 * `force` walks every show's schedule rather than only those that could have
 * changed. A pressed button forces; the start-up sync does not.
 *
 * `shouldStop` is asked before each part and inside the long walks. Whatever
 * finished before Stop was pressed is kept; a part that cannot be kept half
 * done, such as the list of episodes on the server, is left as it was.
 *
 * `serverFound` is for a caller that has just worked out where the server is,
 * so the holdings part need not do it again.
 */
export async function refreshLibraryState(
  onProgress?: (m: string) => void,
  parts: RefreshPart[] = ALL_PARTS,
  force = false,
  shouldStop: () => boolean = () => false,
  serverFound = false,
): Promise<RefreshResult> {
  const want = new Set(parts);
  const settings = store.getSettings();
  const result: RefreshResult = {
    owned: 0,
    inLibrary: 0,
    heldEpisodes: 0,
    watchlist: null,
    episodes: null,
    message: '',
    problem: null,
    stopped: false,
  };
  let failures = 0;
  const stopNow = (): boolean => {
    if (shouldStop()) result.stopped = true;
    return result.stopped;
  };
  // Error messages mostly end in a full stop already, and the note adds its own.
  const reason = (err: unknown): string => (err as Error).message.replace(/\.+$/, '');
  const failed = (note: string, err: unknown): void => {
    failures += 1;
    result.message += `${note} `;
    result.problem ??= plainReason(err);
  };
  const board = progressBoard(onProgress);

  const watchlistOn = settings.watchlist_enabled === '1';
  if (!watchlistOn) {
    for (const part of WATCHLIST_PARTS) want.delete(part);
  }
  // What a full refresh means with these settings: every part, less the ones
  // the watchlist being off rules out.
  const eligible = ALL_PARTS.filter((p) => watchlistOn || !WATCHLIST_PARTS.includes(p));

  await runRefreshPlan(
    {
      async holdings() {
        if (stopNow()) return;
        const say = board('holdings');
        // In automatic mode, work out where the server is from here before
        // anything talks to it. Manual mode keeps the saved address.
        if (!serverFound) {
          say('Finding your Plex server');
          try {
            const relayNote = await ensurePlexUrl();
            if (relayNote) {
              say(relayNote);
              result.message += `${relayNote} `;
            }
          } catch (err) {
            failed((err as Error).message, err);
          }
        }

        if (stopNow()) return say(null);
        // The music library, the server id and the film and TV sections are
        // separate reads of the same server, so they go side by side, each
        // on its own line of the strip.
        const music = async (): Promise<void> => {
          const sayMusic = board('holdings-music');
          sayMusic('Re-reading your Plex music library');
          try {
            if (settings.plex_section) {
              const albums = await withPlex((url) =>
                fetchAlbums(url, settings.plex_token, settings.plex_section),
              );
              store.replacePlexAlbums(albums);
              store.refreshOwnedFlags();
            }
          } catch (err) {
            failed(`Music library check failed: ${reason(err)}.`, err);
          }
          sayMusic(null);
        };
        // The server id is what makes a deep link back into Plex possible.
        const machine = async (): Promise<void> => {
          try {
            const id = await fetchMachineId(store.getSetting('plex_url'), settings.plex_token);
            if (id) store.setSetting('plex_machine_id', id);
          } catch {
            // Without it, links are simply not offered.
          }
        };
        const video = async (): Promise<void> => {
          say('Checking films and shows already on the server');
          try {
            await withPlex(async (url) => {
              const sections = await listVideoSections(url, settings.plex_token);
              const showSections = sections.filter((x) => x.type === 'show').map((x) => x.key);
              await Promise.all([
                sections.length > 0
                  ? fetchLibraryGuids(url, settings.plex_token, sections).then((guids) =>
                      wl.replaceLibraryGuids(guids),
                    )
                  : null,
                showSections.length > 0
                  ? syncLocalEpisodes(url, settings.plex_token, showSections, say, stopNow)
                  : null,
              ]);
            });
          } catch (err) {
            failed(`Film and TV check failed: ${reason(err)}.`, err);
          }
        };
        await Promise.all([music(), machine(), video()]);
        say(null);
      },
      async watchlist() {
        if (stopNow()) return;
        const say = board('watchlist');
        try {
          result.watchlist = await syncWatchlist(say);
          if (result.watchlist.blocked) {
            result.problem ??=
              'Stopped because a lot of items were about to be removed from your Plex watchlist at once. ' +
              'Put back anything you did not mean to remove, then sync again.';
          }
        } catch (err) {
          failed(`Watchlist sync failed: ${reason(err)}.`, err);
        }
        say(null);
      },
      async schedules() {
        if (stopNow()) return;
        const say = board('schedules');
        try {
          result.episodes = await syncEpisodes(say, force, stopNow);
        } catch (err) {
          failed(`Episode check failed: ${reason(err)}.`, err);
        }
        say(null);
      },
      async filmdates() {
        if (stopNow()) return;
        const say = board('filmdates');
        try {
          const films = await syncFilmDates(say, stopNow);
          if (!films.skipped) result.message += `${films.message} `;
        } catch (err) {
          failed(`Film date check failed: ${reason(err)}.`, err);
        }
        say(null);
      },
    },
    want,
  );

  // Flags depend on both the library read and the watchlist, so once, at the end.
  result.inLibrary = wl.refreshInLibraryFlags();
  // Counted from what is stored, so a server that did not answer this time
  // reports what the last good read found rather than zero.
  result.owned = store.ownedCount();
  result.heldEpisodes = store.localEpisodeCount();

  // Only a clean run of everything lets the next start skip its own sync.
  // With the watchlist off, everything is the parts that are left.
  if (failures === 0 && !result.stopped && eligible.every((p) => want.has(p))) {
    store.setSetting('last_refresh_at', nowIso());
  }

  const w = result.watchlist;
  const e = result.episodes;
  result.message =
    result.message +
    `${result.owned} releases already held, ${result.inLibrary} watchlist items and ` +
    `${result.heldEpisodes} episodes on the server` +
    (w ? `, ${w.total} watchlist items (${w.added} new, ${w.removedInPlex} removed in Plex)` : '') +
    (e
      ? `, ${e.episodes} episodes across ${e.shows} continuing shows ` +
        `(${e.timed} with a confirmed air time` +
        (e.skipped ? `, ${e.skipped} shows unchanged since last time` : '') +
        ').'
      : '.');
  return result;
}
