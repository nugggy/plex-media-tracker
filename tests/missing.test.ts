import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

process.env.PLEX_TRACKER_DATA_DIR = mkdtempSync(join(tmpdir(), 'pmt-missing-'));
const { db } = await import('../src/db.ts');
await import('../src/episodes.ts'); // adds the air_source column
const { missingEpisodes } = await import('../src/library.ts');

const NOW = '2026-09-01T00:00:00.000Z';

function show(key: string, title: string, held: number[]) {
  const guid = `plex://show/${key}`;
  db.prepare(
    `INSERT INTO watchlist_items (rating_key, guid, type, title, first_seen_at)
     VALUES (?, ?, 'show', ?, ?)`,
  ).run(key, guid, title, NOW);
  db.prepare('INSERT INTO library_guids (guid, type, title) VALUES (?, ?, ?)').run(guid, 'show', title);
  for (const n of held) {
    db.prepare('INSERT INTO local_episodes (show_guid, season, episode) VALUES (?, 1, ?)').run(guid, n);
  }
}

function episode(key: string, n: number, source: string, dismissed = 0) {
  const title = key[0]!.toUpperCase() + key.slice(1);
  db.prepare(
    `INSERT INTO episodes (rating_key, show_key, show_title, season, episode, title, air_date,
                           first_seen_at, dismissed, air_source)
     VALUES (?, ?, ?, 1, ?, ?, '2026-08-01', ?, ?, ?)`,
  ).run(`${key}-${n}`, key, title, n, `Episode ${n}`, NOW, dismissed, source);
}

const aired = (title: string) =>
  missingEpisodes().find((m) => m.show === title && m.reason === 'aired')?.missing ?? [];

test('an aired episode on file with a real date and not on the server is reported', () => {
  show('real', 'Real', [1]);
  episode('real', 1, 'tvmaze');
  episode('real', 2, 'tvmaze');
  assert.deepEqual(aired('Real'), [2]);
});

test('an estimated date still counts for a show TVMaze does not carry', () => {
  show('absent', 'Absent', [1]);
  episode('absent', 1, 'estimated');
  episode('absent', 2, 'estimated');
  assert.deepEqual(aired('Absent'), [2]);
});

test('a placeholder TVMaze has never heard of, for a show it carries, is not missing', () => {
  show('scrubs', 'Scrubs', [1, 2]);
  episode('scrubs', 1, 'tvmaze');
  episode('scrubs', 2, 'tvmaze');
  episode('scrubs', 3, 'estimated');
  assert.deepEqual(aired('Scrubs'), []);
});

test('a dismissed episode is not reported as missing', () => {
  show('gone', 'Gone', [1]);
  episode('gone', 1, 'tvmaze');
  episode('gone', 2, 'tvmaze', 1);
  assert.deepEqual(aired('Gone'), []);
});
