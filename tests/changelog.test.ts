import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseChangelog, changelog } from '../src/changelog.ts';
import { APP_VERSION } from '../src/version.ts';

test('releases are read from headings, with wrapped lines folded into one change', () => {
  const text = [
    '# Changelog',
    '',
    'Some words that are not a release.',
    '',
    '## 2.1.0 (20 December 2026)',
    '',
    '- First change, which runs',
    '  over two lines.',
    '- Second change.',
    '',
    '## 2.0.8 (5 December 2026)',
    '',
    '- Only change.',
  ].join('\r\n');
  assert.deepEqual(parseChangelog(text), [
    {
      version: '2.1.0',
      date: '20 December 2026',
      changes: ['First change, which runs over two lines.', 'Second change.'],
    },
    { version: '2.0.8', date: '5 December 2026', changes: ['Only change.'] },
  ]);
});

test('a release heading without a date still counts', () => {
  assert.deepEqual(parseChangelog('## 1.0.0\n- Hello.'), [{ version: '1.0.0', date: '', changes: ['Hello.'] }]);
});

test('the changelog opens with this version, so no release ships without an entry', () => {
  const releases = changelog();
  assert.equal(releases[0]?.version, APP_VERSION);
  assert.ok(releases[0]!.changes.length > 0, 'the newest release lists its changes');
});

test('every release in the changelog has a date and at least one change, newest first', () => {
  const releases = changelog();
  const asNumber = (v: string) => v.split('.').reduce((n, part) => n * 1000 + Number(part), 0);
  for (let i = 0; i < releases.length; i += 1) {
    const r = releases[i]!;
    assert.match(r.date, /^\d{1,2} [A-Z][a-z]+ \d{4}$/, `${r.version} has a date like 20 December 2026`);
    assert.ok(r.changes.length > 0, `${r.version} lists its changes`);
    if (i > 0) assert.ok(asNumber(releases[i - 1]!.version) > asNumber(r.version), `${r.version} is in order`);
  }
});
