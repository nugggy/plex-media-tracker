import * as store from './db.ts';
import type { ArtistRow, MbCandidate } from './db.ts';
import { fetchAlbums, fetchArtists, PlexError } from './plex.ts';
import { browseReleaseGroups, searchArtist, type MbReleaseGroup } from './musicbrainz.ts';
import { normaliseArtistName, normaliseTitle, titleOverlap } from './matching.ts';
import { daysAgo, nowIso } from './dates.ts';
import { refreshLibraryState, type RefreshPart } from './watchlist.ts';
import { ensurePlexUrl, withPlex } from './plexconnect.ts';
import { plainReason } from './plainerror.ts';

export type Phase =
  | 'idle'
  | 'refresh'
  | 'watchlist'
  | 'plex'
  | 'identify'
  | 'releases'
  | 'done'
  | 'failed'
  | 'stopped';

export interface Progress {
  running: boolean;
  phase: Phase;
  done: number;
  total: number;
  current: string;
  message: string;
  newReleases: number;
  startedAt: string | null;
  finishedAt: string | null;
  /** What went wrong, in one plain sentence, when the phase is failed or stopped. */
  reason: string | null;
  /** How long the last good run of this kind took, for the time-left estimate. */
  expectedSeconds: number | null;
  /**
   * What the quick refresh is doing while a full check runs it alongside the
   * MusicBrainz work, or '' when it is not running.
   */
  alongside: string;
}

const progress: Progress = {
  running: false,
  phase: 'idle',
  done: 0,
  total: 0,
  current: '',
  message: '',
  newReleases: 0,
  startedAt: null,
  finishedAt: null,
  reason: null,
  expectedSeconds: null,
  alongside: '',
};

const NOT_CONFIGURED = 'Plex is not set up yet. Open Settings and add your server.';
const STOPPED = 'Sync stopped before it finished. What it found so far has been kept.';

/**
 * Each kind of run (a full check, the Artists check, each refresh button)
 * remembers how long it last took, so the next one can say roughly how long
 * is left.
 */
function durationKey(kind: string): string {
  return `last_duration_${kind}`;
}
function expectedFor(kind: string): number | null {
  const seconds = Number(store.getSetting(durationKey(kind)));
  return seconds > 0 ? seconds : null;
}
function rememberDuration(kind: string): void {
  if (!progress.startedAt) return;
  const seconds = Math.round((Date.now() - Date.parse(progress.startedAt)) / 1000);
  if (seconds > 0) store.setSetting(durationKey(kind), String(seconds));
}

let stopRequested = false;

/**
 * True while a full scan or an Artists check runs. Unlike a quick refresh,
 * these lean on MusicBrainz for minutes, which is what the automatic trending
 * rebuild waits for rather than sharing the one-a-second allowance with it.
 */
let musicScan = false;
export function musicScanRunning(): boolean {
  return musicScan;
}


export function getProgress(): Progress {
  return { ...progress };
}

export function requestStop(): void {
  if (progress.running) stopRequested = true;
}

class Stopped extends Error {}

function checkStop(): void {
  if (stopRequested) throw new Stopped();
}

/* --------------------------------------------------------------- the scan */

export async function runScan(skipQuickRefresh = false): Promise<Progress> {
  if (progress.running) return getProgress();

  const settings = store.getSettings();
  if (!store.isConfigured()) {
    Object.assign(progress, {
      phase: 'failed',
      message: 'Plex is not configured yet. Open Settings and add your server URL and token.',
      reason: NOT_CONFIGURED,
      finishedAt: nowIso(),
    });
    return getProgress();
  }

  stopRequested = false;
  musicScan = true;
  const kind = skipQuickRefresh ? 'artists' : 'scan';
  Object.assign(progress, {
    running: true,
    reason: null,
    expectedSeconds: expectedFor(kind),
    phase: 'plex',
    done: 0,
    total: 0,
    current: '',
    message: 'Reading the Plex library',
    newReleases: 0,
    startedAt: nowIso(),
    finishedAt: null,
    alongside: '',
  });

  const scanId = store.startScanRecord();
  let artistsSeen = 0;
  let watchlistNote = '';
  let quickProblem: string | null = null;
  let quick: Promise<void> = Promise.resolve();

  try {
    // Both halves below talk to the Plex server, so it is found once, first.
    const relayNote = await ensurePlexUrl();
    if (relayNote) progress.message = relayNote;

    /* The quick half: library, watchlist, episodes, film dates. It talks to
       Plex, plex.tv, TVMaze and TMDB and the music check talks to
       MusicBrainz, so the two run side by side rather than one after the
       other; the scan used to spend its first minute or two on this before
       MusicBrainz was asked anything. The Artists tab skips it, because it
       only wants the MusicBrainz half. */
    if (!skipQuickRefresh) {
      quick = refreshLibraryState(
        (m) => {
          progress.alongside = m;
        },
        undefined,
        true,
        () => stopRequested,
        true,
      )
        .then((q) => {
          watchlistNote = q.watchlist?.blocked ?? q.message;
          quickProblem = q.problem;
        })
        .catch((err: unknown) => {
          // A failure here must not stop the music scan.
          watchlistNote = `Quick refresh failed: ${(err as Error).message}`;
          quickProblem = plainReason(err);
        })
        .finally(() => {
          progress.alongside = '';
        });
    }

    /* Phase 1: what does Plex hold ------------------------------------- */
    const { plex_token: token, plex_section: section } = settings;
    const [artists, albums] = await withPlex((url) =>
      Promise.all([fetchArtists(url, token, section), fetchAlbums(url, token, section)]),
    );

    // How many albums Plex holds per artist, used for ordering and for the
    // disambiguation tie-break later on.
    const albumCounts = new Map<string, number>();
    for (const album of albums) {
      albumCounts.set(album.artist_key, (albumCounts.get(album.artist_key) ?? 0) + 1);
    }

    for (const a of artists) {
      store.upsertArtist({ ...a, album_count: albumCounts.get(a.plex_key) ?? 0 });
    }
    store.markAbsentArtists(artists.map((a) => a.plex_key));
    store.replacePlexAlbums(albums);
    // A hand-followed artist who is now in Plex becomes one row, before the
    // release check below would otherwise look them up twice.
    store.mergeManualArtists();
    artistsSeen = artists.length;
    progress.message = `${artists.length} artists and ${albums.length} albums in Plex`;
    checkStop();

    /* Phase 2: give every artist a MusicBrainz identity ------------------ */
    const unidentified = store.artistsNeedingMbid();
    Object.assign(progress, {
      phase: 'identify',
      done: 0,
      total: unidentified.length,
      message: `Identifying ${unidentified.length} artists in MusicBrainz`,
    });

    for (const artist of unidentified) {
      checkStop();
      progress.current = artist.name;
      await identifyArtist(artist);
      progress.done += 1;
    }
    // Identifying can give a Plex artist the ID a hand-followed one already has.
    store.mergeManualArtists();

    /* Phase 3: what have they released ---------------------------------- */
    const staleDays = Number(settings.stale_days) || 7;
    const due = store.artistsDueForCheck(staleDays);
    Object.assign(progress, {
      phase: 'releases',
      done: 0,
      total: due.length,
      current: '',
      message: `Checking ${due.length} artists for new releases`,
    });

    const wanted = wantedTypes(settings);
    const failures: string[] = [];
    for (const artist of due) {
      checkStop();
      progress.current = artist.name;
      try {
        progress.newReleases += await checkArtistReleases(artist, wanted);
        store.markArtistChecked(artist.plex_key);
      } catch (err) {
        // One artist failing must not take the whole scan down with it.
        store.setArtistError(artist.plex_key, (err as Error).message);
        failures.push((err as Error).message);
      }
      progress.done += 1;
    }

    // The scan is only over once the quick half is too.
    await quick;

    // The music check finished, but if either half went wrong the banner says so.
    const outcome = releaseCheckOutcome(due.length, failures);
    // Kept until a scan gets through, since the hourly refresh replaces this
    // run's banner long before anyone opens the app after a night-time scan.
    store.setSetting('music_problem', outcome.reason ?? '');
    const problem = outcome.reason ?? quickProblem;
    if (!problem) rememberDuration(kind);
    const summary =
      outcome.reason ??
      `Done. ${progress.newReleases} new ${progress.newReleases === 1 ? 'release' : 'releases'} found.${
        outcome.note ? ` ${outcome.note}` : ''
      }`;
    Object.assign(progress, {
      running: false,
      phase: problem ? 'failed' : 'done',
      reason: problem,
      current: '',
      finishedAt: nowIso(),
      message: `${summary}${watchlistNote ? ` ${watchlistNote}` : ''}`,
    });
    store.finishScanRecord(
      scanId,
      outcome.reason ? 'failed' : 'complete',
      artistsSeen,
      progress.newReleases,
      progress.message,
    );
  } catch (err) {
    // Whatever stopped the music half, the quick half is left to finish, or
    // to see the Stop and save what it has, before the scan is called over.
    await quick;
    const stopped = err instanceof Stopped;
    const message = stopped
      ? 'Scan stopped. Progress so far has been saved.'
      : err instanceof PlexError
        ? err.message
        : `Scan failed: ${(err as Error).message}`;
    Object.assign(progress, {
      running: false,
      phase: stopped ? 'stopped' : 'failed',
      reason: stopped ? STOPPED : plainReason(err),
      current: '',
      finishedAt: nowIso(),
      message,
    });
    store.finishScanRecord(
      scanId,
      stopped ? 'stopped' : 'failed',
      artistsSeen,
      progress.newReleases,
      message,
    );
  } finally {
    stopRequested = false;
    musicScan = false;
  }

  return getProgress();
}

/**
 * What the release check adds to the end of a scan. When every artist failed,
 * nothing was learnt and the scan counts as failed, so a run of "0 new
 * releases found" can no longer hide a NAS that cannot reach MusicBrainz.
 * When only some failed, the scan still counts, with a note of how many.
 */
export function releaseCheckOutcome(
  checked: number,
  failures: string[],
): { reason: string | null; note: string | null } {
  if (failures.length === 0) return { reason: null, note: null };
  const first = failures[0]!.replace(/\.+$/, '');
  if (failures.length === checked) {
    return { reason: `No artist could be checked for new albums. ${first}.`, note: null };
  }
  const n = failures.length;
  return {
    reason: null,
    note: `${n} ${n === 1 ? 'artist' : 'artists'} could not be checked: ${first}.`,
  };
}

/* ------------------------------------------------------ artist identity */

export async function identifyArtist(artist: ArtistRow): Promise<void> {
  let candidates: MbCandidate[];
  try {
    candidates = await searchArtist(artist.name);
  } catch (err) {
    store.setArtistError(artist.plex_key, (err as Error).message);
    return;
  }

  const target = normaliseArtistName(artist.name);
  const exact = candidates.filter(
    (c) => c.score >= 85 && normaliseArtistName(c.name) === target,
  );

  if (exact.length === 0) {
    store.setArtistMbid(artist.plex_key, null, 'not_found');
    return;
  }
  if (exact.length === 1) {
    store.setArtistMbid(artist.plex_key, exact[0]!.id, 'resolved');
    return;
  }

  // Several real artists share this name. Let the library break the tie: the
  // right one is whoever released the albums already sitting in Plex.
  const owned = store.ownedTitles(artist.plex_key);
  if (owned.size > 0) {
    let best: { id: string; score: number } | null = null;
    for (const candidate of exact.slice(0, 3)) {
      try {
        const groups = await browseReleaseGroups(candidate.id);
        const titles = new Set(groups.map((g) => normaliseTitle(g.title)));
        const score = titleOverlap(owned, titles);
        if (!best || score > best.score) best = { id: candidate.id, score };
      } catch {
        // A failed candidate simply does not win the tie-break.
      }
    }
    if (best && best.score > 0) {
      store.setArtistMbid(artist.plex_key, best.id, 'resolved');
      return;
    }
  }

  store.setArtistCandidates(artist.plex_key, exact.slice(0, 5));
}

/* ----------------------------------------------------------- release check */

/**
 * Albums and EPs only. Singles were dropped on purpose: the feeds are for
 * records, films and shows, and a single is usually a track off an album that
 * is coming anyway.
 */
export function wantedTypes(settings: Record<string, string>): Set<string> {
  const wanted = new Set<string>();
  if (settings.include_album === '1') wanted.add('album');
  if (settings.include_ep === '1') wanted.add('ep');
  return wanted;
}

export async function checkArtistReleases(artist: ArtistRow, wanted: Set<string>): Promise<number> {
  if (!artist.mbid) return 0;
  const groups = await browseReleaseGroups(artist.mbid);
  const owned = store.ownedTitles(artist.plex_key);
  let newCount = 0;

  for (const group of groups) {
    if (!isWanted(group, wanted)) continue;
    const norm = normaliseTitle(group.title);
    const isNew = store.upsertRelease({
      mb_id: group.id,
      plex_key: artist.plex_key,
      title: group.title,
      norm_title: norm,
      primary_type: group.primaryType,
      secondary_types: group.secondaryTypes.length ? group.secondaryTypes.join(', ') : null,
      release_date: group.firstReleaseDate,
      date_precision: group.datePrecision,
      owned: owned.has(norm),
    });
    if (isNew && !owned.has(norm) && isCurrent(group.firstReleaseDate)) newCount += 1;
  }
  return newCount;
}

export function isWanted(group: MbReleaseGroup, wanted: Set<string>): boolean {
  if (group.secondaryTypes.length > 0) return false; // live, compilation, remix, soundtrack
  const primary = (group.primaryType ?? '').toLowerCase();
  // Never a single, whatever set is handed in. See wantedTypes.
  if (primary === 'single') return false;
  return wanted.has(primary);
}

/** Recent or future. Used only to decide whether a find is worth counting. */
function isCurrent(date: string | null): boolean {
  if (!date) return false;
  const recentDays = Number(store.getSetting('recent_days')) || 180;
  return date >= daysAgo(recentDays);
}


/**
 * The quick pass, sharing the scan's progress object so it shows in the same
 * strip and cannot run at the same time as a full scan. `force` is for a
 * pressed button: every show's schedule is walked, not only the ones that
 * could have changed.
 */
export async function runRefresh(parts?: RefreshPart[], force = false): Promise<Progress> {
  if (progress.running) return getProgress();
  if (!store.isConfigured()) {
    Object.assign(progress, {
      phase: 'failed',
      message: 'Plex is not configured yet. Open Settings and add your server URL and token.',
      reason: NOT_CONFIGURED,
      finishedAt: nowIso(),
    });
    return getProgress();
  }

  stopRequested = false;
  const kind = parts ? `refresh-${[...parts].sort().join('-')}` : 'refresh';
  Object.assign(progress, {
    running: true,
    reason: null,
    expectedSeconds: expectedFor(kind),
    phase: 'refresh',
    done: 0,
    total: 0,
    current: '',
    message: 'Refreshing',
    alongside: '',
    newReleases: 0,
    startedAt: nowIso(),
    finishedAt: null,
  });

  try {
    const result = await refreshLibraryState(
      (m) => {
        progress.current = m;
      },
      parts,
      force,
      () => stopRequested,
    );
    // A stopped run did not do all its work, so its time says nothing about the next.
    if (!result.problem && !result.stopped) rememberDuration(kind);
    Object.assign(progress, {
      running: false,
      phase: result.stopped ? 'stopped' : result.problem ? 'failed' : 'done',
      reason: result.stopped ? STOPPED : result.problem,
      current: '',
      finishedAt: nowIso(),
      message: result.stopped ? `Refresh stopped. ${result.message}` : result.message,
    });
  } catch (err) {
    Object.assign(progress, {
      running: false,
      phase: 'failed',
      reason: plainReason(err),
      current: '',
      finishedAt: nowIso(),
      message: `Refresh failed: ${(err as Error).message}`,
    });
  } finally {
    stopRequested = false;
  }
  return getProgress();
}
