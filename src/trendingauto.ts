/**
 * Keeping the Trending charts current without a button press. Films and
 * shows are weekly charts, so each is rebuilt once it is more than a week
 * old. The two Billboard country charts are read daily, so a new week's chart
 * shows the day Billboard publishes it. A rebuild starts on its own when the
 * app starts, when the Trending tab is opened, and on the NAS every fifteen
 * minutes, and it rebuilds only the charts that are due.
 *
 * Shared by the PC server and the phone: both start through startup.ts and
 * both answer the tab through api.ts, so neither needs its own copy.
 */
import { getSetting, isConfigured, setSetting } from './db.ts';
import { createJob } from './jobs.ts';
import { builtAt, buildTrending, ALL_TRENDING_KINDS, type TrendingKind } from './trending.ts';
import { musicScanRunning } from './scanner.ts';

/**
 * The one trending build, whoever started it. The Build button and the
 * automatic rebuild share it, so the two can never run at once.
 */
export const trendingJob = createJob('trending');

/** The weekly charts are out of date after a week. */
export const TRENDING_MAX_AGE_MS = 7 * 86_400_000;

/** The Billboard country charts are out of date after a day. */
export const COUNTRY_MAX_AGE_MS = 86_400_000;

export function maxAgeMs(kind: TrendingKind): number {
  return kind === 'album' || kind === 'song' ? COUNTRY_MAX_AGE_MS : TRENDING_MAX_AGE_MS;
}

/** After an automatic build fails, this long passes before another is tried. */
export const TRENDING_RETRY_GAP_MS = 6 * 3_600_000;

/** When the last automatic build ended badly. Kept so a restart does not retry at once. */
const FAILED_AT = 'trending_auto_failed_at';

/**
 * The charts that can be built at all. Films and shows need a TMDB key, and
 * without one they are never built, so counting them would call the charts
 * stale forever and rebuild them on every visit to the tab.
 */
export function buildableKinds(hasTmdbKey: boolean): TrendingKind[] {
  return hasTmdbKey ? [...ALL_TRENDING_KINDS] : ALL_TRENDING_KINDS.filter((k) => k !== 'movie' && k !== 'show');
}

/** The charts that can be built and are missing or older than their own limit. */
export function staleKinds(
  at: Partial<Record<TrendingKind, string | null>>,
  hasTmdbKey: boolean,
  now: number = Date.now(),
): TrendingKind[] {
  return buildableKinds(hasTmdbKey).filter((kind) => {
    const stamp = at[kind];
    if (!stamp) return true;
    const built = Date.parse(stamp);
    if (Number.isNaN(built)) return true;
    // A build stamped in the future means the clock moved; trust nothing.
    const age = now - built;
    return age < 0 || age > maxAgeMs(kind);
  });
}

/** True when any chart that can be built is missing or older than its limit. */
export function trendingStale(
  at: Partial<Record<TrendingKind, string | null>>,
  hasTmdbKey: boolean,
  now: number = Date.now(),
): boolean {
  return staleKinds(at, hasTmdbKey, now).length > 0;
}

export interface AutoBuildInput {
  stale: boolean;
  configured: boolean;
  /** A trending build, automatic or from the button, is already running. */
  building: boolean;
  /** A full scan or Artists check is using MusicBrainz. */
  scanning: boolean;
  /** When the last automatic build failed, or '' when none has. */
  lastFailureAt: string;
  now?: number;
}

/**
 * Whether to start an automatic rebuild now. Pure, so every rule can be
 * tested without a network.
 *
 * MusicBrainz is shared through one queue in musicbrainz.ts that spaces every
 * request a second apart whoever makes it, so running alongside a scan could
 * never break the rate limit. It would still slow the scan, which can be many
 * minutes of MusicBrainz work already, so an automatic build waits for the
 * next start or visit to the tab instead. A quick refresh uses no
 * MusicBrainz, so it does not hold a build back. The Build button is not
 * subject to any of this: a press is a deliberate choice.
 */
export function shouldAutoBuild(input: AutoBuildInput): boolean {
  if (!input.stale || !input.configured || input.building || input.scanning) return false;
  const failed = Date.parse(input.lastFailureAt);
  if (!Number.isNaN(failed)) {
    const since = (input.now ?? Date.now()) - failed;
    // A failure in the future means the clock moved, so it is not trusted to
    // hold builds back.
    if (since >= 0 && since < TRENDING_RETRY_GAP_MS) return false;
  }
  return true;
}

function hasTmdbKey(): boolean {
  return getSetting('tmdb_api_key').trim() !== '';
}

/** Whether the charts the tab shows are out of date right now. */
export function trendingIsStale(): boolean {
  return trendingStale(builtAt(), hasTmdbKey());
}

/**
 * Starts a build of `kinds` in the background on the shared job. Each mix of
 * charts is timed on its own, since the daily top 40 alone takes seconds and
 * every chart together takes minutes. Throws when a build is already running.
 */
export function startTrendingBuild(
  kinds: TrendingKind[],
  done?: (message: string) => boolean,
): void {
  const as = kinds.length === ALL_TRENDING_KINDS.length ? 'trending' : `trending-${[...kinds].sort().join('-')}`;
  trendingJob.begin('Starting', 'Trending is already being built.', as);
  void buildTrending((m, d, t) => trendingJob.say(m, d, t), kinds)
    .then((r) => trendingJob.end(r.message, done ? done(r.message) : true))
    .catch((e: Error) => {
      done?.(e.message);
      trendingJob.end(`Failed: ${e.message}`, false);
    });
}

/**
 * Starts a rebuild in the background when the charts are out of date and
 * nothing stands in the way. Returns at once either way; true when one began.
 *
 * buildTrending catches each source's failure itself so the other charts
 * still build, which means it rarely throws. A build that ends with the
 * charts still out of date is therefore treated as failed too, since that is
 * what would otherwise be retried on every visit to the tab.
 */
export function maybeAutoBuildTrending(): boolean {
  const due = staleKinds(builtAt(), hasTmdbKey());
  const go = shouldAutoBuild({
    stale: due.length > 0,
    configured: isConfigured(),
    building: trendingJob.progress().running,
    scanning: musicScanRunning(),
    lastFailureAt: getSetting(FAILED_AT),
  });
  if (!go) return false;

  startTrendingBuild(due, () => {
    // Only what was due is judged: a chart that was not asked for cannot
    // have failed to build.
    const ok = staleKinds(builtAt(), hasTmdbKey()).every((k) => !due.includes(k));
    if (!ok) setSetting(FAILED_AT, new Date().toISOString());
    return ok;
  });
  return true;
}
