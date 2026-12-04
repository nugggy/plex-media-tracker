import { openDatabase } from './sqlite-driver.ts';
import type { Db } from './sqlite.ts';
import { today, daysAgo, nowIso } from './dates.ts';

export type MbStatus = 'pending' | 'resolved' | 'ambiguous' | 'not_found' | 'manual' | 'error';

export interface ArtistRow {
  plex_key: string;
  name: string;
  sort_name: string;
  thumb: string | null;
  mbid: string | null;
  mb_status: MbStatus;
  mb_candidates: string | null;
  muted: number;
  album_count: number;
  last_checked_at: string | null;
  last_error: string | null;
  present: number;
}

export interface ReleaseRow {
  mb_id: string;
  plex_key: string;
  title: string;
  norm_title: string;
  primary_type: string | null;
  secondary_types: string | null;
  release_date: string | null;
  /** 'year' or 'month' when MusicBrainz gave only part of the date; 'day' or null for a full one. */
  date_precision: string | null;
  owned: number;
  first_seen_at: string;
  dismissed: number;
}

export interface MbCandidate {
  id: string;
  name: string;
  score: number;
  disambiguation: string;
  area: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS artists (
  plex_key        TEXT PRIMARY KEY,
  name            TEXT NOT NULL,
  sort_name       TEXT NOT NULL DEFAULT '',
  thumb           TEXT,
  mbid            TEXT,
  mb_status       TEXT NOT NULL DEFAULT 'pending',
  mb_candidates   TEXT,
  muted           INTEGER NOT NULL DEFAULT 0,
  album_count     INTEGER NOT NULL DEFAULT 0,
  last_checked_at TEXT,
  last_error      TEXT,
  present         INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS plex_albums (
  plex_key   TEXT PRIMARY KEY,
  artist_key TEXT NOT NULL,
  title      TEXT NOT NULL,
  norm_title TEXT NOT NULL,
  year       INTEGER
);
CREATE INDEX IF NOT EXISTS idx_albums_artist ON plex_albums(artist_key);
CREATE INDEX IF NOT EXISTS idx_albums_norm   ON plex_albums(artist_key, norm_title);

CREATE TABLE IF NOT EXISTS releases (
  mb_id           TEXT PRIMARY KEY,
  plex_key        TEXT NOT NULL,
  title           TEXT NOT NULL,
  norm_title      TEXT NOT NULL,
  primary_type    TEXT,
  secondary_types TEXT,
  release_date    TEXT,
  owned           INTEGER NOT NULL DEFAULT 0,
  first_seen_at   TEXT NOT NULL,
  dismissed       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_releases_artist ON releases(plex_key);
CREATE INDEX IF NOT EXISTS idx_releases_date   ON releases(release_date);

CREATE TABLE IF NOT EXISTS watchlist_items (
  rating_key      TEXT PRIMARY KEY,
  guid            TEXT NOT NULL,
  type            TEXT NOT NULL,
  title           TEXT NOT NULL,
  year            INTEGER,
  thumb           TEXT,
  release_date    TEXT,
  last_episode_at TEXT,
  last_season_at  TEXT,
  season_count    INTEGER,
  episode_count   INTEGER,
  continuing      INTEGER NOT NULL DEFAULT 0,
  public_url      TEXT,
  added_at        TEXT,
  in_library      INTEGER NOT NULL DEFAULT 0,
  state           TEXT NOT NULL DEFAULT 'listed',
  baseline        TEXT NOT NULL DEFAULT 'listed',
  new_event       TEXT,
  new_event_at    TEXT,
  first_seen_at   TEXT NOT NULL,
  dismissed       INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_wl_state ON watchlist_items(state);
CREATE INDEX IF NOT EXISTS idx_wl_guid  ON watchlist_items(guid);

CREATE TABLE IF NOT EXISTS watchlist_removals (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  rating_key  TEXT NOT NULL,
  title       TEXT NOT NULL,
  year        INTEGER,
  type        TEXT NOT NULL,
  source      TEXT NOT NULL,
  removed_at  TEXT NOT NULL,
  restored_at TEXT
);

CREATE TABLE IF NOT EXISTS local_episodes (
  show_guid TEXT NOT NULL,
  season    INTEGER NOT NULL,
  episode   INTEGER NOT NULL,
  PRIMARY KEY (show_guid, season, episode)
);

CREATE TABLE IF NOT EXISTS library_guids (
  guid  TEXT PRIMARY KEY,
  type  TEXT NOT NULL,
  title TEXT,
  year  INTEGER
);

CREATE TABLE IF NOT EXISTS episodes (
  rating_key    TEXT PRIMARY KEY,
  show_key      TEXT NOT NULL,
  show_title    TEXT NOT NULL,
  season        INTEGER,
  episode       INTEGER,
  title         TEXT,
  air_date      TEXT,
  thumb         TEXT,
  first_seen_at TEXT NOT NULL,
  dismissed     INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_ep_show ON episodes(show_key);
CREATE INDEX IF NOT EXISTS idx_ep_date ON episodes(air_date);

-- Which show is which on TVMaze, so the lookup behind an episode's real air
-- time is paid once rather than on every refresh. A show TVMaze does not carry
-- is recorded as absent and only asked about again much later.
CREATE TABLE IF NOT EXISTS show_air_sources (
  show_key   TEXT PRIMARY KEY,
  tvmaze_id  INTEGER,
  state      TEXT NOT NULL,
  checked_at TEXT NOT NULL
);

-- When each continuing show's episodes were last walked, and the last episode
-- date the watchlist showed at the time. A show walked recently whose date
-- has not moved is left alone on the next refresh.
CREATE TABLE IF NOT EXISTS show_walks (
  show_key        TEXT PRIMARY KEY,
  walked_at       TEXT NOT NULL,
  last_episode_at TEXT
);

CREATE TABLE IF NOT EXISTS youtube_cache (
  query      TEXT PRIMARY KEY,
  video_id   TEXT,
  looked_up  TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scans (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at   TEXT NOT NULL,
  finished_at  TEXT,
  status       TEXT NOT NULL,
  artists_seen INTEGER NOT NULL DEFAULT 0,
  new_releases INTEGER NOT NULL DEFAULT 0,
  message      TEXT
);

-- Who is signed in to the NAS server. Only a hash of each session's secret
-- is kept, so a copy of this file cannot be used to sign in.
CREATE TABLE IF NOT EXISTS sessions (
  token_hash   TEXT PRIMARY KEY,
  account      TEXT NOT NULL,
  device       TEXT NOT NULL,
  created_at   TEXT NOT NULL,
  last_seen_at TEXT NOT NULL
);

-- Data fixes that must happen exactly once, by name.
CREATE TABLE IF NOT EXISTS migrations (
  name   TEXT PRIMARY KEY,
  ran_at TEXT NOT NULL
);
`;

export const db: Db = openDatabase();
db.exec(SCHEMA);

/* -------------------------------------------------------------- migrations */

// Lightweight migration: databases made before partial dates were told apart.
try {
  db.exec('ALTER TABLE releases ADD COLUMN date_precision TEXT');
} catch {
  // Column already present.
}

/**
 * Runs a data fix once per database. Adding a column can simply be tried every
 * start, but a fix that rewrites rows cannot always tell a fixed row from one
 * still waiting, so it is recorded by name instead.
 */
export function runOnce(name: string, fix: () => void): void {
  const done = () => Boolean(db.prepare('SELECT 1 AS done FROM migrations WHERE name = ?').get(name));
  if (done()) return;
  // IMMEDIATE takes the write lock before reading, so two processes starting
  // together (the server and a command-line scan, or tests) queue for it
  // rather than both reading "not done" and one failing as locked.
  db.exec('BEGIN IMMEDIATE');
  try {
    if (done()) {
      db.exec('COMMIT');
      return;
    }
    fix();
    db.prepare('INSERT INTO migrations (name, ran_at) VALUES (?, ?)').run(name, nowIso());
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

// Partial MusicBrainz dates used to be padded to the first day of their month
// or year, which put records into Out now early. A stored row cannot say
// whether its first-of-the-month date was real or padded, so instead the
// artists with any such date recent enough to matter are marked as due, and
// the next check rewrites their releases with the corrected padding.
runOnce('2026-10-partial-dates-at-period-end', () => {
  db.prepare(
    `UPDATE artists SET last_checked_at = NULL
     WHERE plex_key IN (SELECT plex_key FROM releases
                        WHERE release_date LIKE '%-01' AND release_date >= ?)`,
  ).run(daysAgo(400));
});

// Singles are no longer tracked: the feeds are albums, EPs, films and shows.
runOnce('2026-10-drop-singles', () => {
  db.exec("DELETE FROM releases WHERE lower(primary_type) = 'single'");
  db.exec("DELETE FROM settings WHERE key = 'include_single'");
});

// Artists followed by hand that have since turned up in the Plex library were
// listed twice, once under each key. Folded together once here; the scan and
// the hand-set MusicBrainz ID keep it from happening again.
runOnce('2026-10-merge-manual-artists-into-plex', () => {
  mergeManualArtistRows();
});

/* ---------------------------------------------------------------- settings */

const DEFAULTS: Record<string, string> = {
  plex_url: '',
  plex_token: '',
  /** 'manual' uses plex_url as typed; 'auto' finds the server via plex.tv each check. */
  plex_connection: 'manual',
  /** local, remote or relay: how the last automatic lookup reached the server. */
  plex_connection_kind: '',
  plex_section: '',
  plex_section_title: '',
  recent_days: '180',
  stale_days: '7',
  include_album: '1',
  include_ep: '1',
  include_movie: '1',
  include_show: '1',
  watchlist_enabled: '1',
  sync_on_start: '1',
  /** When the last full quick refresh finished cleanly. A start within two hours of it skips its own. */
  last_refresh_at: '',
  tmdb_api_key: '',
  plex_machine_id: '',
  plex_video_sections: '',
};

export function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row?.value ?? DEFAULTS[key] ?? '';
}

export function getSettings(): Record<string, string> {
  const out: Record<string, string> = { ...DEFAULTS };
  const rows = db.prepare('SELECT key, value FROM settings').all() as {
    key: string;
    value: string;
  }[];
  for (const row of rows) out[row.key] = row.value;
  return out;
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value);
}

export function isConfigured(): boolean {
  // Automatic mode finds its address at the start of each check, so a server
  // picked but not yet reached still counts as set up.
  const reachable =
    Boolean(getSetting('plex_url')) ||
    (getSetting('plex_connection') === 'auto' && Boolean(getSetting('plex_machine_id')));
  return reachable && Boolean(getSetting('plex_token') && getSetting('plex_section'));
}

/* ----------------------------------------------------------------- artists */

export function upsertArtist(a: {
  plex_key: string;
  name: string;
  sort_name: string;
  thumb: string | null;
  album_count: number;
  mbid: string | null;
}): void {
  // An mbid the user set by hand is never overwritten by a later scan.
  db.prepare(
    `INSERT INTO artists (plex_key, name, sort_name, thumb, album_count, mbid, mb_status, present)
     VALUES (?, ?, ?, ?, ?, ?, CASE WHEN ? IS NULL THEN 'pending' ELSE 'resolved' END, 1)
     ON CONFLICT(plex_key) DO UPDATE SET
       name        = excluded.name,
       sort_name   = excluded.sort_name,
       thumb       = excluded.thumb,
       album_count = excluded.album_count,
       present     = 1,
       mbid        = CASE WHEN artists.mb_status = 'manual' THEN artists.mbid
                          ELSE COALESCE(artists.mbid, excluded.mbid) END,
       mb_status   = CASE WHEN artists.mb_status = 'manual'   THEN 'manual'
                          WHEN artists.mbid IS NOT NULL       THEN artists.mb_status
                          WHEN excluded.mbid IS NOT NULL      THEN 'resolved'
                          ELSE artists.mb_status END`,
  ).run(a.plex_key, a.name, a.sort_name, a.thumb, a.album_count, a.mbid, a.mbid);
}

/**
 * Flags artists that are no longer in the Plex library so they drop out of
 * the feeds. A manually watched artist (Trending, Suggestions) has a
 * synthetic `manual:<mbid>` key that never appears in a Plex scan, since it
 * is not a Plex library artist at all; without this exemption a scan would
 * un-watch every one of them the moment it runs.
 *
 * Returns how many artists are now absent, or -1 when Plex listed none and
 * nothing was changed.
 */
export function markAbsentArtists(seenKeys: string[]): number {
  // An empty list far more likely means Plex answered badly, or the wrong
  // section is chosen, than that every artist has gone. Marking on it would
  // empty the feeds in one go, so the last good read is kept instead.
  if (seenKeys.length === 0) {
    console.warn('Plex listed no artists, so none were marked as gone.');
    return -1;
  }
  // One transaction, so a failure part way never leaves every artist absent.
  db.exec('BEGIN');
  try {
    db.exec("UPDATE artists SET present = 0 WHERE plex_key NOT LIKE 'manual:%'");
    const chunkSize = 400;
    for (let i = 0; i < seenKeys.length; i += chunkSize) {
      const chunk = seenKeys.slice(i, i + chunkSize);
      const placeholders = chunk.map(() => '?').join(',');
      db.prepare(`UPDATE artists SET present = 1 WHERE plex_key IN (${placeholders})`).run(...chunk);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  const row = db.prepare('SELECT COUNT(*) AS n FROM artists WHERE present = 0').get() as {
    n: number;
  };
  return row.n;
}

/**
 * The Plex library artist a hand-followed artist with this MusicBrainz ID now
 * belongs to, if any. Only a present one counts: an artist that has left the
 * library cannot stand in for a follow, since absent artists drop out of the
 * feeds. When Plex lists the same artist twice, the unmuted one with the most
 * albums wins, so the choice is stable from one run to the next.
 */
export function plexArtistForMbid(mbid: string): string | null {
  const row = db
    .prepare(
      `SELECT plex_key FROM artists
       WHERE mbid = ? AND present = 1 AND plex_key NOT LIKE 'manual:%'
       ORDER BY muted ASC, album_count DESC, plex_key ASC LIMIT 1`,
    )
    .get(mbid) as { plex_key: string } | undefined;
  return row?.plex_key ?? null;
}

/** The work of mergeManualArtists, without a transaction of its own. */
function mergeManualArtistRows(): number {
  const manual = db
    .prepare("SELECT plex_key, mbid, muted FROM artists WHERE plex_key LIKE 'manual:%' AND mbid IS NOT NULL")
    .all() as { plex_key: string; mbid: string; muted: number }[];
  let merged = 0;
  for (const m of manual) {
    const target = plexArtistForMbid(m.mbid);
    if (!target) continue;
    // A release group is one row keyed by its MusicBrainz ID, so moving the
    // rows across cannot duplicate one, and each keeps its own dismissed flag.
    db.prepare('UPDATE releases SET plex_key = ? WHERE plex_key = ?').run(target, m.plex_key);
    // The Plex row's mute stands, except that a hand-followed row which is
    // still unmuted is the user saying "I want this artist", which outranks a
    // mute on the library copy. A muted manual row adds nothing to a mute the
    // Plex row may or may not have, so it is simply dropped.
    if (m.muted === 0) db.prepare('UPDATE artists SET muted = 0 WHERE plex_key = ?').run(target);
    db.prepare('DELETE FROM artists WHERE plex_key = ?').run(m.plex_key);
    merged += 1;
  }
  // Moved releases now sit under an artist with real albums, so some are held.
  if (merged > 0) refreshOwnedFlags();
  return merged;
}

/**
 * Folds every hand-followed artist into its Plex library twin, once Plex has
 * an artist with the same MusicBrainz ID (found by a scan or set by hand).
 * Without this, following an artist and later adding them to Plex left two
 * rows and the Artists list showed them twice. Returns how many were merged.
 */
export function mergeManualArtists(): number {
  db.exec('BEGIN');
  try {
    const merged = mergeManualArtistRows();
    db.exec('COMMIT');
    return merged;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function setArtistMbid(plexKey: string, mbid: string | null, status: MbStatus): void {
  db.prepare(
    'UPDATE artists SET mbid = ?, mb_status = ?, mb_candidates = NULL, last_error = NULL WHERE plex_key = ?',
  ).run(mbid, status, plexKey);
}

export function setArtistCandidates(plexKey: string, candidates: MbCandidate[]): void {
  db.prepare("UPDATE artists SET mb_status = 'ambiguous', mb_candidates = ? WHERE plex_key = ?").run(
    JSON.stringify(candidates),
    plexKey,
  );
}

export function setArtistError(plexKey: string, message: string): void {
  db.prepare("UPDATE artists SET mb_status = 'error', last_error = ? WHERE plex_key = ?").run(
    message.slice(0, 500),
    plexKey,
  );
}

/**
 * A good check also clears an error left by an earlier failed one, or the
 * artist would keep counting as unresolved after the problem had gone.
 */
export function markArtistChecked(plexKey: string): void {
  db.prepare(
    `UPDATE artists SET last_checked_at = ?, last_error = NULL,
       mb_status = CASE WHEN mb_status = 'error' AND mbid IS NOT NULL THEN 'resolved' ELSE mb_status END
     WHERE plex_key = ?`,
  ).run(nowIso(), plexKey);
}

export function setArtistMuted(plexKey: string, muted: boolean): void {
  db.prepare('UPDATE artists SET muted = ? WHERE plex_key = ?').run(muted ? 1 : 0, plexKey);
}

export function artistsNeedingMbid(): ArtistRow[] {
  return db
    .prepare(
      `SELECT * FROM artists
       WHERE present = 1 AND muted = 0 AND mbid IS NULL
         AND mb_status IN ('pending', 'error')
       ORDER BY album_count DESC, sort_name COLLATE NOCASE`,
    )
    .all() as unknown as ArtistRow[];
}

export function artistsDueForCheck(staleDays: number): ArtistRow[] {
  const cutoff = new Date(Date.now() - staleDays * 86_400_000).toISOString();
  return db
    .prepare(
      `SELECT * FROM artists
       WHERE present = 1 AND muted = 0 AND mbid IS NOT NULL
         AND (last_checked_at IS NULL OR last_checked_at < ?)
       ORDER BY (last_checked_at IS NULL) DESC, last_checked_at ASC`,
    )
    .all(cutoff) as unknown as ArtistRow[];
}

export function allArtists(): ArtistRow[] {
  return db
    .prepare('SELECT * FROM artists WHERE present = 1 ORDER BY sort_name COLLATE NOCASE')
    .all() as unknown as ArtistRow[];
}

export function getArtist(plexKey: string): ArtistRow | undefined {
  const row = db.prepare('SELECT * FROM artists WHERE plex_key = ?').get(plexKey);
  return row as unknown as ArtistRow | undefined;
}

/* ------------------------------------------------------------- plex albums */

export interface PlexAlbumRow {
  plex_key: string;
  artist_key: string;
  title: string;
  norm_title: string;
  year: number | null;
}

export function replacePlexAlbums(rows: PlexAlbumRow[]): void {
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM plex_albums');
    const stmt = db.prepare(
      'INSERT OR REPLACE INTO plex_albums (plex_key, artist_key, title, norm_title, year) VALUES (?, ?, ?, ?, ?)',
    );
    for (const r of rows) stmt.run(r.plex_key, r.artist_key, r.title, r.norm_title, r.year);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/** The albums Plex holds for one artist, as last read. */
export function albumsOf(artistKey: string): PlexAlbumRow[] {
  return db
    .prepare('SELECT * FROM plex_albums WHERE artist_key = ? ORDER BY year, title COLLATE NOCASE')
    .all(artistKey) as unknown as PlexAlbumRow[];
}

export function ownedTitles(artistKey: string): Set<string> {
  const rows = db
    .prepare('SELECT norm_title FROM plex_albums WHERE artist_key = ?')
    .all(artistKey) as { norm_title: string }[];
  return new Set(rows.map((r) => r.norm_title));
}

/* ---------------------------------------------------------------- releases */

/** Returns true when this release group had not been recorded before. */
export function upsertRelease(r: {
  mb_id: string;
  plex_key: string;
  title: string;
  norm_title: string;
  primary_type: string | null;
  secondary_types: string | null;
  release_date: string | null;
  date_precision?: string | null;
  owned: boolean;
}): boolean {
  const existing = db.prepare('SELECT mb_id FROM releases WHERE mb_id = ?').get(r.mb_id);
  if (existing) {
    db.prepare(
      `UPDATE releases SET title = ?, norm_title = ?, primary_type = ?, secondary_types = ?,
                           release_date = ?, date_precision = ?, owned = ?, plex_key = ?
       WHERE mb_id = ?`,
    ).run(
      r.title,
      r.norm_title,
      r.primary_type,
      r.secondary_types,
      r.release_date,
      r.date_precision ?? null,
      r.owned ? 1 : 0,
      r.plex_key,
      r.mb_id,
    );
    return false;
  }
  db.prepare(
    `INSERT INTO releases (mb_id, plex_key, title, norm_title, primary_type, secondary_types,
                           release_date, date_precision, owned, first_seen_at, dismissed)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
  ).run(
    r.mb_id,
    r.plex_key,
    r.title,
    r.norm_title,
    r.primary_type,
    r.secondary_types,
    r.release_date,
    r.date_precision ?? null,
    r.owned ? 1 : 0,
    nowIso(),
  );
  return true;
}

export function dismissRelease(mbId: string, dismissed: boolean): void {
  db.prepare('UPDATE releases SET dismissed = ? WHERE mb_id = ?').run(dismissed ? 1 : 0, mbId);
}

export interface FeedRow extends ReleaseRow {
  artist_name: string;
  thumb: string | null;
}

/** Filtering happens in the browser, so the feed hands over the whole list. */
const FEED_LIMIT = 2000;

const FEED_BASE = `SELECT r.*, a.name AS artist_name, a.thumb AS thumb
                   FROM releases r JOIN artists a ON a.plex_key = r.plex_key
                   WHERE a.muted = 0 AND a.present = 1
                     AND r.release_date IS NOT NULL`;

export function feed(kind: 'out' | 'upcoming' | 'dismissed', recentDays: number): FeedRow[] {
  const now = today();
  const since = daysAgo(recentDays);

  if (kind === 'dismissed') {
    return db
      .prepare(`${FEED_BASE} AND r.dismissed = 1 ORDER BY r.release_date DESC LIMIT ${FEED_LIMIT}`)
      .all() as unknown as FeedRow[];
  }
  if (kind === 'upcoming') {
    return db
      .prepare(
        `${FEED_BASE} AND r.dismissed = 0 AND r.release_date > ? ORDER BY r.release_date ASC LIMIT ${FEED_LIMIT}`,
      )
      .all(now) as unknown as FeedRow[];
  }
  return db
    .prepare(
      `${FEED_BASE} AND r.dismissed = 0 AND r.release_date <= ? AND r.release_date >= ?
       ORDER BY r.release_date DESC LIMIT ${FEED_LIMIT}`,
    )
    .all(now, since) as unknown as FeedRow[];
}

/* ------------------------------------------------------------------- scans */

export function startScanRecord(): number {
  const info = db
    .prepare("INSERT INTO scans (started_at, status) VALUES (?, 'running')")
    .run(nowIso());
  return Number(info.lastInsertRowid);
}

export function finishScanRecord(
  id: number,
  status: 'complete' | 'failed' | 'stopped',
  artistsSeen: number,
  newReleases: number,
  message: string | null,
): void {
  db.prepare(
    `UPDATE scans SET finished_at = ?, status = ?, artists_seen = ?, new_releases = ?, message = ?
     WHERE id = ?`,
  ).run(nowIso(), status, artistsSeen, newReleases, message, id);
}

export function recentScans(limit = 8): unknown[] {
  return db.prepare('SELECT * FROM scans ORDER BY id DESC LIMIT ?').all(limit);
}

export interface Counts {
  out: number;
  upcoming: number;
  artists: number;
  /** Every artist in the list, muted ones included. */
  artists_present: number;
  unresolved: number;
}

export function counts(recentDays: number): Counts {
  const now = today();
  const since = daysAgo(recentDays);
  const q = (sql: string, ...params: (string | number)[]): number =>
    (db.prepare(sql).get(...params) as { n: number }).n;

  return {
    // The badge answers "how much is there for me to get", so anything already
    // on the server is left out of it even though the list still shows it.
    out: q(
      `SELECT COUNT(*) AS n FROM releases r JOIN artists a ON a.plex_key = r.plex_key
       WHERE a.muted = 0 AND a.present = 1 AND r.dismissed = 0 AND r.owned = 0
         AND r.release_date <= ? AND r.release_date >= ?`,
      now,
      since,
    ),
    upcoming: q(
      `SELECT COUNT(*) AS n FROM releases r JOIN artists a ON a.plex_key = r.plex_key
       WHERE a.muted = 0 AND a.present = 1 AND r.dismissed = 0
         AND r.release_date > ?`,
      now,
    ),
    artists: q('SELECT COUNT(*) AS n FROM artists WHERE present = 1 AND muted = 0'),
    artists_present: q('SELECT COUNT(*) AS n FROM artists WHERE present = 1'),
    unresolved: q(
      `SELECT COUNT(*) AS n FROM artists
       WHERE present = 1 AND muted = 0 AND mb_status IN ('ambiguous', 'not_found', 'error')`,
    ),
  };
}

/**
 * Recomputes which release groups are already held, from the current Plex album
 * list. Cheap, and needs no MusicBrainz call, so it can run whenever the
 * library changes rather than only during a full scan.
 */
export function refreshOwnedFlags(): number {
  db.exec(`UPDATE releases SET owned = 1
           WHERE EXISTS (SELECT 1 FROM plex_albums pa
                         WHERE pa.artist_key = releases.plex_key
                           AND pa.norm_title = releases.norm_title)`);
  db.exec(`UPDATE releases SET owned = 0
           WHERE NOT EXISTS (SELECT 1 FROM plex_albums pa
                             WHERE pa.artist_key = releases.plex_key
                               AND pa.norm_title = releases.norm_title)`);
  return ownedCount();
}

/** Releases already held, as last read from Plex. */
export function ownedCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM releases WHERE owned = 1').get() as { n: number }).n;
}

/** Episodes on the home server, as last read from Plex. */
export function localEpisodeCount(): number {
  return (db.prepare('SELECT COUNT(*) AS n FROM local_episodes').get() as { n: number }).n;
}
