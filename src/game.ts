import {
  BATTERY_CRASH_ENDS_RUN, DRONES, DRONE_TYPES, EDGE, GRAB_RADIUS, HIT_DISTANCE, LOOK_AHEAD, MAX_ROUTES,
  MIN_PATH, PAD_RADIUS, ROUTE_STEP, SPAWN_CLEARANCE, SPAWN_WARNING, TURN_RATE, WARN_DISTANCE, ZONE_MARGIN, difficulty,
} from './config.ts';
import type { DroneType } from './config.ts';
import { angleDelta, clamp, dist, pointInRect, segmentHitsRect } from './geometry.ts';
import type { Rect, Vec } from './geometry.ts';
import { MAP_COUNT, makeLayout } from './layout.ts';
import type { Pad } from './layout.ts';
import { FlightPath, Stroke } from './path.ts';

export interface Drone {
  id: number;
  type: DroneType;
  pos: Vec;
  /** Direction of travel. */
  dir: number;
  /** Direction the sprite faces; eases toward dir. */
  heading: number;
  speed: number;
  /** 1 is full, 0 is empty. */
  battery: number;
  path: FlightPath | null;
  travelled: number;
  /** Where it has been this run, for the score card. */
  flown: Vec[];
  /** The current path ends inside this drone's own pad. */
  landing: boolean;
  /** Still flying in from off screen. */
  entering: boolean;
  /** Another drone is dangerously close. */
  alert: boolean;
  /** Side chosen while steering round an obstacle: -1, 0 or 1. */
  turn: number;
}

export interface Incoming { type: DroneType; pos: Vec; dir: number; wait: number }
export interface Route { type: DroneType; pts: Vec[] }
export interface Drawing { drone: Drone; stroke: Stroke; from: Vec; moved: boolean }

export type Phase = 'ready' | 'playing' | 'over';
export type CrashReason = 'collision' | 'battery';
export type GameEvent =
  | { kind: 'land'; pos: Vec; type: DroneType; heading: number }
  | { kind: 'reject'; path: FlightPath; zone: Rect }
  | { kind: 'crash'; pos: Vec; reason: CrashReason };

const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + 2 * m, h: r.h + 2 * m });

/** The whole simulation. Knows nothing about the DOM, so it can be tested on its own. */
export class Game {
  phase: Phase = 'ready';
  score = 0;
  landed = 0;
  landedBy: Record<DroneType, number> = { delivery: 0, medical: 0, survey: 0 };
  crash: CrashReason | null = null;
  crashAt: Vec | null = null;
  /** Routes flown by the most recent drones to land. */
  routes: Route[] = [];
  drones: Drone[] = [];
  incoming: Incoming[] = [];
  pads: Pad[] = [];
  zones: Rect[] = [];
  /** One entry per pointer, so several fingers can draw at once. */
  drawings = new Map<number, Drawing>();
  /** Things that happened since the last drain, for sound and visual effects. */
  events: GameEvent[] = [];

  w: number;
  h: number;
  private readonly casual: () => number;
  private random: () => number;
  /** A daily run: what arrives next, and where, must not depend on how it is being flown. */
  private fixed = false;
  /** The map was turned on its side for a portrait screen. */
  private tall = false;
  /** The last two planned entries, as fractions of a landscape screen. */
  private recent: Vec[] = [];
  private nextId = 1;
  private spawnIn = 0;
  private bag: DroneType[] = [];

  constructor(w: number, h: number, random: () => number = Math.random) {
    this.w = w;
    this.h = h;
    this.casual = this.random = random;
    this.newMap();
    // Something to look at behind the start screen.
    for (const type of DRONE_TYPES) {
      const pad = this.pads.find((p) => p.type === type)!;
      this.add(type, { x: pad.pos.x, y: pad.pos.y + (pad.pos.y > h / 2 ? -1 : 1) * 90 }, random() * 6);
    }
  }

  /** Pass a seeded source to fly a fixed run: the same map and the same arrivals in the same order. */
  start(seeded?: () => number): void {
    this.random = seeded ?? this.casual;
    this.fixed = !!seeded;
    this.recent = [];
    this.phase = 'playing';
    this.score = 0;
    this.landed = 0;
    this.landedBy = { delivery: 0, medical: 0, survey: 0 };
    this.crash = null;
    this.crashAt = null;
    this.routes = [];
    this.drones = [];
    this.incoming = [];
    this.events = [];
    this.bag = [];
    this.drawings.clear();
    this.spawnIn = 0;
    this.newMap();
  }

  add(type: DroneType, pos: Vec, dir: number, entering = false): Drone {
    const drone: Drone = {
      id: this.nextId++, type, pos: { ...pos }, dir, heading: dir, speed: DRONES[type].speed, battery: 1,
      path: null, travelled: 0, flown: [], landing: false, entering, alert: false, turn: 0,
    };
    this.drones.push(drone);
    return drone;
  }

  // ---- Input -------------------------------------------------------------

  /** Returns true if a drone was picked up. */
  pointerDown(id: number, p: Vec, grab = GRAB_RADIUS): boolean {
    if (this.phase !== 'playing') return false;
    const taken = new Set([...this.drawings.values()].map((d) => d.drone));
    let best: Drone | null = null;
    let bestDist = grab;
    for (const drone of this.drones) {
      const d = dist(drone.pos, p);
      if (d <= bestDist && !taken.has(drone)) {
        best = drone;
        bestDist = d;
      }
    }
    if (!best) return false;
    this.drawings.set(id, { drone: best, stroke: new Stroke(best.pos), from: { ...p }, moved: false });
    return true;
  }

  pointerMove(id: number, p: Vec): void {
    const drawing = this.drawings.get(id);
    if (!drawing) return;
    // A small wobble during a tap is not a path.
    if (!drawing.moved && dist(drawing.from, p) < 6) return;
    drawing.moved = true;
    const added = drawing.stroke.add({ x: clamp(p.x, EDGE, this.w - EDGE), y: clamp(p.y, EDGE, this.h - EDGE) });
    if (!added) return;
    const zone = this.zones.find((z) => drawing.stroke.hits([z]));
    if (zone) {
      // Rejected: the stroke ends here and the drone keeps whatever path it had.
      this.drawings.delete(id);
      this.events.push({ kind: 'reject', path: drawing.stroke.path, zone });
    }
  }

  pointerUp(id: number): void {
    const drawing = this.drawings.get(id);
    this.drawings.delete(id);
    if (!drawing || drawing.stroke.path.length < MIN_PATH) return;
    const { drone, stroke } = drawing;
    drone.path = stroke.path;
    drone.travelled = 0;
    drone.turn = 0;
    drone.landing = this.endsInPad(drone.type, stroke.path);
  }

  pointerCancel(id: number): void {
    this.drawings.delete(id);
  }

  endsInPad(type: DroneType, path: FlightPath): boolean {
    return this.pads.some((pad) => pad.type === type && dist(pad.pos, path.end) <= PAD_RADIUS);
  }

  // ---- Simulation --------------------------------------------------------

  update(dt: number): void {
    if (this.phase === 'over') return;
    // A drone hovers while its path is being drawn, so the line always starts at the drone.
    const held = new Set([...this.drawings.values()].map((d) => d.drone));
    for (const drone of [...this.drones]) {
      if (held.has(drone)) drone.speed = 0;
      else this.fly(drone, dt);
    }
    if (this.phase !== 'playing') return;

    for (const drone of this.drones) {
      drone.battery = Math.max(0, drone.battery - dt / DRONES[drone.type].battery);
    }
    this.checkCollisions();
    this.checkBatteries();
    if (this.phase === 'playing') this.spawn(dt);
  }

  private fly(drone: Drone, dt: number): void {
    drone.speed += (DRONES[drone.type].speed - drone.speed) * (1 - Math.exp(-dt / 0.12));
    const step = drone.speed * dt;
    if (drone.path) this.followPath(drone, drone.path, step);
    else this.wander(drone, step, dt);
    drone.heading += angleDelta(drone.heading, drone.dir) * (1 - Math.exp(-dt / 0.09));

    if (this.phase === 'playing') {
      const at = drone.flown.at(-1);
      if (!at || dist(at, drone.pos) >= ROUTE_STEP) drone.flown.push({ ...drone.pos });
    }

    const { x, y } = drone.pos;
    if (x >= EDGE && x <= this.w - EDGE && y >= EDGE && y <= this.h - EDGE) drone.entering = false;
  }

  private followPath(drone: Drone, path: FlightPath, step: number): void {
    drone.travelled += step;
    drone.pos = path.pointAt(drone.travelled);
    drone.dir = path.angleAt(drone.travelled);
    if (drone.travelled < path.length) return;
    drone.path = null;
    if (drone.landing) this.land(drone);
  }

  private land(drone: Drone): void {
    this.remove(drone);
    this.score += 1;
    this.landed += 1;
    this.landedBy[drone.type] += 1;
    this.routes.push({ type: drone.type, pts: [...drone.flown, { ...drone.pos }] });
    if (this.routes.length > MAX_ROUTES) this.routes.shift();
    this.events.push({ kind: 'land', pos: drone.pos, type: drone.type, heading: drone.heading });
  }

  private remove(drone: Drone): void {
    this.drones = this.drones.filter((d) => d !== drone);
    for (const [id, drawing] of this.drawings) if (drawing.drone === drone) this.drawings.delete(id);
  }

  /** With no path, fly straight on, steering round no-fly zones and away from the edges. */
  private wander(drone: Drone, step: number, dt: number): void {
    const ahead = (angle: number): boolean => {
      const p = { x: drone.pos.x + Math.cos(angle) * LOOK_AHEAD, y: drone.pos.y + Math.sin(angle) * LOOK_AHEAD };
      const outside = p.x < EDGE || p.y < EDGE || p.x > this.w - EDGE || p.y > this.h - EDGE;
      return (outside && !drone.entering) || this.zones.some((z) => pointInRect(p, inflate(z, ZONE_MARGIN)));
    };
    if (ahead(drone.dir)) {
      if (drone.turn === 0) {
        const side = [0.6, 1.2, 1.8, 2.4].flatMap((a) => [a, -a]).find((a) => !ahead(drone.dir + a));
        drone.turn = side && side < 0 ? -1 : 1;
      }
      drone.dir += drone.turn * TURN_RATE * dt;
    } else {
      drone.turn = 0;
    }

    const next = { x: drone.pos.x + Math.cos(drone.dir) * step, y: drone.pos.y + Math.sin(drone.dir) * step };
    // Steering normally suffices. If a path ended right beside an obstacle, bounce off it.
    const zone = this.zones.find((z) => segmentHitsRect(drone.pos, next, z));
    if (zone) {
      const beside = drone.pos.x <= zone.x || drone.pos.x >= zone.x + zone.w;
      drone.dir = beside ? Math.PI - drone.dir : -drone.dir;
      return;
    }
    if (!drone.entering) {
      const m = EDGE / 2;
      if ((next.x < m && Math.cos(drone.dir) < 0) || (next.x > this.w - m && Math.cos(drone.dir) > 0)) {
        drone.dir = Math.PI - drone.dir;
      }
      if ((next.y < m && Math.sin(drone.dir) < 0) || (next.y > this.h - m && Math.sin(drone.dir) > 0)) {
        drone.dir = -drone.dir;
      }
    }
    drone.pos = next;
  }

  private checkCollisions(): void {
    for (const d of this.drones) d.alert = false;
    for (let i = 0; i < this.drones.length; i++) {
      for (let j = i + 1; j < this.drones.length; j++) {
        const a = this.drones[i]!;
        const b = this.drones[j]!;
        const gap = dist(a.pos, b.pos);
        if (gap < WARN_DISTANCE) a.alert = b.alert = true;
        // Drones that are still off screen cannot end a run the player cannot see.
        if (gap < HIT_DISTANCE && !a.entering && !b.entering) {
          this.end('collision', { x: (a.pos.x + b.pos.x) / 2, y: (a.pos.y + b.pos.y) / 2 });
          return;
        }
      }
    }
  }

  private checkBatteries(): void {
    if (this.phase !== 'playing') return;
    for (const drone of this.drones.filter((d) => d.battery <= 0)) {
      if (BATTERY_CRASH_ENDS_RUN) {
        this.end('battery', drone.pos);
        return;
      }
      this.remove(drone);
      this.events.push({ kind: 'crash', pos: drone.pos, reason: 'battery' });
    }
  }

  private end(reason: CrashReason, pos: Vec): void {
    this.phase = 'over';
    this.crash = reason;
    this.crashAt = { ...pos };
    this.drawings.clear();
    this.events.push({ kind: 'crash', pos: { ...pos }, reason });
  }

  // ---- Traffic -----------------------------------------------------------

  private spawn(dt: number): void {
    // Planned entries cannot dodge traffic, so they wait for more room instead.
    const clearance = SPAWN_CLEARANCE * (this.fixed ? 1 : 0.65);
    for (const next of [...this.incoming]) {
      next.wait -= dt;
      if (next.wait > 0 || this.drones.some((d) => dist(d.pos, next.pos) < clearance)) continue;
      this.incoming = this.incoming.filter((i) => i !== next);
      this.add(next.type, next.pos, next.dir, true);
    }

    const { maxDrones, interval } = difficulty(this.score);
    this.spawnIn -= dt;
    const inAir = this.drones.length + this.incoming.length;
    if (inAir === 0) this.spawnIn = Math.min(this.spawnIn, 0.3);
    if (this.spawnIn > 0 || inAir >= maxDrones) return;

    const entry = this.fixed ? this.plannedEntry() : this.findEntry();
    if (!entry) {
      this.spawnIn = 0.3;
      return;
    }
    this.incoming.push({ type: this.nextType(), ...entry, wait: SPAWN_WARNING });
    this.spawnIn = interval;
  }

  /** Pick the emptiest of several random places on the edge, or null if all are crowded. */
  private findEntry(): { pos: Vec; dir: number } | null {
    const r = this.random;
    let best: { pos: Vec; dir: number } | null = null;
    let bestGap = SPAWN_CLEARANCE;
    for (let i = 0; i < 12; i++) {
      const along = 0.15 + r() * 0.7;
      const side = r() * 4;
      const out = 28;
      const pos =
        side < 1 ? { x: along * this.w, y: -out }
        : side < 2 ? { x: this.w + out, y: along * this.h }
        : side < 3 ? { x: along * this.w, y: this.h + out }
        : { x: -out, y: along * this.h };
      const aim = { x: (0.3 + r() * 0.4) * this.w, y: (0.3 + r() * 0.4) * this.h };
      const dir = Math.atan2(aim.y - pos.y, aim.x - pos.x);
      const soon = { x: pos.x + Math.cos(dir) * 130, y: pos.y + Math.sin(dir) * 130 };
      if (this.zones.some((z) => segmentHitsRect(pos, soon, z))) continue;
      const gap = Math.min(...[...this.drones, ...this.incoming].map((o) => dist(o.pos, pos)), 1e6);
      if (gap > bestGap) {
        best = { pos, dir };
        bestGap = gap;
      }
    }
    return best;
  }

  /**
   * The next entry of a fixed run. It is chosen in fractions of a landscape screen, and always uses up the
   * same count of random numbers, so neither the player's flying nor their screen can change the sequence.
   */
  private plannedEntry(): { pos: Vec; dir: number } {
    const r = this.random;
    let at: Vec = { x: 0, y: 0 };
    let aim = at;
    let bestGap = -1;
    for (let i = 0; i < 12; i++) {
      const along = 0.15 + r() * 0.7;
      const side = Math.floor(r() * 4);
      const spot = [{ x: along, y: 0 }, { x: 1, y: along }, { x: along, y: 1 }, { x: 0, y: along }][side]!;
      const target = { x: 0.3 + r() * 0.4, y: 0.3 + r() * 0.4 };
      const gap = Math.min(...this.recent.map((p) => dist(p, spot)), 9);
      if (gap > bestGap) {
        [at, aim, bestGap] = [spot, target, gap];
      }
    }
    this.recent = [at, ...this.recent].slice(0, 2);

    const place = (p: Vec): Vec =>
      this.tall ? { x: p.y * this.w, y: p.x * this.h } : { x: p.x * this.w, y: p.y * this.h };
    const edge = place(at);
    const goal = place(aim);
    const out = 28;
    const pos = {
      x: edge.x <= 0 ? -out : edge.x >= this.w ? this.w + out : edge.x,
      y: edge.y <= 0 ? -out : edge.y >= this.h ? this.h + out : edge.y,
    };
    return { pos, dir: Math.atan2(goal.y - pos.y, goal.x - pos.x) };
  }

  /** Deal types from a shuffled bag so none goes missing for long. */
  private nextType(): DroneType {
    if (!this.bag.length) this.bag = this.shuffled(DRONE_TYPES);
    return this.bag.pop()!;
  }

  private shuffled<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [out[i], out[j]] = [out[j]!, out[i]!];
    }
    return out;
  }

  private newMap(): void {
    this.tall = this.h > this.w;
    const map = Math.floor(this.random() * MAP_COUNT);
    Object.assign(this, makeLayout(this.w, this.h, map, this.shuffled(DRONE_TYPES)));
  }

  /** The window changed size: stretch everything to match, so a run survives it. */
  resize(w: number, h: number): void {
    const sx = w / this.w;
    const sy = h / this.h;
    if (sx === 1 && sy === 1) return;
    const map = (p: Vec): Vec => ({ x: p.x * sx, y: p.y * sy });
    this.w = w;
    this.h = h;
    this.drawings.clear();
    for (const pad of this.pads) pad.pos = map(pad.pos);
    this.zones = this.zones.map((z) => ({ x: z.x * sx, y: z.y * sy, w: z.w * sx, h: z.h * sy }));
    for (const next of this.incoming) next.pos = map(next.pos);
    for (const route of this.routes) route.pts = route.pts.map(map);
    if (this.crashAt) this.crashAt = map(this.crashAt);
    for (const drone of this.drones) {
      if (drone.path) {
        const rest = drone.path.pts.slice(drone.path.indexAt(drone.travelled) + 1);
        drone.path = new FlightPath([drone.pos, ...rest].map(map));
        drone.travelled = 0;
      }
      drone.pos = map(drone.pos);
      drone.flown = drone.flown.map(map);
    }
  }
}
