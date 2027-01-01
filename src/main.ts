import { BoardPanel } from './board-panel.ts';
import { GRAB_PIXELS, GRAB_RADIUS } from './config.ts';
import { dailyRandom, dayName, readAttempt, readDaily, saveAttempt, today, untilNext } from './daily.ts';
import { clamp } from './geometry.ts';
import type { Vec } from './geometry.ts';
import { Game } from './game.ts';
import { countPlay } from './plays.ts';
import { InstallHint, keepInstallEvent } from './install.ts';
import { Renderer, paintLegend } from './render.ts';
import { SharePanel } from './share-panel.ts';
import { challengeResult, plural, readChallenge } from './share.ts';

const el = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const canvas = el<HTMLCanvasElement>('sky');
const panel = el('panel');
const hud = el('hud');
const action = el<HTMLButtonElement>('action');
const other = el<HTMLButtonElement>('other');
const leaders = el<HTMLButtonElement>('leaders');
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

// Still the game's first name: changing the key would wipe players' saved best scores.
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

// ---- Mode: a regular game or the daily challenge ----------------------------

const linkDay = readDaily(location.search);
const linkScore = readChallenge(location.search);
/** The date of the daily challenge on screen, or '' in a regular game. */
let day = linkDay === null ? '' : today();

/** The score to beat from a friend's link. It only counts in the game that the link was for. */
const target = (): number => (day === (linkDay ?? '') ? linkScore : 0);

// ---- Panel: start, paused, game over ---------------------------------------

const HOW = 'Drag from a drone to draw its route, and finish inside the pad that matches it.';
let paused = false;
let overFor = 0;
/** The score last saved for the daily attempt being flown. */
let saved = 0;
const share = new SharePanel(el('share'));
const board = new BoardPanel(el('board'));
keepInstallEvent();
const install = new InstallHint(el('install'));

function show(kind: 'start' | 'paused' | 'over' | 'board'): void {
  panel.dataset.kind = kind;
  panel.hidden = false;
  other.hidden = kind === 'paused';
  leaders.hidden = kind !== 'start';
  board.hide();
  install.show(kind === 'over');
  if (kind === 'paused') {
    text('title', 'Paused');
    text('message', day ? 'Your drones are holding. Leaving now uses up your daily attempt.' : 'Your drones are holding.');
    text('action', 'Resume');
  } else if (kind === 'board') {
    showBoard();
  } else if (day) {
    showDaily(kind);
  } else {
    showRegular(kind);
  }
  action.focus({ preventScroll: true });
}

function showRegular(kind: 'start' | 'over'): void {
  const goal = target();
  if (kind === 'over') {
    text('title', game.crash === 'battery' ? 'Battery empty' : 'Mid-air collision');
    const isBest = game.score > best;
    if (isBest) saveBest(game.score);
    const record = isBest ? 'That is a new best.' : `Your best is ${best}.`;
    text('message', `You landed ${plural(game.landed)}. ${goal ? `${challengeResult(game.score, goal)} ` : ''}${record}`);
    share.show({ score: game.score, day }, game);
    text('action', 'Fly again');
  } else {
    text('title', goal ? `Can you beat ${goal}?` : 'Sky Jam');
    text('message', goal ? `A friend landed ${plural(goal)}. ${HOW}` : HOW);
    text('action', goal ? 'Accept challenge' : 'Start flying');
  }
  const date = today();
  const score = readAttempt(date);
  text('other', score === null ? `Daily challenge, ${dayName(date, true)}` : `Today's daily: ${score} landed`);
}

/** 'over' shows the run that just ended, or the saved result if today's attempt was flown earlier. */
function showDaily(kind: 'start' | 'over'): void {
  const goal = target();
  const flown = game.phase === 'over';
  const score = flown ? game.score : readAttempt(day) ?? 0;
  if (kind === 'over') {
    text('title', !flown ? `Daily: ${score} landed` : game.crash === 'battery' ? 'Battery empty' : 'Mid-air collision');
    text('message', `You landed ${plural(score)} in the daily challenge for ${dayName(day)}. ${
      goal ? `${challengeResult(score, goal)} ` : ''}The next one starts in ${untilNext()}.`);
    share.show({ score, day }, flown ? game : null);
    board.show(day, score);
    text('action', 'Play a regular game');
    other.hidden = true;
    return;
  }
  const once = 'Everyone gets the same map and drones today, and you get one attempt.';
  text('title', goal ? `Can you beat ${goal}?` : 'Daily challenge');
  text('message', goal ? `A friend landed ${plural(goal)} in the daily challenge for ${dayName(day)}. ${once}`
    : linkDay && linkDay !== day ? `Your link was for ${dayName(linkDay)}. This is the challenge for ${dayName(day)}. ${once}`
    : `${dayName(day)}. ${once}`);
  text('action', 'Start daily challenge');
  text('other', 'Play a regular game');
}

/** Today's leaderboard on its own, for looking without flying. */
function showBoard(): void {
  const date = today();
  const score = readAttempt(date);
  text('title', 'Leaderboard');
  text('message', `Daily challenge for ${dayName(date)}. The next one starts in ${untilNext()}.`);
  board.show(date, score);
  text('action', score === null ? 'Daily challenge' : 'Play a regular game');
  text('other', 'Back');
}

/** Offer today's challenge, or its result if this device has already flown it. */
function openDaily(): void {
  day = today();
  if (game.phase === 'over') game.phase = 'ready';
  show(readAttempt(day) === null ? 'start' : 'over');
}

function fly(): void {
  if (day) {
    // The date may have changed, or another tab may have flown, since the panel opened.
    if (day !== today() || readAttempt(day) !== null) return openDaily();
    saveAttempt(day, saved = 0);
  }
  game.start(day ? dailyRandom(day) : undefined);
  countPlay(day ? 'daily' : 'regular');
  renderer.reset();
  overFor = 0;
  el('date').hidden = !day;
  if (day) text('date-day', dayName(day, true));
  el('goal').hidden = !target();
  text('goal-score', target());
  panel.hidden = true;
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
  if (panel.dataset.kind === 'board' && readAttempt(today()) === null) return openDaily();
  // After a daily attempt the way on is a regular game.
  if (panel.dataset.kind !== 'start') day = '';
  fly();
});
other.addEventListener('click', () => {
  if (panel.dataset.kind === 'board') return show('start');
  if (!day) return openDaily();
  day = '';
  show('start');
});
leaders.addEventListener('click', () => show('board'));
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
  if (!paused) {
    game.update(dt);
    if (day && game.phase !== 'ready' && game.score !== saved) saveAttempt(day, saved = game.score);
  }
  renderer.draw(game, paused ? 0 : dt);

  text('score', game.score);
  text('landed', game.landed);
  if (target()) text('goal-label', game.score > target() ? 'Beaten' : 'To beat');
  text('air', game.phase === 'ready' ? 0 : game.drones.length);
  hud.hidden = game.phase === 'ready';
  pauseButton.hidden = game.phase !== 'playing' || paused;

  // Let the crash be seen before the panel covers it.
  if (game.phase === 'over' && panel.hidden && (overFor += dt) > 1.1) show('over');
  requestAnimationFrame(frame);
}

paintLegend(panel);
if (new URLSearchParams(location.search).has('leaderboard')) show('board');
else if (day) openDaily();
else show('start');
if (location.hash === '#debug') Object.assign(window, { game, view: { scale: () => scale } });
requestAnimationFrame(frame);
