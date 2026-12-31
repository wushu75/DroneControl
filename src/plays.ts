/** Counting plays: what the game tells the Worker in worker/ when a run starts. */
import { readPlayer } from './board.ts';

export const MODES = ['regular', 'daily'] as const;
export type Mode = (typeof MODES)[number];

/** Only the real site counts. Development uses the Worker that `wrangler dev` runs; copies elsewhere count nowhere. */
const SERVERS: Record<string, string> = {
  'playskyjam.com': 'https://scores.playskyjam.com/plays',
  localhost: 'http://localhost:8787/plays',
};

/** Sends this device's random id and the mode, nothing else. Never waits for the answer or shows an error. */
export function countPlay(mode: Mode): void {
  const url = SERVERS[location.hostname];
  if (!url) return;
  // A plain text body spares the browser a permission request before each one.
  fetch(url, { method: 'POST', body: JSON.stringify({ id: readPlayer().id, mode }), keepalive: true })
    .catch(() => { /* Offline or blocked: the play goes uncounted. */ });
}
