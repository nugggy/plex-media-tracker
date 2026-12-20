import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Its own throwaway database, since importing trending opens one.
process.env.PLEX_TRACKER_DATA_DIR = mkdtempSync(join(tmpdir(), 'pmt-trending-'));
const { pickArtistMatch, mergeHidden, albumInLibrary } = await import('../src/trending.ts');

/* ------------------------------------------------------- artist resolution */

const mb = (name: string, score = 100, id = name.toLowerCase()) => ({ id, name, score });

test('the artist whose name matches is chosen', () => {
  const picked = pickArtistMatch([mb('Someone Else'), mb('Riley Green')], 'Riley Green');
  assert.equal(picked, 'riley green');
});

test('case and punctuation in the chart name do not matter', () => {
  assert.equal(pickArtistMatch([mb('Morgan Wallen')], 'MORGAN WALLEN!'), 'morgan wallen');
});

test('a weak MusicBrainz score is refused rather than guessed at', () => {
  assert.equal(pickArtistMatch([mb('Riley Green', 40)], 'Riley Green'), null);
});

test('no candidate at all gives nothing rather than throwing', () => {
  assert.equal(pickArtistMatch([], 'Riley Green'), null);
});

test('a name that does not match is refused even when it scores well', () => {
  assert.equal(pickArtistMatch([mb('Riley Greene')], 'Riley Green'), null);
});

test('a score exactly on the threshold is accepted', () => {
  assert.equal(pickArtistMatch([mb('Riley Green', 70)], 'Riley Green'), 'riley green');
});

test('a score one below the threshold is refused', () => {
  assert.equal(pickArtistMatch([mb('Riley Green', 69)], 'Riley Green'), null);
});

/* ------------------------------------------------------------ hidden rows */

const stored = (over: Record<string, unknown> = {}) => ({
  kind: 'album',
  id: '1',
  rank: 1,
  title: 'A Record',
  subtitle: 'An Artist',
  release_date: '2026-09-01',
  thumb: null,
  link: null,
  rating_key: null,
  guid: null,
  mbid: null,
  tracked: false,
  in_library: false,
  ...over,
});

test('a row the user hid is dropped after a rebuild', () => {
  const rows = mergeHidden([stored()], new Set(['album:1']));
  assert.equal(rows.length, 0);
});

test('hiding one row leaves the others alone', () => {
  const rows = mergeHidden([stored(), stored({ id: '2' })], new Set(['album:1']));
  assert.deepEqual(rows.map((r) => r.id), ['2']);
});

test('the same id under a different kind is a different row', () => {
  const rows = mergeHidden([stored({ kind: 'movie' })], new Set(['album:1']));
  assert.equal(rows.length, 1);
});

/* ------------------------------------------------------- album ownership */

// Raw, unnormalised titles, exactly as plex_albums.title holds them: the
// ownership check normalises them itself, and it needs the original bracket
// text to do that (see the LibraryArtist comment in src/trending.ts).
const realArtist = (titles: string[]) => ({
  plexKey: '12345',
  albumTitles: new Set(titles),
});

test('a title that only differs by case and punctuation still matches', () => {
  const artist = realArtist(['One Thing At A Time']);
  assert.equal(albumInLibrary("ONE THING AT A TIME!!", artist), true);
});

test('a deluxe edition in the library matches the plain chart title', () => {
  const artist = realArtist(['Chief (Deluxe Edition)']);
  assert.equal(albumInLibrary('Chief', artist), true);
});

test('a remastered edition in the library matches the plain chart title', () => {
  const artist = realArtist(['Chief (Remastered)']);
  assert.equal(albumInLibrary('Chief', artist), true);
});

// The actual finding this change fixes: a live album, or a soundtrack, is
// not the studio record the chart is naming, and must not tick as owned.
test('a live album in the library does NOT match the plain chart title', () => {
  const artist = realArtist(['Chief (Live)']);
  assert.equal(albumInLibrary('Chief', artist), false);
});

test('a soundtrack in the library does NOT match the plain chart title', () => {
  const artist = realArtist(['Golden Hour (Original Soundtrack)']);
  assert.equal(albumInLibrary('Golden Hour', artist), false);
});

test('an artist with no albums at all never matches', () => {
  const artist = realArtist([]);
  assert.equal(albumInLibrary('Chief', artist), false);
});

test('a chart title with no matching album in the library is refused', () => {
  const artist = realArtist(['Chief', 'If I Know Me']);
  assert.equal(albumInLibrary('One Thing At A Time', artist), false);
});

test('no resolved artist at all, standing in for a null mbid, is refused', () => {
  assert.equal(albumInLibrary('Chief', null), false);
});

test('a manually watched artist is refused even if it somehow carries album rows', () => {
  const artist = { plexKey: 'manual:abc123', albumTitles: new Set(['Chief']) };
  assert.equal(albumInLibrary('Chief', artist), false);
});

/* ----------------------------------------------------- singles are gone */

test('there is no singles chart any more, and stored single rows are cleared', async () => {
  const { db } = await import('../src/db.ts');
  const { builtAt, listTrending } = await import('../src/trending.ts');
  db.exec(`INSERT OR REPLACE INTO trending_items (kind, id, rank, title, built_at)
           VALUES ('album', 'a1', 1, 'An album', '2026-10-01T00:00:00.000Z')`);
  assert.deepEqual(Object.keys(builtAt()).sort(), ['album', 'movie', 'show', 'song']);
  assert.equal(listTrending().some((r) => (r.kind as string) === 'single'), false);
  assert.equal(
    (db.prepare("SELECT COUNT(*) AS n FROM trending_items WHERE kind = 'single'").get() as { n: number }).n,
    0,
  );
});

/* ------------------------------------------------------ Billboard top 40 */

const { parseBillboardChart, leadArtist, chartArtists } = await import('../src/trending.ts');

/** One chart row, shaped like Billboard's page, artwork lazy-loaded or not. */
function billboardRow(title: string, artists: string, art: string, lazy = false, debut = '2026-08-22'): string {
  const img = lazy
    ? `<img class="c-lazy-image__img" src="https://www.billboard.com/assets/lazyload-fallback.gif" data-lazy-src="${art}" alt="">`
    : `<img class="c-lazy-image__img" src="${art}" alt="">`;
  return `<div class="o-chart-results-list-row-container"><ul><li><span>1</span></li>
    <li><div>${img}</div></li>
    <li><ul><li><h3 id="title-of-a-story" class="c-title a-no-trucate"> ${title} </h3>
    <span class="c-label a-no-trucate"> ${artists} </span></li></ul></li></ul>
    <div data-detail="1"><h3 id="" class="c-title">Debut Position</h3>
    <h4 id="title-of-a-story" class="c-title">Debut Chart Date</h4>
    <span><a href="https://www.billboard.com/charts/country-airplay/${debut}/">08/22/26</a></span></div></div>`;
}

const chartPage = [
  billboardRow(
    'Jaded',
    '<a href="https://www.billboard.com/artist/koe-wetzel/">Koe Wetzel</a> &amp; <a href="#">Ella Langley</a>',
    'https://charts-static.billboard.com/img/2026/08/jaded-180x180.jpg',
  ),
  billboardRow(
    'Get To Drinkin&#039;',
    'Zach John King',
    'https://charts-static.billboard.com/img/2026/03/zjk-180x180.jpg',
    true,
  ),
  billboardRow('Say So', 'Dan + Shay', 'https://example.com/not-billboard.jpg'),
].join('\n');

test('a Billboard chart page becomes ranked rows of the kind asked for', () => {
  const rows = parseBillboardChart(`<html>${chartPage}</html>`, 'song');
  assert.deepEqual(
    rows.map((r) => [r.kind, r.rank, r.title, r.subtitle]),
    [
      ['song', 1, 'Jaded', 'Koe Wetzel & Ella Langley'],
      ['song', 2, "Get To Drinkin'", 'Zach John King'],
      ['song', 3, 'Say So', 'Dan + Shay'],
    ],
  );
  assert.equal(rows[0]!.link, 'https://www.billboard.com/charts/country-airplay/?rank=1');
  const albums = parseBillboardChart(chartPage, 'album');
  assert.equal(albums[0]!.kind, 'album');
  assert.equal(albums[0]!.link, 'https://www.billboard.com/charts/country-albums/?rank=1');
});

test('the week a record first charted stands in for its release date', () => {
  const page = billboardRow('Rudolph', 'Gene Autry', 'x', false, '2017-12-16');
  assert.equal(parseBillboardChart(page, 'album')[0]!.release_date, '2017-12-16');
});

test('a row with no debut date has no date rather than a wrong one', () => {
  const page = billboardRow('New', 'Someone', 'x').replace(/Debut Chart Date[\s\S]*?<\/a>/, '');
  assert.equal(parseBillboardChart(page, 'album')[0]!.release_date, null);
});

test('lazy-loaded Billboard artwork is found, and artwork from anywhere else is dropped', () => {
  const rows = parseBillboardChart(chartPage, 'song');
  assert.equal(rows[1]!.thumb, 'https://charts-static.billboard.com/img/2026/03/zjk-180x180.jpg');
  assert.equal(rows[2]!.thumb, null);
});

test('the chart stops at the top 40', () => {
  const page = Array.from({ length: 60 }, (_, i) => billboardRow(`Song ${i + 1}`, 'Someone', 'x')).join('');
  const rows = parseBillboardChart(page, 'album');
  assert.equal(rows.length, 40);
  assert.equal(rows[39]!.title, 'Song 40');
});

test('a page whose layout has changed gives no rows rather than wrong ones', () => {
  assert.deepEqual(parseBillboardChart('<html><h3>Jaded</h3></html>', 'song'), []);
});

test('a duet or feature is watched through its first artist, after trying the whole credit', () => {
  assert.equal(leadArtist('Koe Wetzel & Ella Langley'), 'Koe Wetzel');
  assert.equal(leadArtist('Morgan Wallen Featuring Tate McRae'), 'Morgan Wallen');
  assert.equal(leadArtist('Luke Combs'), 'Luke Combs');
  assert.deepEqual(chartArtists('Brooks & Dunn'), ['Brooks & Dunn', 'Brooks']);
  assert.deepEqual(chartArtists('Dan + Shay'), ['Dan + Shay']);
});
