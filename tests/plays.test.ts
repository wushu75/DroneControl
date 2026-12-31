import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { today } from '../src/daily.ts';
import worker from '../worker/index.ts';
import type { Env } from '../worker/index.ts';
import { readStats, statsPage } from '../worker/plays.ts';
import type { Stats } from '../worker/plays.ts';

const KEY = 'correct horse battery';
function server({ key = KEY, tries = Infinity, plays = Infinity }: { key?: string; tries?: number; plays?: number } = {}) {
  const sqlite = new DatabaseSync(':memory:');
  const prepare = (sql: string, values: (string | number)[] = []): ReturnType<Env['DB']['prepare']> => ({
    bind: (...bound) => prepare(sql, bound),
    first: async <T>() => (sqlite.prepare(sql).get(...values) as T) ?? null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
    run: async () => sqlite.prepare(sql).run(...values),
  });
  const env: Env = {
    DB: { prepare: (sql) => prepare(sql) }, STATS_KEY: key,
    LIMIT: { limit: async () => ({ success: tries-- > 0 }) }, PLAY_LIMIT: { limit: async () => ({ success: plays-- > 0 }) },
  };
  const ask = (path: string, init?: RequestInit) => worker.fetch(new Request(`https://scores.example${path}`, init), env);
  const play = (body: unknown) => ask('/plays', { method: 'POST', body: JSON.stringify(body) });
  const signIn = (password: string, path = '/stats.json') =>
    ask(path, { headers: { authorization: `Basic ${Buffer.from(`tony:${password}`).toString('base64')}` } });
  return { ask, play, signIn, sqlite, db: env.DB };
}
const id = (n: number): string => n.toString(16).padStart(32, '0');

test('plays are counted per device, day and mode, and nothing else is stored', async () => {
  const { play, signIn, sqlite } = server();
  for (const [n, mode] of [[1, 'regular'], [1, 'regular'], [1, 'daily'], [2, 'regular']] as const) {
    assert.equal((await play({ id: id(n), mode, name: 'Ann' })).status, 204);
  }
  assert.deepEqual(sqlite.prepare('SELECT * FROM plays').all().map((r) => ({ ...r })), [
    { id: id(1), day: today(), mode: 'daily', plays: 1 },
    { id: id(1), day: today(), mode: 'regular', plays: 2 },
    { id: id(2), day: today(), mode: 'regular', plays: 1 },
  ]);
  const stats = await (await signIn(KEY)).json() as Stats;
  assert.deepEqual(stats.total, { players: 2, plays: 4, dailyPlays: 1 });
  assert.deepEqual(stats.days, [{ day: today(), players: 2, new: 2, returning: 0, plays: 4, dailyPlays: 1, day1: null, day7: null }]);
});

test('bad and excessive plays are refused', async () => {
  const { play, ask } = server({ plays: 4 });
  for (const bad of [null, {}, { id: 'x', mode: 'daily' }, { id: id(1), mode: 'other' }]) assert.equal((await play(bad)).status, 400);
  assert.equal((await play({ id: id(1), mode: 'daily' })).status, 429);
  assert.equal((await ask('/plays')).status, 405);
});

test('retention counts only finished days, and only the exact day', async () => {
  const { ask, sqlite, db } = server();
  await ask('/scores');
  const add = (n: number, ...days: string[]) => {
    for (const day of days) sqlite.prepare("INSERT INTO plays VALUES (?, ?, 'regular', 1)").run(id(n), `2026-${day}`);
  };
  add(1, '02-27', '02-28', '03-06');
  add(2, '02-27', '03-01');
  add(3, '03-05', '03-06');
  add(4, '03-05');
  add(5, '03-06', '03-07'); // Day 1 is today, so it does not count yet.
  const stats = await readStats(db, '2026-03-07');
  assert.deepEqual(stats.retention, { day1: { returned: 2, of: 4, rate: 0.5 }, day7: { returned: 1, of: 2, rate: 0.5 } });
  const day = stats.days.find((d) => d.day === '2026-03-06')!;
  assert.deepEqual(day, { day: '2026-03-06', players: 3, new: 1, returning: 2, plays: 3, dailyPlays: 0, day1: null, day7: null });
  assert.equal(stats.total.players, 5);
  assert.match(statsPage(stats), /2 of 4 new players came back the next day/);
});

test('stats need the password, and stay off without one', async () => {
  const { ask, signIn } = server({ tries: 3 });
  const closed = await ask('/stats');
  assert.equal(closed.status, 401);
  assert.match(closed.headers.get('www-authenticate')!, /^Basic /);
  assert.equal((await signIn('wrong')).status, 401);
  assert.equal((await signIn('')).status, 401);
  const page = await signIn(KEY, '/stats');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('access-control-allow-origin'), null);
  assert.match(await page.text(), /Sky Jam stats/);
  assert.equal((await signIn(KEY)).status, 429);
  for (const key of ['', 'short']) assert.equal((await server({ key }).signIn(key)).status, 503);
});
