/**
 * Play counts, and the owner's private page about them.
 *
 * One row per device, UTC day and mode, with a number of plays. No times, names, addresses or
 * browser details are kept.
 */
import { MODES } from '../src/plays.ts';
import type { Mode } from '../src/plays.ts';
import { today } from '../src/daily.ts';
import type { Env } from './index.ts';

export const PLAYS_TABLE = `CREATE TABLE IF NOT EXISTS plays (
  id TEXT NOT NULL, day TEXT NOT NULL, mode TEXT NOT NULL, plays INTEGER NOT NULL,
  PRIMARY KEY (id, day, mode)) WITHOUT ROWID`;

export const isMode = (value: unknown): value is Mode => MODES.includes(value as Mode);

/** The day is the server's, so a wrong clock on a device cannot misplace a play. */
export async function addPlay(db: Env['DB'], id: string, mode: Mode): Promise<void> {
  await db
    .prepare(`INSERT INTO plays (id, day, mode, plays) VALUES (?1, ?2, ?3, 1)
      ON CONFLICT (id, day, mode) DO UPDATE SET plays = plays + 1`)
    .bind(id, today(), mode).run();
}

export interface Day {
  day: string;
  /** Devices that played: new ones on their first day ever, returning ones on a later day. */
  players: number; new: number; returning: number;
  plays: number; dailyPlays: number;
  /** How many of the day's new devices also played exactly 1 and 7 days later; null until that day is over. */
  day1: number | null; day7: number | null;
}
export interface Retention { returned: number; of: number; rate: number | null }
export interface Stats {
  today: string;
  total: { players: number; plays: number; dailyPlays: number };
  retention: { day1: Retention; day7: Retention };
  /** Newest first. Days without a play are left out. */
  days: Day[];
}

export async function readStats(db: Env['DB'], date = today()): Promise<Stats> {
  const { results } = await db.prepare(`
    WITH device AS (SELECT id, MIN(day) AS first FROM plays GROUP BY id),
    active AS (SELECT id, day, SUM(plays) AS plays, SUM(CASE mode WHEN 'daily' THEN plays ELSE 0 END) AS daily
      FROM plays GROUP BY id, day)
    SELECT a.day, COUNT(*) AS players, SUM(d.first = a.day) AS fresh, SUM(a.plays) AS plays, SUM(a.daily) AS daily,
      SUM(d.first = a.day AND EXISTS (SELECT 1 FROM plays p WHERE p.id = a.id AND p.day = date(a.day, '+1 day'))) AS day1,
      SUM(d.first = a.day AND EXISTS (SELECT 1 FROM plays p WHERE p.id = a.id AND p.day = date(a.day, '+7 days'))) AS day7
    FROM active a JOIN device d ON d.id = a.id GROUP BY a.day ORDER BY a.day DESC`)
    .all<{ day: string; players: number; fresh: number; plays: number; daily: number; day1: number; day7: number }>();

  const over = (day: string, later: number): boolean => today(Date.parse(day) + later * 86_400_000) < date;
  const days = results.map((r): Day => ({
    day: r.day, players: r.players, new: r.fresh, returning: r.players - r.fresh, plays: r.plays, dailyPlays: r.daily,
    day1: over(r.day, 1) ? r.day1 : null, day7: over(r.day, 7) ? r.day7 : null,
  }));
  const sum = (list: Day[], pick: (d: Day) => number): number => list.reduce((n, d) => n + pick(d), 0);
  const retention = (key: 'day1' | 'day7'): Retention => {
    const ripe = days.filter((d) => d[key] !== null);
    const of = sum(ripe, (d) => d.new);
    const returned = sum(ripe, (d) => d[key]!);
    return { returned, of, rate: of ? returned / of : null };
  };
  return {
    today: date,
    total: { players: sum(days, (d) => d.new), plays: sum(days, (d) => d.plays), dailyPlays: sum(days, (d) => d.dailyPlays) },
    retention: { day1: retention('day1'), day7: retention('day7') },
    days,
  };
}

// ---- The page. Everything on it is a number or a date from the database, so nothing needs escaping. ---

const SHOWN = 30;
const count = (n: number): string => n.toLocaleString('en-GB');
const percent = (n: number, of: number): string => `${Math.round((100 * n) / of)}%`;
const label = (day: string): string =>
  new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(Date.parse(day));
const tile = (name: string, value: string, note: string): string =>
  `<div class="tile"><h2>${name}</h2><strong>${value}</strong><p>${note}</p></div>`;

/** A round number at or above n for the top of the chart. */
function ceiling(n: number): number {
  const unit = 10 ** Math.floor(Math.log10(Math.max(n, 1)));
  return Math.max(4, [1, 2, 4, 6, 8, 10].map((k) => k * unit).find((v) => v >= n)!);
}

export function statsPage(stats: Stats): string {
  const known = new Map(stats.days.map((d) => [d.day, d]));
  // The chart and table run over every date, so quiet days show as gaps rather than vanishing.
  const first = stats.days.at(-1)?.day ?? stats.today;
  const days: Day[] = [];
  for (let i = 0; i < SHOWN; i++) {
    const day = today(Date.parse(stats.today) - i * 86_400_000);
    if (day < first) break;
    days.push(known.get(day) ?? { day, players: 0, new: 0, returning: 0, plays: 0, dailyPlays: 0, day1: null, day7: null });
  }
  const now = days[0]!;
  const { day1, day7 } = stats.retention;
  const rate = (name: string, r: Retention, later: string): string => tile(name,
    r.rate === null ? '–' : percent(r.returned, r.of),
    r.rate === null ? 'Not enough days yet' : `${count(r.returned)} of ${count(r.of)} new players came back ${later}`);

  const top = ceiling(Math.max(...days.map((d) => d.players)));
  const part = (kind: string, n: number): string => (n ? `<i class="${kind}" style="height:${(100 * n) / top}%"></i>` : '');
  const chart = [...days].reverse().map((d, i, all) => `<div class="day" tabindex="0">
<div class="bar">${part('new', d.new)}${part('back', d.returning)}</div>
<span class="tip"><b>${label(d.day)}</b><br>${count(d.returning)} returning<br>${count(d.new)} new<br>${count(d.plays)} plays</span>
${i === all.length - 1 || (all.length - 1 - i) % 7 === 0 ? `<small>${label(d.day)}</small>` : ''}</div>`).join('');
  const back = (n: number | null, d: Day): string => (n === null || !d.new ? '–' : `${percent(n, d.new)} <small>(${n})</small>`);
  const rows = days.map((d) => `<tr><th scope="row">${label(d.day)}</th>${
    [count(d.players), count(d.new), count(d.returning), count(d.plays), count(d.dailyPlays), back(d.day1, d), back(d.day7, d)]
      .map((v) => `<td>${v}</td>`).join('')}</tr>`).join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sky Jam stats</title><style>
:root { color-scheme: light dark; --page: #f6f6f6; --card: #fff; --ink: #191919; --soft: #666; --line: #e4e4e4; --back: #257de0; --new: #f47230; }
@media (prefers-color-scheme: dark) { :root { --page: #101010; --card: #191919; --ink: #efefef; --soft: #9c9c9c; --line: #333; --back: #338ced; --new: #e76624; } }
* { box-sizing: border-box; margin: 0; }
body { font: 15px/1.45 system-ui, sans-serif; background: var(--page); color: var(--ink); max-width: 900px; margin: auto; padding: 24px 16px 48px; }
h1 { font-size: 22px; } h2 { font-size: 14px; font-weight: 600; } p, small { color: var(--soft); font-size: 13px; }
.tiles { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; margin: 20px 0 12px; }
@media (min-width: 640px) { .tiles { grid-template-columns: repeat(3, 1fr); } }
.tile, .card { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
.tile strong { display: block; font-size: 30px; line-height: 1.25; }
.card { margin-top: 12px; }
.key { display: flex; gap: 16px; margin: 4px 0 18px; font-size: 13px; color: var(--soft); }
.key i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; }
.key .new, .bar .new { background: var(--new); } .key .back, .bar .back { background: var(--back); }
.plot { position: relative; height: 180px; margin: 0 0 24px 36px; border-bottom: 1px solid var(--line); }
.grid { position: absolute; left: 0; right: 0; border-top: 1px solid var(--line); }
.grid small { position: absolute; right: 100%; margin-right: 8px; transform: translateY(-50%); }
.days { position: absolute; inset: 0; display: flex; justify-content: space-around; }
.day { position: relative; flex: 1; max-width: 48px; height: 100%; outline: none; }
.bar { height: 100%; width: 70%; max-width: 24px; margin: auto; display: flex; flex-direction: column; justify-content: flex-end; gap: 2px; }
.bar i { min-height: 2px; } .bar i:first-child { border-radius: 4px 4px 0 0; }
.day > small { position: absolute; top: 100%; left: 50%; transform: translateX(-50%); margin-top: 4px; white-space: nowrap; font-size: 11px; }
.tip { display: none; position: absolute; z-index: 1; bottom: 100%; left: 50%; transform: translateX(-50%); padding: 6px 10px; white-space: nowrap;
  font-size: 12px; background: var(--card); border: 1px solid var(--line); border-radius: 8px; box-shadow: 0 2px 10px #0003; }
.day:nth-last-child(-n+4) .tip { left: auto; right: 0; transform: none; }
.day:nth-child(-n+4):not(:nth-last-child(-n+4)) .tip { left: 0; transform: none; }
.day:hover .tip, .day:focus .tip { display: block; } .day:focus-visible .bar { outline: 2px solid var(--ink); }
.scroll { overflow-x: auto; }
table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 14px; margin-top: 8px; }
th, td { text-align: right; padding: 7px 8px; border-top: 1px solid var(--line); white-space: nowrap; }
th:first-child { text-align: left; } thead th { border: 0; color: var(--soft); font-size: 12px; font-weight: 600; }
ul { padding-left: 18px; margin-top: 6px; color: var(--soft); font-size: 13px; }
</style></head><body>
<h1>Sky Jam stats</h1><p>Days follow UTC. Today, ${label(stats.today)}, is still counting.</p>
<div class="tiles">
${tile('Players today', count(now.players), `${count(now.new)} new, ${count(now.returning)} returning`)}
${tile('Plays today', count(now.plays), `${count(now.dailyPlays)} daily challenge`)}
${tile('Total players', count(stats.total.players), 'Different devices, all time')}
${tile('Total plays', count(stats.total.plays), `${count(stats.total.dailyPlays)} daily challenge`)}
${rate('Day 1 return rate', day1, 'the next day')}
${rate('Day 7 return rate', day7, '7 days later')}
</div>
<div class="card"><h2>Players per day</h2>
<div class="key"><span><i class="back"></i>Returning</span><span><i class="new"></i>New</span></div>
<div class="plot">${[1, 0.5].map((at) => `<div class="grid" style="top:${100 - at * 100}%"><small>${count(top * at)}</small></div>`).join('')}
<div class="days">${chart}</div></div></div>
<div class="card"><h2>Day by day</h2><div class="scroll"><table>
<thead><tr><th scope="col">Day</th>${['Players', 'New', 'Returning', 'Plays', 'Daily plays', 'Back day 1', 'Back day 7']
    .map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></div>
<div class="card"><h2>How to read this</h2><ul>
<li>A player is a browser on a device. Someone who uses two devices, or clears their browser's storage, counts twice.</li>
<li>New means the first day a device was ever counted. Counting starts with this page, so earlier players also show as new once.</li>
<li>Return rates count new players who played again exactly 1 or 7 days after their first day, once that day is over.</li>
</ul></div>
</body></html>`;
}
