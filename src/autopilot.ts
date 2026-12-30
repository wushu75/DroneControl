import { DRONES, EDGE } from './config.ts';
import { clamp, dist } from './geometry.ts';
import type { Vec } from './geometry.ts';
import type { Drone, Game } from './game.ts';
import { FlightPath } from './path.ts';

/** Pointer ids of its own, clear of any real pointer. */
const POINTER = -1000;
const DRAW_SPEED = 520;
const SAFE_GAP = 78;

/** Plays the demo by drawing routes through the same input calls a person uses. */
export class Autopilot {
  /** Where the imaginary finger is, or null when it is not drawing. */
  finger: Vec | null = null;
  private job: { drone: Drone; path: FlightPath; drawn: number } | null = null;
  private wait = 0.6;
  private readonly game: Game;
  /** Drones a visitor has flown are left alone until their route runs out. */
  private readonly visitors = new Map<Drone, number>();

  constructor(game: Game) {
    this.game = game;
  }

  reset(): void {
    this.job = this.finger = null;
    this.wait = 0.6;
    this.visitors.clear();
  }

  /** Call when a visitor lets go of a drone. */
  leave(drone: Drone): void {
    this.visitors.set(drone, 2.5);
  }

  update(dt: number): void {
    const { game } = this;
    for (const [drone, left] of this.visitors) {
      if (drone.path) continue;
      if (left <= 0) this.visitors.delete(drone);
      else this.visitors.set(drone, left - dt);
    }
    if (this.job) return this.draw(this.job, dt);
    if ((this.wait -= dt) > 0) return;
    this.wait = 0.15;

    const held = new Set([...game.drawings.values()].map((d) => d.drone));
    const free = game.drones.filter((d) => !held.has(d) && !d.entering && !this.visitors.has(d));
    // Trouble first, then drones with nowhere to go, lowest battery first.
    const risky = free.filter((d) => d.path && this.gap(d, d.path, d.travelled, 0) < 44);
    const idle = free.filter((d) => !d.path || !d.landing).sort((a, b) => a.battery - b.battery);
    for (const drone of [...risky, ...idle]) {
      const path = this.plan(drone);
      if (!path || !game.pointerDown(POINTER, drone.pos, 1)) continue;
      this.job = { drone, path, drawn: 0 };
      return;
    }
  }

  private draw(job: NonNullable<Autopilot['job']>, dt: number): void {
    const { game } = this;
    if (game.drawings.get(POINTER)?.drone !== job.drone) {
      this.job = this.finger = null;
      return;
    }
    const target = Math.min(job.path.length, job.drawn + DRAW_SPEED * dt);
    while (job.drawn < target) {
      job.drawn = Math.min(target, job.drawn + 5);
      game.pointerMove(POINTER, job.path.pointAt(job.drawn));
    }
    this.finger = job.path.pointAt(job.drawn);
    if (job.drawn < job.path.length) return;
    game.pointerUp(POINTER);
    this.job = this.finger = null;
    this.wait = 0.35;
  }

  /** Try a fan of curves to the pad and keep the one that stays clearest of traffic. */
  private plan(drone: Drone): FlightPath | null {
    const { game } = this;
    const pad = game.pads.find((p) => p.type === drone.type);
    if (!pad) return null;
    const a = drone.pos;
    const b = pad.pos;
    const far = dist(a, b);
    if (far < 1) return null;
    const nx = -(b.y - a.y) / far;
    const ny = (b.x - a.x) / far;
    let best: FlightPath | null = null;
    let bestScore = -Infinity;
    for (const lead of [40, 110]) {
      for (const bend of [0, 90, -90, 180, -180, 300, -300, 420, -420]) {
        const c1 = { x: a.x + Math.cos(drone.dir) * lead, y: a.y + Math.sin(drone.dir) * lead };
        const c2 = { x: (a.x + b.x) / 2 + nx * bend, y: (a.y + b.y) / 2 + ny * bend };
        const pts: Vec[] = [];
        for (let i = 0; i <= 40; i++) {
          const t = i / 40;
          const u = 1 - t;
          const at = (k: 'x' | 'y'): number =>
            u ** 3 * a[k] + 3 * u * u * t * c1[k] + 3 * u * t * t * c2[k] + t ** 3 * b[k];
          pts.push({ x: clamp(at('x'), EDGE, game.w - EDGE), y: clamp(at('y'), EDGE, game.h - EDGE) });
        }
        const path = new FlightPath(pts);
        if (path.hits(game.zones.map((z) => ({ x: z.x - 16, y: z.y - 16, w: z.w + 32, h: z.h + 32 })))) continue;
        const gap = this.gap(drone, path, 0, path.length / DRAW_SPEED);
        if (gap < 40) continue;
        const score = Math.min(gap, SAFE_GAP) * 6 - path.length;
        if (score > bestScore) {
          best = path;
          bestScore = score;
        }
      }
    }
    return best;
  }

  /** Closest this route would come to any other drone, if they all carry on as they are. */
  private gap(drone: Drone, path: FlightPath, from: number, delay: number): number {
    const speed = DRONES[drone.type].speed;
    const time = delay + (path.length - from) / speed;
    let least = Infinity;
    for (const other of this.game.drones) {
      if (other === drone) continue;
      for (let t = 0; t <= time; t += 0.2) {
        const s = DRONES[other.type].speed * t;
        if (other.path && other.landing && other.travelled + s > other.path.length) break;
        const there = other.path
          ? other.path.pointAt(other.travelled + s)
          : { x: other.pos.x + Math.cos(other.dir) * s, y: other.pos.y + Math.sin(other.dir) * s };
        least = Math.min(least, dist(path.pointAt(from + Math.max(0, t - delay) * speed), there));
      }
    }
    return least;
  }
}
