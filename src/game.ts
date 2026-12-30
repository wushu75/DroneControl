import { DRONES, EDGE, GRAB_RADIUS, MIN_PATH, PAD_RADIUS } from './config.ts';
import type { DroneType } from './config.ts';
import { angleDelta, clamp, dist } from './geometry.ts';
import type { Vec } from './geometry.ts';
import { Stroke } from './path.ts';
import type { FlightPath } from './path.ts';

export interface Pad { type: DroneType; pos: Vec }
export interface Drone {
  id: number; type: DroneType; pos: Vec; dir: number; heading: number; speed: number;
  path: FlightPath | null; travelled: number; landing: boolean;
}

export class Game {
  drones: Drone[] = [];
  pads: Pad[] = [];
  strokes = new Map<number, { drone: Drone; stroke: Stroke; from: Vec; moved: boolean }>();
  score = 0;
  w: number;
  h: number;
  private nextId = 1;
  constructor(w: number, h: number) {
    this.w = w; this.h = h;
    this.pads = [{ type: 'delivery', pos: { x: w * 0.75, y: h * 0.6 } }];
  }
  add(type: DroneType, pos: Vec, dir: number): Drone {
    const d: Drone = { id: this.nextId++, type, pos: { ...pos }, dir, heading: dir, speed: DRONES[type].speed, path: null, travelled: 0, landing: false };
    this.drones.push(d);
    return d;
  }
  pointerDown(id: number, p: Vec, grab = GRAB_RADIUS): boolean {
    const d = [...this.drones].sort((a, b) => dist(a.pos, p) - dist(b.pos, p))[0];
    if (!d || dist(d.pos, p) > grab) return false;
    this.strokes.set(id, { drone: d, stroke: new Stroke(d.pos), from: { ...p }, moved: false });
    return true;
  }
  pointerMove(id: number, p: Vec): void {
    const s = this.strokes.get(id);
    if (!s) return;
    if (!s.moved && dist(s.from, p) < 6) return;
    s.moved = true;
    s.stroke.add({ x: clamp(p.x, 4, this.w - 4), y: clamp(p.y, 4, this.h - 4) });
  }
  pointerUp(id: number): void {
    const s = this.strokes.get(id);
    this.strokes.delete(id);
    if (!s || s.stroke.path.length < MIN_PATH) return;
    s.drone.path = s.stroke.path;
    s.drone.travelled = 0;
    s.drone.landing = this.pads.some((p) => p.type === s.drone.type && dist(p.pos, s.stroke.path.end) <= PAD_RADIUS);
  }
  update(dt: number): void {
    const held = new Set([...this.strokes.values()].map((s) => s.drone));
    for (const d of this.drones) {
      const cruise = held.has(d) ? 0 : DRONES[d.type].speed;
      d.speed += (cruise - d.speed) * (1 - Math.exp(-dt / 0.12));
      if (held.has(d)) { d.speed = 0; continue; }
      const step = d.speed * dt;
      if (d.path) {
        d.travelled += step;
        d.pos = d.path.pointAt(d.travelled);
        d.dir = d.path.angleAt(d.travelled);
        if (d.travelled >= d.path.length) {
          d.path = null;
          if (d.landing) { this.score++; this.drones = this.drones.filter((o) => o !== d); }
        }
      } else {
        d.pos = { x: d.pos.x + Math.cos(d.dir) * step, y: d.pos.y + Math.sin(d.dir) * step };
        if (d.pos.x < EDGE || d.pos.x > this.w - EDGE) d.dir = Math.PI - d.dir;
        if (d.pos.y < EDGE || d.pos.y > this.h - EDGE) d.dir = -d.dir;
      }
      d.heading += angleDelta(d.heading, d.dir) * (1 - Math.exp(-dt / 0.09));
    }
  }
}
