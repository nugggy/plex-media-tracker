/**
 * The version in the header, and the What's new page it opens. The history
 * comes from CHANGELOG.md on the server, so it always matches the release.
 */

import { $, banner, el } from '../lib/dom.js';
import { api } from '../lib/api.js';

/**
 * The header's version. On the phone the app and the server are updated
 * separately, so when they differ both are named, which is the hint that one
 * of them wants updating.
 */
export function showVersion(serverVersion) {
  const btn = $('#version-btn');
  if (!btn || !serverVersion) return;
  const appVersion = window.pmtClient?.appVersion ?? null;
  btn.textContent =
    appVersion && appVersion !== serverVersion
      ? `App v${appVersion} · server v${serverVersion}`
      : `v${serverVersion}`;
  btn.setAttribute(
    'aria-label',
    appVersion && appVersion !== serverVersion
      ? `App version ${appVersion}, server version ${serverVersion}. What's new`
      : `Version ${serverVersion}. What's new`,
  );
  btn.hidden = false;
}

export async function loadChangelog() {
  try {
    const { version, releases } = await api('/api/changelog');
    $('#changelog-intro').textContent = releases.length
      ? `You are on version ${version}. Every release, newest first.`
      : 'The list of changes is not included in this copy of the app.';
    $('#changelog-list').replaceChildren(...releases.map((r) => releaseBlock(r, r.version === version)));
  } catch (err) {
    banner(err.message);
  }
}

function releaseBlock(r, current) {
  return el(
    'section',
    { class: `changelog-release${current ? ' is-current' : ''}` },
    el(
      'h3',
      { class: 'changelog-version' },
      `Version ${r.version}`,
      current ? el('span', { class: 'tag held' }, 'This version') : null,
      r.date ? el('span', { class: 'muted small' }, r.date) : null,
    ),
    el('ul', { class: 'changelog-changes' }, ...r.changes.map((c) => el('li', {}, c))),
  );
}
