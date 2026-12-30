import { GRAB_PIXELS, GRAB_RADIUS } from './config.ts';
import { clamp } from './geometry.ts';
import type { Vec } from './geometry.ts';
import { Game } from './game.ts';
import { Renderer, paintLegend } from './render.ts';
import { SharePanel } from './share-panel.ts';
import { challengeResult, plural, readChallenge } from './share.ts';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>('sky');
const panel = el('panel');
const hud = el('hud');
const action = el<HTMLButtonElement>('action');
const pauseButton = el<HTMLButtonElement>('pause');
const text = (id: string, value: string | number): void => {
  const node = el(id);
  if (node.textContent !== String(value)) node.textContent = String(value);
};

// ---- Viewport --------------------------------------------------------------
// The world is about 720 units across its short side, so drones and pads keep
// a sensible size on anything from a phone to a large monitor.

let scale = 1;
function measure(): { w: number; h: number } {
  const w = Math.max(1, innerWidth);
  const h = Math.max(1, innerHeight);
  scale = clamp(Math.min(w, h) / 720, 0.58, 2);
  return { w: w / scale, h: h / scale };
}

const size = measure();
const game = new Game(size.w, size.h);
const renderer = new Renderer(canvas);
function fit(): void {
  const { w, h } = measure();
  game.resize(w, h);
  renderer.resize(w, h, scale, Math.min(devicePixelRatio || 1, 2.5));
}
fit();
addEventListener('resize', fit);

// ---- Best score ------------------------------------------------------------

const BEST_KEY = 'drone-control-best';
let best = 0;
try {
  best = Number(localStorage.getItem(BEST_KEY)) || 0;
} catch { /* Storage can be blocked; the game works without it. */ }
function saveBest(score: number): void {
  best = score;
  try {
    localStorage.setItem(BEST_KEY, String(score));
  } catch { /* As above. */ }
}

// ---- Challenge: a friend's link carries the score to beat ------------------

const target = readChallenge(location.search);
el('goal').hidden = !target;
if (target) {
  text('goal-score', target);
  text('title', `Can you beat ${target}?`);
  text('message', `A friend landed ${plural(target)}. Drag from a drone to draw its route, and finish inside the pad that matches it.`);
  text('action', 'Accept challenge');
}

// ---- Panel: start, paused, game over ---------------------------------------

let paused = false;
let overFor = 0;
const share = new SharePanel(el('share'));

function show(kind: 'start' | 'paused' | 'over'): void {
  panel.dataset.kind = kind;
  panel.hidden = false;
  if (kind === 'paused') {
    text('title', 'Paused');
    text('message', 'Your drones are holding.');
    text('action', 'Resume');
  } else if (kind === 'over') {
    text('title', game.crash === 'battery' ? 'Battery empty' : 'Mid-air collision');
    const isBest = game.score > best;
    if (isBest) saveBest(game.score);
    const record = isBest ? 'That is a new best.' : `Your best is ${best}.`;
    text('message', `You landed ${plural(game.landed)}. ${target ? `${challengeResult(game.score, target)} ` : ''}${record}`);
    share.show(game);
    text('action', 'Fly again');
  }
  action.focus({ preventScroll: true });
}

function setPaused(value: boolean): void {
  if (game.phase !== 'playing' || paused === value) return;
  paused = value;
  if (paused) {
    game.drawings.clear();
    show('paused');
  } else {
    panel.hidden = true;
  }
}

action.addEventListener('click', () => {
  if (paused) return setPaused(false);
  game.start();
  renderer.reset();
  overFor = 0;
  panel.hidden = true;
});
pauseButton.addEventListener('click', () => {
  setPaused(!paused);
});
addEventListener('keydown', (e) => {
  if ((e.key === 'p' || e.key === 'P' || e.key === 'Escape') && !e.repeat) setPaused(!paused);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) setPaused(true);
});

// ---- Pointer: mouse, touch and pen, any number at once ---------------------

const toWorld = (e: PointerEvent): Vec => ({ x: e.clientX / scale, y: e.clientY / scale });

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || paused) return;
  if (game.pointerDown(e.pointerId, toWorld(e), Math.max(GRAB_RADIUS, GRAB_PIXELS / scale))) {
    canvas.setPointerCapture(e.pointerId);
  }
});
canvas.addEventListener('pointermove', (e) => {
  // Browsers bundle fast movement into one event; unpack it to keep curves round.
  const samples = e.getCoalescedEvents?.() ?? [];
  for (const s of samples.length ? samples : [e]) game.pointerMove(e.pointerId, toWorld(s));
});
canvas.addEventListener('pointerup', (e) => {
  game.pointerMove(e.pointerId, toWorld(e));
  game.pointerUp(e.pointerId);
});
canvas.addEventListener('pointercancel', (e) => game.pointerCancel(e.pointerId));
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ---- Loop ------------------------------------------------------------------

let last = performance.now();
function frame(now: number): void {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!paused) game.update(dt);
  renderer.draw(game, paused ? 0 : dt);

  text('score', game.score);
  text('landed', game.landed);
  if (target) text('goal-label', game.score > target ? 'Beaten' : 'To beat');
  text('air', game.phase === 'ready' ? 0 : game.drones.length);
  hud.hidden = game.phase === 'ready';
  pauseButton.hidden = game.phase !== 'playing' || paused;

  // Let the crash be seen before the panel covers it.
  if (game.phase === 'over' && panel.hidden && (overFor += dt) > 1.1) show('over');
  requestAnimationFrame(frame);
}

paintLegend(panel);
if (location.hash === '#debug') Object.assign(window, { game, view: { scale: () => scale } });
requestAnimationFrame(frame);
