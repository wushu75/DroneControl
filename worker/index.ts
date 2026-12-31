/**
 * The leaderboard's server: a Cloudflare Worker that keeps daily scores in a D1 database.
 *
 *   GET  /scores?day=2026-12-31&id=…   the top scores of a day, and the caller's own
 *   POST /scores {id, day, name, score}   adds a score, then answers like GET
 *
 * Scores come from the player's browser, so they can be faked. The checks here only stop careless
 * or bulk abuse; real proof would mean replaying each run on the server.
 */
import { MAX_SCORE, TOP, cleanName } from '../src/board.ts';
import type { Board, Row } from '../src/board.ts';
import { isDay, today } from '../src/daily.ts';

/** The parts of Cloudflare's API used here. */
interface Statement {
  bind(...values: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
  LIMIT: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'content-type',
  'access-control-max-age': '86400',
};
const reply = (body: unknown, status = 200): Response =>
  Response.json(body, { status, headers: { ...CORS, 'cache-control': 'no-store' } });
const refuse = (error: string, status = 400): Response => reply({ error }, status);

/** A run may finish just after midnight UTC, so the old day stays open this long. */
const GRACE = 3_600_000;

/** Tables are made on first use, so deploying is the whole setup. */
const TABLES = [
  `CREATE TABLE IF NOT EXISTS scores (
    day TEXT NOT NULL, id TEXT NOT NULL, name TEXT NOT NULL, score INTEGER NOT NULL, at INTEGER NOT NULL,
    PRIMARY KEY (day, id)) WITHOUT ROWID`,
  'CREATE INDEX IF NOT EXISTS ranking ON scores (day, score DESC, at, id)',
];
const ready = new WeakSet<object>();
async function prepareTables(db: Env['DB']): Promise<void> {
  if (ready.has(db)) return;
  for (const sql of TABLES) await db.prepare(sql).run();
  ready.add(db);
}

type Saved = { id: string; name: string; score: number; at: number };

/** Higher scores first; on a tie, whoever posted first. */
async function board(db: Env['DB'], day: string, id: string): Promise<Board> {
  const { results } = await db
    .prepare('SELECT id, name, score FROM scores WHERE day = ?1 ORDER BY score DESC, at, id LIMIT ?2')
    .bind(day, TOP).all<Saved>();
  // Other players' ids stay on the server: knowing one is enough to rename that player.
  const top = results.map((r, i): Row => ({ rank: i + 1, name: r.name, score: r.score, you: r.id === id }));
  let you = top.find((r) => r.you) ?? null;
  if (!you && id) {
    const own = await db.prepare('SELECT id, name, score, at FROM scores WHERE day = ?1 AND id = ?2').bind(day, id).first<Saved>();
    if (own) {
      const ahead = await db
        .prepare('SELECT COUNT(*) AS n FROM scores WHERE day = ?1 AND score >= ?2 AND (score > ?2 OR (at, id) < (?3, ?4))')
        .bind(day, own.score, own.at, id).first<{ n: number }>();
      you = { rank: ahead!.n + 1, name: own.name, score: own.score, you: true };
    }
  }
  return { day, top, you };
}

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{32}$/.test(value);

async function post(request: Request, env: Env): Promise<Response> {
  const { success } = await env.LIMIT.limit({ key: request.headers.get('cf-connecting-ip') ?? '' });
  if (!success) return refuse('Too many scores from your network. Try again in a minute.', 429);

  const text = await request.text();
  let entry: Record<string, unknown> | null = null;
  try {
    if (text.length <= 1000) entry = JSON.parse(text);
  } catch { /* Refused below. */ }
  const { id, day, name, score } = entry ?? {};
  if (!isId(id) || typeof day !== 'string' || typeof name !== 'string') return refuse('That score could not be read.');
  if (!Number.isInteger(score) || (score as number) < 1 || (score as number) > MAX_SCORE) return refuse('That score is not possible.');
  const now = Date.now();
  if (day !== today(now) && day !== today(now - GRACE)) return refuse('That daily challenge has closed.');
  const shown = cleanName(name);
  if (!/[\p{L}\p{N}]/u.test(shown)) return refuse('Use at least one letter or number in your name.');

  await prepareTables(env.DB);
  // One score per device and day. Posting again can only correct the name.
  await env.DB
    .prepare(`INSERT INTO scores (day, id, name, score, at) VALUES (?1, ?2, ?3, ?4, ?5)
      ON CONFLICT (day, id) DO UPDATE SET name = excluded.name`)
    .bind(day, id, shown, score as number, now).run();
  return reply(await board(env.DB, day, id));
}

async function get(url: URL, env: Env): Promise<Response> {
  const day = url.searchParams.get('day') ?? today();
  const id = url.searchParams.get('id') ?? '';
  if (!isDay(day)) return refuse('That is not a date.');
  await prepareTables(env.DB);
  return reply(await board(env.DB, day, isId(id) ? id : ''));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname !== '/scores') return refuse('Not found.', 404);
    try {
      if (request.method === 'GET') return await get(url, env);
      if (request.method === 'POST') return await post(request, env);
      return refuse('Use GET or POST.', 405);
    } catch (err) {
      console.error(err);
      return reply({ error: 'The leaderboard is having trouble.' }, 500);
    }
  },
};
