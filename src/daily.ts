/** The daily challenge: one shared run per UTC date, and one attempt at it per device. No DOM code. */

/** Dates are 'YYYY-MM-DD' in UTC, so every player changes over at the same moment. */
export const today = (now = Date.now()): string => new Date(now).toISOString().slice(0, 10);

export const isDay = (value: string): boolean => {
  const time = /^\d{4}-\d\d-\d\d$/.test(value) ? Date.parse(value) : NaN;
  return !Number.isNaN(time) && today(time) === value;
};

/** The date in a daily link; '' if it names no usable date; null if it is not a daily link. */
export function readDaily(search: string): string | null {
  const value = new URLSearchParams(search).get('daily');
  return value === null || isDay(value) ? value : '';
}

/** '30 December 2026', or '30 Dec' when short. */
export const dayName = (day: string, short = false): string =>
  new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: short ? 'short' : 'long', ...(short ? {} : { year: 'numeric' }), timeZone: 'UTC',
  }).format(Date.parse(day));

/** Time left until the next challenge, such as '3 h 20 min'. */
export function untilNext(now = Date.now()): string {
  const minutes = Math.ceil((86_400_000 - (now % 86_400_000)) / 60_000);
  const hours = Math.floor(minutes / 60);
  return hours ? `${hours} h ${minutes % 60} min` : `${minutes} min`;
}

/** The random numbers for a day: the same stream for everyone. Changing this changes every challenge. */
export function dailyRandom(day: string): () => number {
  // FNV-1a turns the date into a seed, and mulberry32 draws from it.
  let seed = 0x811c9dc5;
  for (const c of `drone-control ${day}`) seed = Math.imul(seed ^ c.charCodeAt(0), 0x01000193);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// ---- One attempt per device. A soft lock: clearing the browser's storage lifts it. ---

// Still the game's first name, like the seed above: changing either would reset attempts or alter the day's run.
const KEY = 'drone-control-daily';
/** Stands in when storage is blocked, so the lock at least lasts until the page closes. */
let memory: string | null = null;

/** The score of this device's attempt on that day, or null if it has not been used. */
export function readAttempt(day: string): number | null {
  let saved = memory;
  try {
    saved = localStorage.getItem(KEY) ?? memory;
  } catch { /* Storage can be blocked. */ }
  try {
    const attempt = JSON.parse(saved ?? 'null');
    return attempt?.day === day && Number.isInteger(attempt.score) ? attempt.score : null;
  } catch {
    return null;
  }
}

/** Saved at take-off and after every landing, so reloading cannot buy a second attempt. */
export function saveAttempt(day: string, score: number): void {
  memory = JSON.stringify({ day, score });
  try {
    localStorage.setItem(KEY, memory);
  } catch { /* As above. */ }
}
