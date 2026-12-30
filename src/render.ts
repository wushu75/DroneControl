import { DRONES, DRONE_TYPES, LOW_BATTERY, PAD_RADIUS } from './config.ts';
import type { DroneType } from './config.ts';
import { clamp } from './geometry.ts';
import type { Rect, Vec } from './geometry.ts';
import type { Drone, Game, GameEvent } from './game.ts';
import type { FlightPath } from './path.ts';

const TAU = Math.PI * 2;
const RED = '#ff4338';
const INK = '#0d2b2a';
const REJECT_TIME = 0.8;

/** Paints the game. Holds only visual state: nothing here affects play. */
export class Renderer {
  private readonly g: CanvasRenderingContext2D;
  private readonly canvas: HTMLCanvasElement;
  private ground: HTMLCanvasElement;
  private effects: { event: GameEvent; age: number }[] = [];
  private time = 0;
  private scale = 1;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d')!;
    this.ground = document.createElement('canvas');
  }

  /** w and h are world units; pixels per unit is scale times the display density. */
  resize(w: number, h: number, scale: number, density: number): void {
    this.scale = scale * density;
    this.canvas.width = Math.round(w * this.scale);
    this.canvas.height = Math.round(h * this.scale);
    this.ground = paintGround(w, h, this.scale);
  }

  reset(): void {
    this.effects = [];
  }

  draw(game: Game, dt: number): void {
    this.time += dt;
    for (const event of game.events.splice(0)) this.effects.push({ event, age: 0 });
    for (const e of this.effects) e.age += dt;
    this.effects = this.effects.filter((e) => e.age < 1.6 || (e.event.kind === 'crash' && game.phase === 'over'));

    const g = this.g;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.ground, 0, 0);
    g.setTransform(this.scale, 0, 0, this.scale, 0, 0);

    for (const zone of game.zones) this.zone(zone);
    this.pads(game);

    const drawn = new Set([...game.drawings.values()].map((d) => d.drone));
    for (const drone of game.drones) {
      if (drone.path) this.path(drone.path, drone.type, drone.travelled, drawn.has(drone) ? 0.25 : 0.8, 3);
    }
    for (const { drone, stroke } of game.drawings.values()) this.path(stroke.path, drone.type, 0, 1, 4.5);

    for (const e of this.effects) if (e.event.kind === 'reject') this.rejected(e.event.path, e.age);
    for (const e of this.effects) if (e.event.kind === 'land') this.touchdown(e.event, e.age);
    for (const drone of game.drones) this.drone(drone);
    if (game.phase === 'playing') for (const drone of game.drones) this.battery(drone);
    for (const next of game.incoming) this.incoming(next.pos, next.dir, next.type, game);
    for (const e of this.effects) if (e.event.kind === 'crash') this.explosion(e.event.pos, e.age);
  }

  private pulse(rate: number): number {
    return 0.5 + 0.5 * Math.sin(this.time * rate);
  }

  private circle(p: Vec, r: number): void {
    this.g.beginPath();
    this.g.arc(p.x, p.y, Math.max(0, r), 0, TAU);
  }

  private zone(z: Rect): void {
    const g = this.g;
    const flash = this.effects.some((e) => e.event.kind === 'reject' && e.event.zone === z && e.age < REJECT_TIME);
    g.save();
    g.beginPath();
    g.rect(z.x, z.y, z.w, z.h);
    g.fillStyle = RED;
    g.globalAlpha = flash ? 0.55 : 0.24;
    g.fill();
    g.clip();
    g.globalAlpha = 0.38;
    g.strokeStyle = RED;
    g.lineWidth = 5;
    g.beginPath();
    for (let x = z.x - z.h; x < z.x + z.w; x += 20) {
      g.moveTo(x, z.y + z.h);
      g.lineTo(x + z.h, z.y);
    }
    g.stroke();
    g.restore();
    g.strokeStyle = RED;
    g.lineWidth = 3;
    g.strokeRect(z.x, z.y, z.w, z.h);
    label(g, 'No-fly zone', z.x + z.w / 2, z.y + z.h / 2, '#fff', 'rgba(96,14,12,.85)');
  }

  private pads(game: Game): void {
    const g = this.g;
    const wanted = new Set([...game.drawings.values()].map((d) => d.drone.type));
    const aimed = new Set(
      [...game.drawings.values()].filter((d) => game.endsInPad(d.drone.type, d.stroke.path)).map((d) => d.drone.type),
    );
    for (const { type, pos } of game.pads) {
      const { color, name } = DRONES[type];
      if (wanted.has(type)) {
        this.circle(pos, PAD_RADIUS + 5 + 7 * this.pulse(7));
        g.strokeStyle = color;
        g.globalAlpha = 0.6;
        g.lineWidth = 3;
        g.stroke();
        g.globalAlpha = 1;
      }
      this.circle(pos, PAD_RADIUS);
      g.fillStyle = '#17302f';
      g.fill();
      g.fillStyle = color;
      g.globalAlpha = aimed.has(type) ? 0.55 : 0.16;
      g.fill();
      g.globalAlpha = 1;
      g.lineWidth = 4;
      g.strokeStyle = color;
      g.stroke();
      // Marker lights round the rim.
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU + Math.PI / 8;
        this.circle({ x: pos.x + Math.cos(a) * (PAD_RADIUS - 9), y: pos.y + Math.sin(a) * (PAD_RADIUS - 9) }, 2.2);
        g.fillStyle = '#fff';
        g.globalAlpha = 0.35 + 0.65 * Math.max(0, Math.sin(this.time * 3 - i * (TAU / 8)));
        g.fill();
        g.globalAlpha = 1;
      }
      g.save();
      g.translate(pos.x, pos.y);
      drawIcon(g, type, 17, color);
      g.restore();
      label(g, name, pos.x, pos.y + PAD_RADIUS + 15, INK, color);
    }
  }

  private trace(path: FlightPath, from: number): void {
    const g = this.g;
    const start = path.pointAt(from);
    g.beginPath();
    g.moveTo(start.x, start.y);
    for (let i = path.indexAt(from) + 1; i < path.pts.length; i++) g.lineTo(path.pts[i]!.x, path.pts[i]!.y);
  }

  private path(path: FlightPath, type: DroneType, from: number, alpha: number, width: number): void {
    const g = this.g;
    if (path.pts.length < 2) return;
    g.save();
    g.lineCap = g.lineJoin = 'round';
    this.trace(path, from);
    g.globalAlpha = alpha * 0.45;
    g.strokeStyle = INK;
    g.lineWidth = width + 4;
    g.stroke();
    g.globalAlpha = alpha;
    g.strokeStyle = DRONES[type].color;
    g.lineWidth = width;
    g.stroke();
    this.circle(path.end, width + 2);
    g.fillStyle = DRONES[type].color;
    g.fill();
    g.restore();
  }

  private rejected(path: FlightPath, age: number): void {
    if (age > REJECT_TIME) return;
    const g = this.g;
    g.save();
    g.globalAlpha = 1 - age / REJECT_TIME;
    g.strokeStyle = RED;
    g.lineCap = 'round';
    g.lineWidth = 5;
    g.setLineDash([9, 10]);
    this.trace(path, 0);
    g.stroke();
    g.setLineDash([]);
    g.strokeStyle = '#fff';
    g.beginPath();
    for (const s of [-1, 1]) {
      g.moveTo(path.end.x - 9, path.end.y - 9 * s);
      g.lineTo(path.end.x + 9, path.end.y + 9 * s);
    }
    g.stroke();
    g.restore();
  }

  private drone(drone: Drone): void {
    const g = this.g;
    if (drone.alert) {
      this.circle(drone.pos, 27 + 4 * this.pulse(16));
      g.fillStyle = RED;
      g.globalAlpha = 0.3;
      g.fill();
      g.globalAlpha = 1;
      g.strokeStyle = RED;
      g.lineWidth = 3;
      g.stroke();
    }
    this.sprite(drone.type, drone.pos, drone.heading, 1, 1);
  }

  private sprite(type: DroneType, pos: Vec, heading: number, size: number, height: number): void {
    drawDrone(this.g, type, pos, heading, size, height, this.time);
  }

  private battery(drone: Drone): void {
    const g = this.g;
    const w = 34;
    const x = drone.pos.x - w / 2;
    const y = drone.pos.y - 34;
    const low = drone.battery < LOW_BATTERY;
    g.fillStyle = INK;
    g.beginPath();
    g.roundRect(x - 2, y - 2, w + 4, 9, 3);
    g.fill();
    if (low && this.pulse(12) > 0.5) {
      g.strokeStyle = '#fff';
      g.lineWidth = 1.5;
      g.stroke();
    }
    g.fillStyle = low ? RED : drone.battery < 0.5 ? '#ffb02e' : '#a5ec6b';
    g.fillRect(x, y, w * drone.battery, 5);
  }

  /** An arrow on the screen edge where the next drone will appear. */
  private incoming(pos: Vec, dir: number, type: DroneType, game: Game): void {
    const g = this.g;
    g.save();
    g.translate(clamp(pos.x, 24, game.w - 24), clamp(pos.y, 24, game.h - 24));
    g.globalAlpha = 0.45 + 0.55 * this.pulse(11);
    g.rotate(dir);
    g.fillStyle = DRONES[type].color;
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(16, 0);
    g.lineTo(-10, -13);
    g.lineTo(-4, 0);
    g.lineTo(-10, 13);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
  }

  private touchdown(e: { pos: Vec; type: DroneType; heading: number }, age: number): void {
    const g = this.g;
    const t = clamp(age / 0.5, 0, 1);
    if (t < 1) this.sprite(e.type, e.pos, e.heading, 1 - 0.45 * t, 1 - t);
    if (age > 1.1) return;
    g.save();
    g.globalAlpha = 1 - age / 1.1;
    this.circle(e.pos, 14 + age * 60);
    g.strokeStyle = '#fff';
    g.lineWidth = 4;
    g.stroke();
    g.fillStyle = '#fff';
    g.strokeStyle = INK;
    g.lineWidth = 5;
    g.lineJoin = 'round';
    g.font = '700 26px B612, "Segoe UI", sans-serif';
    g.textAlign = 'center';
    g.strokeText('+1', e.pos.x, e.pos.y - 22 - age * 34);
    g.fillText('+1', e.pos.x, e.pos.y - 22 - age * 34);
    g.restore();
  }

  private explosion(pos: Vec, age: number): void {
    const g = this.g;
    g.save();
    const t = clamp(age / 0.7, 0, 1);
    const ease = 1 - (1 - t) ** 3;
    this.circle(pos, 30 + ease * 40);
    g.strokeStyle = '#fff';
    g.lineWidth = 5 * (1 - t);
    if (t < 1) g.stroke();
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4;
      const r = ease * (16 + ((i * 17) % 30));
      this.circle({ x: pos.x + Math.cos(a) * r, y: pos.y + Math.sin(a) * r }, 15 - 5 * ease - (i % 4) * 2);
      g.globalAlpha = 1 - 0.35 * t;
      g.fillStyle = ['#ffe08a', '#ff8a2b', RED, '#3a4746'][i % 4]!;
      g.fill();
    }
    g.restore();
  }
}

/** height runs from 1 (cruising) to 0 (on the ground) and moves the shadow in. */
export function drawDrone(
  g: CanvasRenderingContext2D, type: DroneType, pos: Vec, heading: number, size: number, height: number, time: number,
): void {
  for (const shadow of [true, false]) {
    g.save();
    g.translate(pos.x + (shadow ? 9 * height : 0), pos.y + (shadow ? 13 * height : 0));
    g.rotate(heading);
    g.scale(size, size);
    if (shadow) g.globalAlpha *= 0.3;
    const body = shadow ? '#04100f' : DRONES[type].color;
    g.strokeStyle = shadow ? body : '#f4f7f2';
    g.lineWidth = 4;
    g.lineCap = 'round';
    g.beginPath();
    for (const s of [-1, 1]) {
      g.moveTo(-12, -12 * s);
      g.lineTo(12, 12 * s);
    }
    g.stroke();
    for (const x of [-13, 13]) {
      for (const y of [-13, 13]) {
        g.beginPath();
        g.arc(x, y, 7.5, 0, TAU);
        g.fillStyle = shadow ? body : 'rgba(240,250,248,.4)';
        g.fill();
        if (shadow) continue;
        const a = time * 26 + x + y;
        g.strokeStyle = 'rgba(13,43,42,.75)';
        g.lineWidth = 1.8;
        g.beginPath();
        g.moveTo(x - Math.cos(a) * 7, y - Math.sin(a) * 7);
        g.lineTo(x + Math.cos(a) * 7, y + Math.sin(a) * 7);
        g.stroke();
      }
    }
    g.beginPath();
    g.roundRect(-13, -9.5, 26, 19, 8);
    g.fillStyle = body;
    g.fill();
    if (!shadow) {
      g.strokeStyle = INK;
      g.lineWidth = 1.5;
      g.stroke();
      // Nose light shows which way it is facing.
      g.beginPath();
      g.arc(13, 0, 3, 0, TAU);
      g.fillStyle = '#fff';
      g.fill();
      g.stroke();
      g.translate(-2, 0);
      drawIcon(g, type, 6, INK);
    }
    g.restore();
  }
}

/** Box, cross or lens: each type can be told apart without its colour. */
export function drawIcon(g: CanvasRenderingContext2D, type: DroneType, r: number, color: string): void {
  g.fillStyle = g.strokeStyle = color;
  g.lineCap = 'butt';
  g.lineWidth = r * 0.28;
  g.beginPath();
  if (type === 'delivery') {
    g.rect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6);
    g.moveTo(-r * 0.8, -r * 0.2);
    g.lineTo(r * 0.8, -r * 0.2);
    g.moveTo(0, -r * 0.8);
    g.lineTo(0, -r * 0.2);
    g.stroke();
  } else if (type === 'medical') {
    g.rect(-r * 0.32, -r, r * 0.64, r * 2);
    g.rect(-r, -r * 0.32, r * 2, r * 0.64);
    g.fill();
  } else {
    g.arc(0, 0, r * 0.85, 0, TAU);
    g.stroke();
    g.beginPath();
    g.arc(0, 0, r * 0.36, 0, TAU);
    g.fill();
  }
}

function label(g: CanvasRenderingContext2D, text: string, x: number, y: number, ink: string, fill: string): void {
  g.font = '700 13px B612, "Segoe UI", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  const w = g.measureText(text).width + 14;
  g.fillStyle = fill;
  g.beginPath();
  g.roundRect(x - w / 2, y - 10, w, 20, 5);
  g.fill();
  g.fillStyle = ink;
  g.fillText(text, x, y + 1);
  g.textBaseline = 'alphabetic';
}

/** Fields, a river, roads and trees seen from above, painted once per resize. */
export function paintGround(w: number, h: number, scale: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const g = canvas.getContext('2d')!;
  g.scale(scale, scale);
  let seed = 11;
  const rnd = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;

  g.fillStyle = '#23544a';
  g.fillRect(0, 0, w, h);
  const span = Math.hypot(w, h);
  const cell = 118;
  g.save();
  g.translate(w / 2, h / 2);
  g.rotate(-0.2);
  for (let x = -span / 2; x < span / 2; x += cell) {
    for (let y = -span / 2; y < span / 2; y += cell) {
      g.fillStyle = ['#23544a', '#27594c', '#2c604d', '#1f4d47', '#33654b'][Math.floor(rnd() * 5)]!;
      g.fillRect(x + 3, y + 3, cell - 6, cell - 6);
      if (rnd() < 0.4) {
        g.strokeStyle = 'rgba(255,255,255,.035)';
        g.lineWidth = 4;
        g.beginPath();
        for (let i = 14; i < cell - 6; i += 13) {
          g.moveTo(x + i, y + 8);
          g.lineTo(x + i, y + cell - 8);
        }
        g.stroke();
      }
      if (rnd() < 0.35) {
        for (let i = 0; i < 7; i++) {
          const tx = x + 14 + rnd() * (cell - 28);
          const ty = y + 14 + rnd() * (cell - 28);
          const r = 5 + rnd() * 6;
          for (const [dx, color] of [[3, 'rgba(6,28,26,.35)'], [0, '#3a7552']] as const) {
            g.fillStyle = color;
            g.beginPath();
            g.arc(tx + dx, ty + dx, r, 0, TAU);
            g.fill();
          }
        }
      }
    }
  }
  g.restore();

  const curve = (): void => {
    g.beginPath();
    g.moveTo(-20, h * 0.72);
    g.bezierCurveTo(w * 0.3, h * 0.45, w * 0.42, h * 1.02, w * 0.66, h * 0.62);
    g.bezierCurveTo(w * 0.8, h * 0.4, w * 0.86, h * 0.2, w * 1.02, h * 0.12);
  };
  for (const [width, color] of [[66, '#3d6e55'], [54, '#1c5a69'], [30, '#216475']] as const) {
    curve();
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke();
  }
  const road = (x0: number, y0: number, x1: number, y1: number): void => {
    for (const [width, color, dash] of [[17, '#4a6660', []], [1.6, 'rgba(255,255,255,.35)', [10, 12]]] as const) {
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.lineWidth = width;
      g.strokeStyle = color;
      g.setLineDash([...dash]);
      g.stroke();
    }
    g.setLineDash([]);
  };
  road(w * 0.26, -10, w * 0.36, h + 10);
  road(-10, h * 0.2, w + 10, h * 0.02 + 40);
  return canvas;
}

/** Small icons for the start screen. */
export function paintLegend(root: ParentNode): void {
  for (const type of DRONE_TYPES) {
    const canvas = root.querySelector<HTMLCanvasElement>(`canvas[data-type="${type}"]`);
    if (!canvas) continue;
    const g = canvas.getContext('2d')!;
    g.setTransform(2, 0, 0, 2, 44, 44);
    g.beginPath();
    g.arc(0, 0, 20, 0, TAU);
    g.fillStyle = '#17302f';
    g.fill();
    g.strokeStyle = DRONES[type].color;
    g.lineWidth = 2.5;
    g.stroke();
    drawIcon(g, type, 9, DRONES[type].color);
  }
}
