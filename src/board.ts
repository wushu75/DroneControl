/** The daily leaderboard: what the game and the Worker in worker/ agree on, and the calls between them. No DOM code. */

export const SCORES_URL = 'https://scores.playskyjam.com/scores';

export const NAME_LENGTH = 12;
/** Far above any real run. It only keeps silly numbers off the board. */
export const MAX_SCORE = 500;
export const TOP = 10;

export interface Row { rank: number; name: string; score: number; you: boolean }
/** The best scores of a day. you is the caller's own row, which may be below the top ones. */
export interface Board { day: string; top: Row[]; you: Row | null }
export interface Entry { id: string; day: string; name: string; score: number }

/** The name as it will be shown: no emoji, symbols or hidden characters, single spaces, a fixed length. */
export function cleanName(value: string): string {
  const plain = value.normalize('NFKC').replace(/\s+/gu, ' ').replace(/[^\p{L}\p{M}\p{N} _.\-'!?]/gu, '');
  return [...plain.replace(/ +/g, ' ').trim()].slice(0, NAME_LENGTH).join('').trim();
}

/** A refusal from the Worker, with a message for the player. */
export class Refused extends Error {}

async function call(url: string, init: RequestInit = {}): Promise<Board> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(8000) });
  const body = await res.json();
  if (res.status >= 400 && res.status < 500 && typeof body.error === 'string') throw new Refused(body.error);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return body;
}

export const fetchBoard = (url: string, day: string, id: string): Promise<Board> =>
  call(`${url}?${new URLSearchParams({ day, id })}`);

export const postScore = (url: string, entry: Entry): Promise<Board> =>
  call(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(entry) });

// ---- What this device remembers ---------------------------------------------

const KEY = 'sky-jam-board';
/** id stands for this device on the board; posted is the last day a score was posted. */
export interface Player { id: string; name: string; posted: string }
let memory: Player | null = null;

const newId = (): string =>
  [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

export function readPlayer(): Player {
  if (memory) return memory;
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null');
    if (typeof saved?.id === 'string' && typeof saved.name === 'string' && typeof saved.posted === 'string') return memory = saved;
  } catch { /* Storage can be blocked or edited; start afresh. */ }
  return savePlayer({ id: newId(), name: '', posted: '' });
}

export function savePlayer(player: Player): Player {
  memory = player;
  try {
    localStorage.setItem(KEY, JSON.stringify(player));
  } catch { /* As above: remembered until the page closes. */ }
  return player;
}
