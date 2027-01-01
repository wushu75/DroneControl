import { Autopilot } from './autopilot.ts';
import { DRONES, DRONE_TYPES, GRAB_PIXELS, GRAB_RADIUS, difficulty } from './config.ts';
import type { DroneType } from './config.ts';
import { dayName, readAttempt, today } from './daily.ts';
import { clamp, dist } from './geometry.ts';
import type { Vec } from './geometry.ts';
import { Game } from './game.ts';
import { keepInstallEvent } from './install.ts';
import { makeLayout } from './layout.ts';
import { FlightPath } from './path.ts';
import { Renderer, drawDrone } from './render.ts';

const find = <T extends Element>(selector: string, root: ParentNode = document): T => root.querySelector<T>(selector)!;
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const density = Math.min(devicePixelRatio || 1, 2);

/** A canvas that is only stepped while it is on screen. */
interface Scene { canvas: HTMLCanvasElement; fit(): void; step(dt: number): void; visible: boolean }
const scenes: Scene[] = [];

// ---- Hero: the real game, flown by the autopilot until someone takes over ---

function demo(canvas: HTMLCanvasElement, caption: HTMLElement): Scene {
  const intro = caption.textContent!;
  const renderer = new Renderer(canvas);
  const game = new Game(800, 700);
  const pilot = new Autopilot(game);
  const g = canvas.getContext('2d')!;
  let scale = 1;
  let overFor = 0;
  let touched = false;

  const begin = (): void => {
    game.start();
    Object.assign(game, makeLayout(game.w, game.h, 0));
    renderer.reset();
    pilot.reset();
    overFor = 0;
    // Open with traffic already up.
    const at = (x: number, y: number): Vec => ({ x: x * game.w, y: y * game.h });
    const tall = game.h > game.w;
    game.add('medical', tall ? at(0.8, 0.16) : at(0.34, 0.12), 2.4);
    game.add('delivery', at(0.6, 0.6), 0.4).battery = 0.7;
    game.add('survey', at(0.12, 0.88), -0.6);
  };

  const world = (e: PointerEvent): Vec => {
    const box = canvas.getBoundingClientRect();
    return { x: (e.clientX - box.left) / scale, y: (e.clientY - box.top) / scale };
  };
  const reach = (): number => Math.max(GRAB_RADIUS, GRAB_PIXELS / scale);

  // A finger that lands on a drone draws; anywhere else it scrolls the page.
  canvas.addEventListener('touchstart', (e) => {
    const box = canvas.getBoundingClientRect();
    const t = e.changedTouches[0]!;
    const p = { x: (t.clientX - box.left) / scale, y: (t.clientY - box.top) / scale };
    if (game.drones.some((d) => dist(d.pos, p) <= reach())) e.preventDefault();
  }, { passive: false });
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || !game.pointerDown(e.pointerId, world(e), reach())) return;
    canvas.setPointerCapture(e.pointerId);
    touched = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    const samples = e.getCoalescedEvents?.() ?? [];
    for (const s of samples.length ? samples : [e]) game.pointerMove(e.pointerId, world(s));
    canvas.style.cursor = game.drones.some((d) => dist(d.pos, world(e)) <= reach()) ? 'grab' : '';
  });
  canvas.addEventListener('pointerup', (e) => {
    game.pointerMove(e.pointerId, world(e));
    const drone = game.drawings.get(e.pointerId)?.drone;
    game.pointerUp(e.pointerId);
    if (drone) pilot.leave(drone);
  });
  canvas.addEventListener('pointercancel', (e) => game.pointerCancel(e.pointerId));

  const say = (words: string): void => {
    if (caption.textContent !== words) caption.textContent = words;
  };

  let started = false;
  return {
    canvas,
    visible: true,
    fit() {
      const w = canvas.clientWidth;
      const h = canvas.clientHeight;
      scale = clamp(Math.min(w, h) / 620, 0.62, 1.5);
      game.resize(w / scale, h / scale);
      renderer.resize(w / scale, h / scale, scale, density);
      if (!started) begin();
      started = true;
    },
    step(dt) {
      game.update(dt);
      if (game.phase === 'playing') {
        pilot.update(dt);
        // Hold the traffic at a level the page can show off without crowding.
        game.score = 5;
      } else if ((overFor += dt) > 2.2) {
        begin();
      }
      if (game.phase === 'over') say(game.crash === 'battery' ? 'Battery empty. That ends a run.' : 'Collision. That ends a run.');
      else if (touched && game.landed) say(`${game.landed} landed. Now try it with a full sky.`);
      else say(intro);
      renderer.draw(game, dt);
      if (pilot.finger) {
        g.beginPath();
        g.arc(pilot.finger.x, pilot.finger.y, 15, 0, Math.PI * 2);
        g.fillStyle = 'rgba(255,255,255,.35)';
        g.fill();
        g.lineWidth = 2.5;
        g.strokeStyle = '#fff';
        g.stroke();
      }
    },
  };
}

// ---- The three drones, each hovering over its pad ---------------------------

function portrait(canvas: HTMLCanvasElement, type: DroneType): Scene {
  const g = canvas.getContext('2d')!;
  let time = 0;
  return {
    canvas,
    visible: false,
    fit() {
      canvas.width = canvas.clientWidth * density;
      canvas.height = canvas.clientHeight * density;
    },
    step(dt) {
      time += dt;
      const unit = canvas.height / 116;
      g.setTransform(unit, 0, 0, unit, canvas.width / 2, canvas.height / 2);
      g.clearRect(-200, -80, 400, 160);
      const ring = (r: number): void => {
        g.beginPath();
        g.arc(0, 0, r, 0, Math.PI * 2);
      };
      ring(54);
      g.fillStyle = '#17302f';
      g.fill();
      ring(47);
      g.lineWidth = 3;
      g.strokeStyle = DRONES[type].color;
      g.stroke();
      for (let i = 0; i < 8; i++) {
        const a = ((i + 0.5) / 8) * Math.PI * 2;
        g.beginPath();
        g.arc(Math.cos(a) * 40, Math.sin(a) * 40, 1.8, 0, Math.PI * 2);
        g.fillStyle = `rgba(255,255,255,${0.35 + 0.65 * Math.max(0, Math.sin(time * 3 - i * 0.785))})`;
        g.fill();
      }
      const bob = Math.sin(time * 1.6) * 1.5;
      drawDrone(g, type, { x: -2, y: bob - 3 }, -0.5 + Math.sin(time * 0.7) * 0.08, 1.5, 1, time);
    },
  };
}

// ---- Three ways a flight goes wrong, staged with the game's own engine ------

type Stage = (game: Game, t: number, first: boolean) => void;

/** Each runs on a loop of CYCLE seconds; t counts up from 0. */
const CYCLE = 4.6;
const STAGES: Record<string, Stage> = {
  collision(game, t, first) {
    const y = game.h / 2;
    const mid = game.w / 2;
    if (first) {
      game.add('delivery', { x: 0, y }, 0.12);
      game.add('medical', { x: 0, y }, Math.PI - 0.2);
    }
    const [a, b] = game.drones;
    if (!a || !b) return;
    const off = Math.max(12, 118 - t * 36);
    a.pos = { x: mid - off, y: y + 12 - off * 0.12 };
    b.pos = { x: mid + off * 1.2, y: y + 12 - off * 0.24 };
    a.alert = b.alert = off < 38;
    if (off > 12) return;
    game.drones = [];
    game.events.push({ kind: 'crash', pos: { x: mid, y: y + 10 }, reason: 'collision' });
  },
  battery(game, t, first) {
    const pad = { type: 'survey' as const, pos: { x: game.w * 0.82, y: game.h * 0.42 } };
    if (first) {
      game.pads = [pad];
      const drone = game.add('survey', { x: game.w * 0.1, y: game.h * 0.78 }, 0);
      const pts: Vec[] = [];
      for (let i = 0; i <= 30; i++) {
        const k = i / 30;
        pts.push({ x: game.w * (0.1 + 0.72 * k), y: game.h * (0.74 - 0.32 * k * k + 0.1 * Math.sin(k * Math.PI)) });
      }
      drone.path = new FlightPath(pts);
    }
    const drone = game.drones[0];
    if (!drone?.path) return;
    drone.travelled = t * 46;
    drone.pos = drone.path.pointAt(drone.travelled);
    drone.heading = drone.path.angleAt(drone.travelled);
    drone.battery = Math.max(0, 0.42 - t * 0.14);
    if (drone.battery > 0) return;
    game.drones = [];
    game.events.push({ kind: 'crash', pos: drone.pos, reason: 'battery' });
  },
  zone(game, t, first) {
    if (first) {
      game.zones = [{ x: game.w * 0.5, y: game.h * 0.2, w: game.w * 0.36, h: game.h * 0.6 }];
      game.add('delivery', { x: game.w * 0.13, y: game.h * 0.66 }, -0.2);
      game.pointerDown(1, game.drones[0]!.pos);
    }
    const k = Math.max(0, t - 0.6) * 0.3;
    // The engine itself refuses the stroke once it touches the zone.
    game.pointerMove(1, { x: game.w * (0.13 + k), y: game.h * (0.66 - 0.18 * Math.sin(k * 5)) });
  },
};

function vignette(canvas: HTMLCanvasElement, stage: Stage): Scene {
  const renderer = new Renderer(canvas);
  let game: Game;
  let t = CYCLE;
  let w = 0;
  let h = 0;
  return {
    canvas,
    visible: false,
    fit() {
      const scale = canvas.clientHeight / 200;
      w = canvas.clientWidth / scale;
      h = 200;
      renderer.resize(w, h, scale, density);
      t = CYCLE;
    },
    step(dt) {
      t += dt;
      const first = t >= CYCLE;
      if (first) {
        t = still ? 1.6 : 0;
        game = new Game(w, h);
        game.drones = [];
        game.pads = [];
        game.zones = [];
        game.phase = 'playing';
        renderer.reset();
      }
      stage(game, t, first);
      renderer.draw(game, dt);
    },
  };
}

// ---- Facts that come straight from the game's tuning ------------------------

const top = { speed: 0, battery: 0 };
for (const { speed, battery } of Object.values(DRONES)) {
  top.speed = Math.max(top.speed, speed);
  top.battery = Math.max(top.battery, battery);
}
for (const type of DRONE_TYPES) {
  const card = find<HTMLElement>(`[data-drone="${type}"]`);
  const { speed, battery } = DRONES[type];
  find<HTMLElement>('.speed i', card).style.width = `${(speed / top.speed) * 100}%`;
  find<HTMLElement>('.battery i', card).style.width = `${(battery / top.battery) * 100}%`;
  find('.battery b', card).textContent = `${battery} seconds`;
  scenes.push(portrait(find('canvas', card), type));
}

const sprites = DRONE_TYPES.map((type) => {
  const c = document.createElement('canvas');
  c.width = c.height = 112;
  const g = c.getContext('2d')!;
  g.setTransform(2.3, 0, 0, 2.3, 56, 56);
  drawDrone(g, type, { x: 0, y: 0 }, -0.6, 1, 0, 0.3);
  return c.toDataURL();
});
find('#traffic').innerHTML = [0, 10, 20, 30].map((score) => {
  const { maxDrones, interval } = difficulty(score);
  const fleet = Array.from({ length: maxDrones }, (_, i) => `<img src="${sprites[i % 3]}" alt="">`).join('');
  return `<li><p class="at">${score ? `${score} landed` : 'Take-off'}</p><p class="fleet">${fleet}</p>
    <p class="load"><b>${maxDrones} drones</b> at once, one every ${interval.toFixed(1)} seconds</p></li>`;
}).join('');

// ---- Play: the game opens over the page, so there is nothing to load twice --

/** Name today's challenge on its links, or this device's result once it has been flown. */
function labelDaily(): void {
  const day = today();
  const score = readAttempt(day);
  for (const link of document.querySelectorAll('.daily')) {
    link.textContent = score === null ? `Daily challenge, ${dayName(day, true)}` : `Today's daily: ${score} landed`;
  }
}
labelDaily();
document.addEventListener('visibilitychange', labelDaily);

keepInstallEvent();
const player = find<HTMLDialogElement>('#player');
const frameBox = find<HTMLElement>('#stage');
for (const link of document.querySelectorAll<HTMLAnchorElement>('a[href^="play.html"]')) {
  link.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const frame = document.createElement('iframe');
    frame.src = link.getAttribute('href')!;
    frame.title = 'Sky Jam game';
    frame.addEventListener('load', () => frame.focus());
    frameBox.replaceChildren(frame);
    player.showModal();
    document.documentElement.style.overflow = 'hidden';
  });
}
player.addEventListener('close', () => {
  frameBox.replaceChildren();
  labelDaily();
  document.documentElement.style.overflow = '';
});
// Escape pauses the game; only the button leaves it.
player.addEventListener('cancel', (e) => e.preventDefault());
find('#leave').addEventListener('click', () => player.close());

// ---- Run --------------------------------------------------------------------

scenes.push(demo(find('#demo'), find('#caption')));
for (const canvas of document.querySelectorAll<HTMLCanvasElement>('[data-stage]')) {
  scenes.push(vignette(canvas, STAGES[canvas.dataset.stage!]!));
}
const sizes = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const scene = scenes.find((s) => s.canvas === target)!;
    if (!target.clientWidth) continue;
    scene.fit();
    scene.step(0);
  }
});
const sight = new IntersectionObserver((entries) => {
  for (const e of entries) scenes.find((s) => s.canvas === e.target)!.visible = e.isIntersecting;
});
for (const { canvas } of scenes) {
  sizes.observe(canvas);
  sight.observe(canvas);
}

let last = performance.now();
function frame(now: number): void {
  const dt = clamp((now - last) / 1000, 0, 0.05);
  last = now;
  if (!player.open) for (const scene of scenes) if (scene.visible) scene.step(dt);
  requestAnimationFrame(frame);
}
if (!still) requestAnimationFrame(frame);
