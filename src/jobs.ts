import { getSetting, setSetting } from './db.ts';

/**
 * A background job the page starts and then polls: lyrics, suggestions and
 * trending each have one. One at a time per kind, with a line of progress, a
 * count where the work has one, and `ok` false when it ended badly so the
 * banner can turn red. Polled every second or so, so reading it does no
 * database work.
 *
 * A job with a kind remembers how long its last good run took, which is what
 * lets the page say roughly how long is left before any count has moved.
 */
export interface JobProgress {
  running: boolean;
  message: string;
  ok: boolean;
  /** Steps finished and steps known about, summed over every part still running. */
  done: number;
  total: number;
  /** Which stage is under way. The page restarts its pace clock when this changes. */
  step: string;
  startedAt: string | null;
  finishedAt: string | null;
  /** How long the last good run took, in seconds, or null before there has been one. */
  expectedSeconds: number | null;
}

/** What a job's work reports through: a line, and optionally how far through a count it is. */
export type Say = (message: string, done?: number, total?: number) => void;

export interface Job {
  progress(): JobProgress;
  /**
   * Throws when one is already running, so two can never overlap. `as` times
   * this run under its own name, for a job that does more than one kind of work.
   */
  begin(message: string, busy?: string, as?: string): void;
  say: Say;
  end(message: string, ok: boolean): void;
}

function durationKey(kind: string): string {
  return `last_duration_job_${kind}`;
}

export function createJob(kind?: string): Job {
  let timedAs = kind;
  const state: JobProgress = {
    running: false,
    message: '',
    ok: true,
    done: 0,
    total: 0,
    step: '',
    startedAt: null,
    finishedAt: null,
    expectedSeconds: null,
  };
  return {
    progress: () => ({ ...state }),
    begin(message, busy = 'That job is already running.', as) {
      if (state.running) throw new Error(busy);
      timedAs = as ?? kind;
      const expected = timedAs ? Number(getSetting(durationKey(timedAs))) : 0;
      Object.assign(state, {
        running: true,
        message,
        ok: true,
        done: 0,
        total: 0,
        step: '',
        startedAt: new Date().toISOString(),
        finishedAt: null,
        expectedSeconds: expected > 0 ? expected : null,
      });
    },
    say(message, done, total) {
      state.message = message;
      if (typeof done === 'number' && typeof total === 'number') {
        state.done = done;
        state.total = total;
      }
      state.step = stepOf(message);
    },
    end(message, ok) {
      if (ok && timedAs && state.startedAt) {
        const seconds = Math.round((Date.now() - Date.parse(state.startedAt)) / 1000);
        if (seconds > 0) setSetting(durationKey(timedAs), String(seconds));
      }
      Object.assign(state, { running: false, message, ok, finishedAt: new Date().toISOString() });
    },
  };
}

/**
 * The stage a progress line belongs to: the words before its count or its
 * colon. "Artist details, 4 of 100: Zach Bryan" is the stage "Artist details".
 * A line joined from several parts (see progressBoard) names each part's stage.
 */
export function stepOf(message: string): string {
  return message
    .split(' · ')
    .map((line) => line.split(/[,:]/)[0]!.trim())
    .join(' · ');
}

/**
 * Several parts of one job reporting at once. Each part's line is kept, the
 * lines are joined into one message, and the counts are summed, so the bar
 * moves for whichever part is working rather than jumping between them.
 */
export function progressBoard(say: Say): (part: string) => Say & { clear(): void } {
  const parts = new Map<string, { message: string; done: number; total: number }>();
  const publish = (): void => {
    let done = 0;
    let total = 0;
    for (const p of parts.values()) {
      done += p.done;
      total += p.total;
    }
    say([...parts.values()].map((p) => p.message).join(' · '), done, total);
  };
  return (part) => {
    const fn = ((message: string, done?: number, total?: number) => {
      const before = parts.get(part);
      parts.set(part, {
        message,
        done: typeof done === 'number' ? done : (before?.done ?? 0),
        total: typeof total === 'number' ? total : (before?.total ?? 0),
      });
      publish();
    }) as Say & { clear(): void };
    fn.clear = () => {
      parts.delete(part);
      publish();
    };
    return fn;
  };
}

/**
 * Starts `work` without waiting for it, keeping the job's progress current and
 * catching any failure, since nothing awaits the promise and an unhandled
 * rejection would otherwise escape.
 */
export function runInBackground(
  job: Job,
  work: (say: Say) => Promise<{ message: string }>,
): void {
  job.begin('Starting');
  void work((m, d, t) => job.say(m, d, t))
    .then((r) => job.end(r.message, true))
    .catch((e: Error) => job.end(`Failed: ${e.message}`, false));
}
