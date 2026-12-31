/**
 * The game's server: a Cloudflare Worker that keeps daily scores and play counts in a D1 database.
 *
 *   GET  /scores?day=2026-12-31&id=…   the top scores of a day, and the caller's own
 *   POST /scores {id, day, name, score}   adds a score, then answers like GET
 *   POST /plays  {id, mode}               counts a run that has just started
 *   GET  /stats  and  /stats.json         the owner's play statistics, behind the STATS_KEY password
 *
 * Scores come from the player's browser, so they can be faked. The checks here only stop careless
 * or bulk abuse; real proof would mean replaying each run on the server.
 */
import { MAX_SCORE, TOP, cleanName } from '../src/board.ts';
import type { Board, Row } from '../src/board.ts';
import { isDay, today } from '../src/daily.ts';
import { PLAYS_TABLE, addPlay, isMode, readStats, statsPage } from './plays.ts';

/** The parts of Cloudflare's API used here. */
interface Statement {
  bind(...values: (string | number)[]): Statement;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
  run(): Promise<unknown>;
}
export interface Env {
  DB: { prepare(sql: string): Statement };
  LIMIT: Limiter;
  PLAY_LIMIT: Limiter;
  /** The password for /stats: a secret set in Cloudflare, never in this repository. */
  STATS_KEY?: string;
}
interface Limiter { limit(options: { key: string }): Promise<{ success: boolean }> }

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
  PLAYS_TABLE,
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

/** The caller's IP address. It is only ever a key for the rate limits; nothing stores it. */
const address = (request: Request): string => request.headers.get('cf-connecting-ip') ?? '';

async function readJson(request: Request): Promise<Record<string, unknown>> {
  const text = await request.text();
  try {
    if (text.length <= 1000) return JSON.parse(text) ?? {};
  } catch { /* Nothing in it will pass the checks. */ }
  return {};
}

async function post(request: Request, env: Env): Promise<Response> {
  const { success } = await env.LIMIT.limit({ key: address(request) });
  if (!success) return refuse('Too many scores from your network. Try again in a minute.', 429);

  const { id, day, name, score } = await readJson(request);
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

async function play(request: Request, env: Env): Promise<Response> {
  const { success } = await env.PLAY_LIMIT.limit({ key: address(request) });
  if (!success) return refuse('Too many plays from your network.', 429);
  const { id, mode } = await readJson(request);
  if (!isId(id) || !isMode(mode)) return refuse('That play could not be read.');
  await prepareTables(env.DB);
  await addPlay(env.DB, id, mode);
  return new Response(null, { status: 204, headers: CORS });
}

const digest = async (value: string): Promise<string> =>
  String(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))));

/** The password from the browser's sign-in box. Any user name will do. */
function password(request: Request): string | null {
  const [, encoded] = /^Basic (.+)$/i.exec(request.headers.get('authorization') ?? '') ?? [];
  try {
    if (!encoded) return null;
    const plain = new TextDecoder().decode(Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0)));
    return plain.slice(plain.indexOf(':') + 1);
  } catch {
    return null;
  }
}

/** No CORS headers here, so no other site can read the answer from the owner's browser. */
async function stats(request: Request, env: Env, json: boolean): Promise<Response> {
  const headers: Record<string, string> = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' };
  const say = (text: string, status: number, extra = {}): Response => new Response(text, { status, headers: { ...headers, ...extra } });
  if (!env.STATS_KEY || env.STATS_KEY.length < 12) return say('Stats are off until STATS_KEY is set to at least 12 characters.', 503);
  const given = password(request);
  if (given !== null) {
    const { success } = await env.LIMIT.limit({ key: `stats ${address(request)}` });
    if (!success) return say('Too many tries. Wait a minute.', 429);
  }
  // Comparing digests keeps the time taken from hinting at the password.
  if (given === null || (await digest(given)) !== (await digest(env.STATS_KEY))) {
    return say('Password needed.', 401, { 'www-authenticate': 'Basic realm="Sky Jam stats", charset="UTF-8"' });
  }
  await prepareTables(env.DB);
  const found = await readStats(env.DB);
  if (json) return Response.json(found, { headers });
  return say(statsPage(found), 200, {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  });
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      if (url.pathname === '/plays') return request.method === 'POST' ? await play(request, env) : refuse('Use POST.', 405);
      if (url.pathname === '/stats' || url.pathname === '/stats.json') {
        return request.method === 'GET' ? await stats(request, env, url.pathname === '/stats.json') : refuse('Use GET.', 405);
      }
      if (url.pathname !== '/scores') return refuse('Not found.', 404);
      if (request.method === 'GET') return await get(url, env);
      if (request.method === 'POST') return await post(request, env);
      return refuse('Use GET or POST.', 405);
    } catch (err) {
      console.error(err);
      return reply({ error: 'The server is having trouble.' }, 500);
    }
  },
};
