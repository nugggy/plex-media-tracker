import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const dockerfile = readFileSync(new URL('Dockerfile', root), 'utf8');
const ignore = readFileSync(new URL('.dockerignore', root), 'utf8')
  .split(/\r?\n/)
  .map((l) => l.trim())
  .filter(Boolean);

/**
 * .dockerignore shuts everything out and lets back in only what is named, so
 * a file copied in the Dockerfile but not named there breaks the image build.
 * 2.1.1's image failed exactly this way over CHANGELOG.md.
 */
test('everything the Dockerfile copies is let through .dockerignore', () => {
  assert.equal(ignore[0], '*', '.dockerignore starts by shutting everything out');
  const sources = [...dockerfile.matchAll(/^COPY\s+(\S+)\s+\S+\s*$/gm)].map((m) => m[1]!);
  assert.ok(sources.length > 0, 'the Dockerfile copies something');
  for (const source of sources) {
    const allowed = ignore.some((line) => line === `!${source}` || line === `!${source}/**`);
    assert.ok(allowed, `${source} is copied by the Dockerfile but not let through .dockerignore`);
  }
});
