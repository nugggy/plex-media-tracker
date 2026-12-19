import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// Its own throwaway database, since a job remembers how long it took.
process.env.PLEX_TRACKER_DATA_DIR = mkdtempSync(join(tmpdir(), 'pmt-jobs-'));
const { createJob, progressBoard, stepOf } = await import('../src/jobs.ts');
const { mapLimit } = await import('../src/pool.ts');
const { pagedSection, laterPageStarts } = await import('../src/plex.ts');
const { getSetting, setSetting } = await import('../src/db.ts');

test('a job reports its count and stage as well as its line', () => {
  const job = createJob();
  job.begin('Starting');
  job.say('Artist details, 4 of 100: Zach Bryan', 3, 100);
  const p = job.progress();
  assert.equal(p.running, true);
  assert.equal(p.done, 3);
  assert.equal(p.total, 100);
  assert.equal(p.step, 'Artist details');
  assert.ok(p.startedAt);
});

test('a line with no count keeps the last count', () => {
  const job = createJob();
  job.begin('Starting');
  job.say('Counting', 5, 10);
  job.say('Still going');
  assert.equal(job.progress().done, 5);
});

test('a job offers the last good run as the time to expect', () => {
  setSetting('last_duration_job_test-timed', '42');
  const job = createJob('test-timed');
  job.begin('Starting');
  assert.equal(job.progress().expectedSeconds, 42);
});

test('a job with no history expects nothing', () => {
  const job = createJob('test-new');
  job.begin('Starting');
  assert.equal(job.progress().expectedSeconds, null);
});

test('a failed run is not remembered as the time to expect', () => {
  const job = createJob('test-failed');
  job.begin('Starting');
  job.end('Failed', false);
  assert.equal(getSetting('last_duration_job_test-failed'), '');
  assert.equal(job.progress().running, false);
  assert.ok(job.progress().finishedAt);
});

test('the same job can be timed under a different name per run', () => {
  setSetting('last_duration_job_lyrics-save', '7');
  setSetting('last_duration_job_lyrics-find', '600');
  const job = createJob();
  job.begin('Saving', undefined, 'lyrics-save');
  assert.equal(job.progress().expectedSeconds, 7);
  job.end('ok', true);
  job.begin('Finding', undefined, 'lyrics-find');
  assert.equal(job.progress().expectedSeconds, 600);
});

test('parts running together are joined, with their counts summed', () => {
  const said: [string, number | undefined, number | undefined][] = [];
  const board = progressBoard((m, d, t) => said.push([m, d, t]));
  const music = board('music');
  const films = board('films');
  music('Music suggestions, 1 of 40: A', 1, 40);
  films('Film suggestions, 3 of 20: B', 3, 20);
  assert.deepEqual(said.at(-1), ['Music suggestions, 1 of 40: A · Film suggestions, 3 of 20: B', 4, 60]);
  films.clear();
  assert.deepEqual(said.at(-1), ['Music suggestions, 1 of 40: A', 1, 40]);
});

test('the stage of a joined line names every part', () => {
  assert.equal(
    stepOf('Music suggestions, 1 of 40: A · Matching films, 2 of 9: B'),
    'Music suggestions · Matching films',
  );
  assert.equal(stepOf('Starting'), 'Starting');
});

test('the pool keeps results in order and never runs more than its limit', async () => {
  let running = 0;
  let most = 0;
  const out = await mapLimit([30, 5, 20, 1, 10, 2], 3, async (ms, i) => {
    running += 1;
    most = Math.max(most, running);
    await new Promise((r) => setTimeout(r, ms));
    running -= 1;
    return i * 10;
  });
  assert.deepEqual(out, [0, 10, 20, 30, 40, 50]);
  assert.equal(most, 3);
});

test('the pool copes with nothing to do', async () => {
  assert.deepEqual(await mapLimit([], 4, async () => 1), []);
});

test('pages after the first start where the total says', () => {
  assert.deepEqual(laterPageStarts(1700, 500), [500, 1000, 1500]);
  assert.deepEqual(laterPageStarts(500, 500), []);
});

test('a section with a total is read a few pages at a time, in order', async () => {
  const items = Array.from({ length: 1234 }, (_, i) => i);
  let inFlight = 0;
  let most = 0;
  const got = await pagedSection(async (start, size) => {
    inFlight += 1;
    most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, start === 0 ? 1 : 10));
    inFlight -= 1;
    return { items: items.slice(start, start + size), totalSize: items.length };
  }, 100);
  assert.deepEqual(got, items);
  assert.ok(most > 1, 'later pages overlapped');
});

test('a section without a total is walked a page at a time', async () => {
  const items = Array.from({ length: 250 }, (_, i) => i);
  const starts: number[] = [];
  const got = await pagedSection(async (start, size) => {
    starts.push(start);
    return { items: items.slice(start, start + size) };
  }, 100);
  assert.deepEqual(got, items);
  assert.deepEqual(starts, [0, 100, 200]);
});
