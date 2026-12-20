/**
 * The What's new page, read from CHANGELOG.md at the top of the project. The
 * file is the one record of what each release changed, so the page and the
 * repository can never disagree.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export interface Release {
  version: string;
  /** As written in the file, such as "20 December 2026". */
  date: string;
  changes: string[];
}

const CHANGELOG_PATH = fileURLToPath(new URL('../CHANGELOG.md', import.meta.url));

/**
 * Releases, newest first, from the file's text. A release is a "## 2.1.0
 * (20 December 2026)" heading; each change is a "- " line, with any indented
 * lines after it folded into the same change. Anything else is ignored.
 */
export function parseChangelog(text: string): Release[] {
  const releases: Release[] = [];
  let current: Release | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const heading = raw.match(/^##\s+(\d+\.\d+\.\d+)\s*(?:\(([^)]*)\))?\s*$/);
    if (heading) {
      current = { version: heading[1]!, date: heading[2]?.trim() ?? '', changes: [] };
      releases.push(current);
      continue;
    }
    if (!current) continue;
    const item = raw.match(/^-\s+(.*)$/);
    if (item) {
      current.changes.push(item[1]!.trim());
    } else if (/^\s+\S/.test(raw) && current.changes.length > 0) {
      const last = current.changes.length - 1;
      current.changes[last] = `${current.changes[last]} ${raw.trim()}`;
    }
  }
  return releases;
}

/** Read once and kept, since the file only changes with a new release. */
let cache: Release[] | null = null;

export function changelog(): Release[] {
  if (!cache) {
    try {
      cache = parseChangelog(readFileSync(CHANGELOG_PATH, 'utf8'));
    } catch {
      // A copy of the app without the file simply has no history to show.
      cache = [];
    }
  }
  return cache;
}
