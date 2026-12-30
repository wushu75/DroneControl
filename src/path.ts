import { clamp, dist, lerp, segmentHitsRect } from './geometry.ts';
import type { Rect, Vec } from './geometry.ts';

/** Ignore pointer samples closer together than this: they are hand tremor. */
const MIN_SAMPLE = 3;
/** Spacing of the points that get smoothed, and how many smoothing passes run. */
const SMOOTH_STEP = 6;
const SMOOTH_PASSES = 10;
/** Spacing of the finished path. */
const PATH_STEP = 4;

/** Re-space a polyline evenly, keeping its exact first and last points. */
export function resample(pts: readonly Vec[], step: number): Vec[] {
  const first = pts[0];
  const last = pts[pts.length - 1];
  if (!first || !last) return [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) total += dist(pts[i - 1]!, pts[i]!);
  if (total === 0) return [{ ...first }];

  const n = Math.max(1, Math.round(total / step));
  const gap = total / n;
  const out: Vec[] = [{ ...first }];
  let walked = 0;
  let next = gap;
  for (let i = 1; i < pts.length && out.length < n; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const d = dist(a, b);
    while (d > 0 && walked + d >= next && out.length < n) {
      const t = (next - walked) / d;
      out.push({ x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) });
      next += gap;
    }
    walked += d;
  }
  out.push({ ...last });
  return out;
}

/** Turn raw pointer samples into a smooth line. The ends never move. */
export function smooth(raw: readonly Vec[]): Vec[] {
  let pts = resample(raw, SMOOTH_STEP);
  for (let pass = 0; pass < SMOOTH_PASSES; pass++) {
    pts = pts.map((p, i) => {
      const a = pts[i - 1];
      const b = pts[i + 1];
      if (!a || !b) return p;
      return { x: (a.x + 2 * p.x + b.x) / 4, y: (a.y + 2 * p.y + b.y) / 4 };
    });
  }
  return resample(pts, PATH_STEP);
}

/** An immutable line a drone can fly, addressed by distance along it. */
export class FlightPath {
  readonly pts: readonly Vec[];
  readonly length: number;
  private readonly at: number[];

  constructor(pts: readonly Vec[]) {
    this.pts = pts;
    this.at = [0];
    for (let i = 1; i < pts.length; i++) this.at.push(this.at[i - 1]! + dist(pts[i - 1]!, pts[i]!));
    this.length = this.at[this.at.length - 1]!;
  }

  get end(): Vec {
    return this.pts[this.pts.length - 1]!;
  }

  /** Index of the segment that holds distance s. */
  indexAt(s: number): number {
    let lo = 0;
    let hi = this.pts.length - 2;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.at[mid]! <= s) lo = mid;
      else hi = mid - 1;
    }
    return Math.max(0, lo);
  }

  pointAt(s: number): Vec {
    const i = this.indexAt(s);
    const a = this.pts[i]!;
    const b = this.pts[i + 1] ?? a;
    const d = dist(a, b);
    const t = d ? clamp((s - this.at[i]!) / d, 0, 1) : 0;
    return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
  }

  /** Travel direction, read over a short window so it turns smoothly. */
  angleAt(s: number): number {
    const a = this.pointAt(Math.max(0, s - 5));
    const b = this.pointAt(Math.min(this.length, s + 5));
    return Math.atan2(b.y - a.y, b.x - a.x);
  }

  hits(zones: readonly Rect[]): boolean {
    return zones.some((z) => this.pts.some((p, i) => i > 0 && segmentHitsRect(this.pts[i - 1]!, p, z)));
  }
}

/** A path while the pointer is still down. */
export class Stroke {
  private readonly raw: Vec[];
  private cached: FlightPath | null = null;

  constructor(start: Vec) {
    this.raw = [{ ...start }];
  }

  /** Returns false when the sample was too close to the last one to matter. */
  add(p: Vec): boolean {
    if (dist(this.raw[this.raw.length - 1]!, p) < MIN_SAMPLE) return false;
    this.raw.push({ ...p });
    this.cached = null;
    return true;
  }

  /** The smoothed line: what is shown while drawing is exactly what is flown. */
  get path(): FlightPath {
    return (this.cached ??= new FlightPath(smooth(this.raw)));
  }

  /** Checks the hand-drawn line and the smoothed one, so neither can cut a corner. */
  hits(zones: readonly Rect[]): boolean {
    return new FlightPath(this.raw).hits(zones) || this.path.hits(zones);
  }
}
