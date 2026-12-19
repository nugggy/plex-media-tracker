/**
 * How far along something is and roughly how long it has left, worked out
 * the same way everywhere: the sync strip, the build jobs and the loading bar.
 *
 * Two things feed the estimate. A count (artists checked so far) gives a pace,
 * once it has moved a couple of times. The last good run of the same kind
 * gives an expectation before any count has moved. Neither is exact, so the
 * wording always says "about".
 */

import { el } from './dom.js';

/** Minutes and hours, for the long jobs. */
export function formatDuration(seconds) {
  if (seconds < 60) return 'under a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

/** Seconds as well, for things that take moments. */
export function shortDuration(seconds) {
  if (seconds < 60) return `${Math.max(1, Math.ceil(seconds))} s`;
  return formatDuration(seconds);
}

/**
 * Seconds left, or null when there is nothing to go on yet. `clock` is an
 * object the caller keeps between polls, holding when the current stage
 * began and its count at that moment, so the pace is the stage's own.
 * `paceWins` says the count is a better guide than the last run, which holds
 * for a stage that is most of the work, such as checking artists.
 */
export function secondsLeft(p, clock, { now = Date.now(), paceWins = false } = {}) {
  const elapsed = (now - Date.parse(p.startedAt)) / 1000;
  const stage = p.phase ?? p.step ?? '';
  if (clock.at === undefined || clock.stage !== stage || p.done < clock.done) {
    Object.assign(clock, { stage, at: now, done: p.done });
  }
  let paced = null;
  const counted = p.done - clock.done;
  const stageSeconds = (now - clock.at) / 1000;
  if (p.total > 0 && counted >= 2 && stageSeconds >= 5) {
    paced = ((p.total - p.done) * stageSeconds) / counted;
  }
  if (paceWins && paced !== null) return paced;
  if (p.expectedSeconds) return Math.max(p.expectedSeconds - elapsed, paced ?? 0);
  return paced;
}

/** The line under a bar: time so far, and about how long is left. */
export function timeLeftText(p, clock, options) {
  const now = options?.now ?? Date.now();
  const elapsed = (now - Date.parse(p.startedAt)) / 1000;
  const left = secondsLeft(p, clock, options);
  const soFar = `${shortDuration(elapsed)} so far`;
  if (left === null) return `${soFar}. Working out how long is left.`;
  if (left < 15) {
    // Past the last run's time with no count to say otherwise.
    if (p.expectedSeconds && elapsed > p.expectedSeconds * 1.25 && !(p.total > 0)) {
      return `${soFar}. Taking longer than last time (${shortDuration(p.expectedSeconds)}).`;
    }
    return `${soFar}. Nearly done.`;
  }
  return `${soFar}. About ${shortDuration(left)} to go, roughly ${shortDuration(elapsed + left)} in all.`;
}

/**
 * How full the bar is, from 0 to 1. A count is the truest measure; failing
 * that, time against the last run, held short of full so it never claims to
 * be done; failing both, a sliver to show something is moving.
 */
export function fraction(p, now = Date.now()) {
  if (p.total > 0) return Math.min(1, p.done / p.total);
  if (p.expectedSeconds && p.startedAt) {
    const elapsed = (now - Date.parse(p.startedAt)) / 1000;
    return Math.min(0.95, elapsed / p.expectedSeconds);
  }
  return 0.04;
}

/**
 * A job's progress drawn into `holder`: what it is doing, a bar, the count,
 * time so far and time left. Hidden when the job is not running. `clock` is
 * kept by the caller between polls, as for secondsLeft.
 */
export function renderJobProgress(holder, p, clock) {
  if (!p?.running || !p.startedAt) {
    holder.hidden = true;
    holder.replaceChildren();
    for (const key of Object.keys(clock)) delete clock[key];
    return;
  }
  // Built once and then updated, so the bar slides rather than redrawing.
  if (!holder.querySelector('.bar-fill')) {
    holder.replaceChildren(
      el('div', { class: 'progress-head' }, el('span', { class: 'js-step' }), el('span', { class: 'muted js-count' })),
      el('div', { class: 'bar' }, el('div', { class: 'bar-fill' })),
      el('div', { class: 'small progress-eta js-eta' }),
      el('div', { class: 'js-lines' }),
    );
  }
  const lines = (p.message || 'Working').split(' · ');
  holder.querySelector('.js-step').textContent = p.step || lines[0];
  holder.querySelector('.js-count').textContent = p.total ? `${p.done} of ${p.total}` : '';
  holder.querySelector('.bar-fill').style.width = `${Math.round(fraction(p) * 100)}%`;
  holder.querySelector('.js-eta').textContent = timeLeftText(p, clock);
  holder
    .querySelector('.js-lines')
    .replaceChildren(...lines.map((line) => el('div', { class: 'muted small progress-current' }, line)));
  holder.hidden = false;
}
