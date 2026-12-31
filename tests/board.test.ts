import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { MAX_SCORE, cleanName } from '../src/board.ts';
import type { Board } from '../src/board.ts';
import { today } from '../src/daily.ts';
import worker from '../worker/index.ts';
import type { Env } from '../worker/index.ts';

/** The Worker on an in-memory SQLite database, which is what D1 is built on. */
function server(allowed = Infinity) {
  const sqlite = new DatabaseSync(':memory:');
  const prepare = (sql: string, values: (string | number)[] = []): ReturnType<Env['DB']['prepare']> => ({
    bind: (...bound) => prepare(sql, bound),
    first: async <T>() => (sqlite.prepare(sql).get(...values) as T) ?? null,
    all: async <T>() => ({ results: sqlite.prepare(sql).all(...values) as T[] }),
    run: async () => sqlite.prepare(sql).run(...values),
  });
  const env: Env = { DB: { prepare: (sql) => prepare(sql) }, LIMIT: { limit: async () => ({ success: allowed-- > 0 }) }, PLAY_LIMIT: { limit: async () => ({ success: true }) } };
  const ask = async (path: string, init?: RequestInit) => {
    const res = await worker.fetch(new Request(`https://scores.example${path}`, init), env);
    return { status: res.status, cors: res.headers.get('access-control-allow-origin'), body: await res.json() as Board & { error: string } };
  };
  const post = (entry: unknown) => ask('/scores', { method: 'POST', body: typeof entry === 'string' ? entry : JSON.stringify(entry) });
  return { ask, post };
}
const id = (n: number): string => n.toString(16).padStart(32, '0');

test('the board ranks a day, breaks ties by time, and places a player outside the top 10', async () => {
  const { ask, post } = server();
  const day = today();
  for (let n = 1; n <= 12; n++) await post({ id: id(n), day, name: `P${n}`, score: n === 2 ? 1 : n });
  const { body, cors } = await ask(`/scores?day=${day}&id=${id(2)}`);
  assert.equal(cors, '*');
  assert.deepEqual(body.top.map((r) => r.score), [12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  assert.equal(body.you!.score, 1);
  assert.ok(body.you!.rank === 11 || body.you!.rank === 12);
  assert.ok(!JSON.stringify(body).includes(id(12)), 'ids must stay private');

  const first = (await post({ id: id(99), day, name: 'Tie', score: 12 })).body;
  assert.equal(first.top.filter((r) => r.you).length, 1);
  assert.equal(first.you!.name, 'Tie');
  assert.deepEqual((await ask('/scores?day=2026-01-01')).body, { day: '2026-01-01', top: [], you: null });
});

test('posting again changes the name but not the score', async () => {
  const { post } = server();
  const day = today();
  await post({ id: id(1), day, name: 'Ann', score: 5 });
  const { body } = await post({ id: id(1), day, name: 'Anna', score: 50 });
  assert.deepEqual(body.top, [{ rank: 1, name: 'Anna', score: 5, you: true }]);
});

test('bad entries are refused', async () => {
  const { ask, post } = server();
  const good = { id: id(1), day: today(), name: 'Ann', score: 5 };
  for (const bad of [
    { score: 0 }, { score: 1.5 }, { score: '5' }, { score: MAX_SCORE + 1 }, { name: ' 🚁 ' }, { name: 7 },
    { id: 'x' }, { day: '2026-01-01' }, { day: today(Date.now() + 86_400_000) },
  ]) assert.equal((await post({ ...good, ...bad })).status, 400, JSON.stringify(bad));
  for (const raw of ['', 'null', '[]', '{', `"${'x'.repeat(2000)}"`]) assert.equal((await post(raw)).status, 400, raw.slice(0, 9));
  assert.equal((await ask('/scores?day=nope')).status, 400);
  assert.equal((await ask('/')).status, 404);
  assert.deepEqual((await ask('/scores')).body.top, []);
});

test('posts are rate limited', async () => {
  const { post } = server(1);
  const entry = { id: id(1), day: today(), name: 'Ann', score: 5 };
  assert.equal((await post(entry)).status, 200);
  assert.equal((await post(entry)).status, 429);
});

test('names are tidied', () => {
  assert.equal(cleanName('  Zoë \n  K '), 'Zoë K');
  assert.equal(cleanName('<b>Tony</b>'), 'bTonyb');
  assert.equal(cleanName('a\u202Eb\u200Bc🚁'), 'abc');
  assert.equal(cleanName('x'.repeat(40)).length, 12);
});
