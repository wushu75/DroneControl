/** Links and wording for sharing a run. No DOM code, so it can be tested on its own. */

/** Shared links always open the public game, wherever the sender was playing. */
export const PLAY_URL = 'https://wushu75.github.io/DroneControl/play.html';

/** The score a challenge link asks the player to beat, or 0 if there is none. Anyone can edit a link. */
export function readChallenge(search: string): number {
  const value = new URLSearchParams(search).get('beat') ?? '';
  return /^\d{1,4}$/.test(value) ? Number(value) : 0;
}

export const challengeLink = (score: number): string => `${PLAY_URL}?beat=${score}`;

export const plural = (n: number): string => `${n} ${n === 1 ? 'drone' : 'drones'}`;

export const shareText = (score: number): string => `I landed ${plural(score)} in Drone Control. Can you beat my score?`;

export const xLink = (score: number): string =>
  `https://x.com/intent/tweet?${new URLSearchParams({ text: shareText(score), url: challengeLink(score) })}`;

export const whatsAppLink = (score: number): string =>
  `https://wa.me/?text=${encodeURIComponent(`${shareText(score)} ${challengeLink(score)}`)}`;

/** How a finished run compares with the challenge. */
export function challengeResult(score: number, target: number): string {
  if (score > target) return `You beat the challenge score of ${target}!`;
  if (score === target) return `You tied the challenge score of ${target}.`;
  return `You needed ${target - score + 1} more to beat the challenge score of ${target}.`;
}
