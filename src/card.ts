import { dayName } from './daily.ts';
import { DRONES, DRONE_TYPES, PAD_RADIUS } from './config.ts';
import type { DroneType } from './config.ts';
import type { Game } from './game.ts';
import type { Vec } from './geometry.ts';
import { drawIcon, paintGround } from './render.ts';
import { PLAY_URL } from './share.ts';

const SIZE = 1080;
const PAD = 56;
const INK = '#0d2b2a';
const PAPER = '#f4f7f2';
const SUN = '#ffcf3f';
const FONT = 'B612, "Segoe UI", sans-serif';

/** The square picture people share: the score, what landed, and the routes flown.
 *  day is the date of a daily challenge, or '' for a regular game. */
export function paintCard(game: Game, day: string): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = SIZE;
  const g = canvas.getContext('2d')!;
  g.fillStyle = INK;
  g.fillRect(0, 0, SIZE, SIZE);

  // A tall screen's map goes beside the score, a wide one's goes below it.
  const tall = game.h > game.w;
  const room = tall ? { w: 480, h: SIZE - 2 * PAD } : { w: SIZE - 2 * PAD, h: 560 };
  const scale = Math.min(room.w / game.w, room.h / game.h);
  const w = game.w * scale;
  const h = game.h * scale;
  const x = tall ? SIZE - PAD - w : (SIZE - w) / 2;
  const y = tall ? (SIZE - h) / 2 : SIZE - PAD - h;
  g.save();
  g.beginPath();
  g.roundRect(x, y, w, h, 28);
  g.clip();
  g.drawImage(paintGround(game.w, game.h, scale), x, y, w, h);
  g.translate(x, y);
  g.scale(scale, scale);
  paintRun(g, game);
  g.restore();

  const write = (text: string, tx: number, ty: number, size: number, color = PAPER, weight = 700): void => {
    g.font = `${weight} ${size}px ${FONT}`;
    g.fillStyle = color;
    g.fillText(text, tx, ty);
  };
  const site = PLAY_URL.replace(/^https:\/\/|\/play\.html$/g, '');
  // The wide card has less room above the score for the date.
  const top = day && !tall ? 82 : 100;
  write('Drone Control', PAD, top, 48);
  if (day) write(`Daily, ${dayName(day)}`, PAD, top + 44, 30);
  if (tall) {
    write(String(game.score), PAD - 8, 400, game.score > 99 ? 200 : 260, SUN);
    write('Score', PAD, 466, 40);
    write(`${game.landed} landed`, PAD, 610, 40);
    landings(g, game, PAD, 680);
    write('Can you beat me?', PAD, 960, 40);
    write(site, PAD, SIZE - PAD - 8, 23, PAPER, 400);
  } else {
    write(String(game.score), PAD - 6, 312, 200, SUN);
    write('Score', PAD, 366, 36);
    write(`${game.landed} landed`, 560, 206, 40);
    landings(g, game, 560, 262);
    write('Can you beat me?', 560, 366, 36);
    write(site, 560, top - 2, 23, PAPER, 400);
  }
  return canvas;
}

function landings(g: CanvasRenderingContext2D, game: Game, x: number, y: number): void {
  DRONE_TYPES.forEach((type, i) => {
    const left = x + i * 132;
    g.save();
    g.translate(left + 20, y);
    drawIcon(g, type, 20, DRONES[type].color);
    g.restore();
    g.font = `700 36px ${FONT}`;
    g.fillStyle = PAPER;
    g.fillText(String(game.landedBy[type]), left + 54, y + 13);
  });
}

function paintRun(g: CanvasRenderingContext2D, game: Game): void {
  for (const z of game.zones) {
    g.fillStyle = 'rgba(255,67,56,.3)';
    g.fillRect(z.x, z.y, z.w, z.h);
    g.strokeStyle = '#ff4338';
    g.lineWidth = 4;
    g.strokeRect(z.x, z.y, z.w, z.h);
  }
  g.lineCap = g.lineJoin = 'round';
  for (const { type, pts } of game.routes) trail(g, type, pts);
  for (const { type, flown, pos } of game.drones) trail(g, type, [...flown, pos]);
  for (const { type, pos } of game.pads) {
    g.beginPath();
    g.arc(pos.x, pos.y, PAD_RADIUS, 0, Math.PI * 2);
    g.fillStyle = '#17302f';
    g.fill();
    g.strokeStyle = DRONES[type].color;
    g.lineWidth = 6;
    g.stroke();
    g.save();
    g.translate(pos.x, pos.y);
    drawIcon(g, type, 20, DRONES[type].color);
    g.restore();
  }
  if (!game.crashAt) return;
  const { x, y } = game.crashAt;
  g.lineCap = 'round';
  for (const [color, width] of [[INK, 20], ['#fff', 10]] as const) {
    g.strokeStyle = color;
    g.lineWidth = width;
    g.beginPath();
    for (const s of [-1, 1]) {
      g.moveTo(x - 18, y - 18 * s);
      g.lineTo(x + 18, y + 18 * s);
    }
    g.stroke();
  }
}

function trail(g: CanvasRenderingContext2D, type: DroneType, pts: readonly Vec[]): void {
  if (pts.length < 2) return;
  g.beginPath();
  for (const p of pts) g.lineTo(p.x, p.y);
  g.save();
  g.globalAlpha = 0.4;
  g.strokeStyle = INK;
  g.lineWidth = 11;
  g.stroke();
  g.globalAlpha = 0.75;
  g.strokeStyle = DRONES[type].color;
  g.lineWidth = 6;
  g.stroke();
  g.restore();
}
