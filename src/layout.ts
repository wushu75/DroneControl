import { DRONE_TYPES } from './config.ts';
import type { DroneType } from './config.ts';
import type { Rect, Vec } from './geometry.ts';

export interface Pad { type: DroneType; pos: Vec }
export interface Layout { pads: Pad[]; zones: Rect[] }

/** Fractions of the screen for a landscape view: pads [x, y], zones [x, y, w, h]. */
const MAPS: { pads: [number, number][]; zones: [number, number, number, number][] }[] = [
  {
    pads: [[0.17, 0.34], [0.82, 0.3], [0.52, 0.82]],
    zones: [[0.38, 0.32, 0.17, 0.2], [0.7, 0.56, 0.12, 0.22]],
  },
  {
    pads: [[0.15, 0.74], [0.5, 0.36], [0.86, 0.7]],
    zones: [[0.27, 0.3, 0.11, 0.3], [0.58, 0.6, 0.15, 0.17]],
  },
  {
    pads: [[0.5, 0.56], [0.16, 0.32], [0.84, 0.78]],
    zones: [[0.22, 0.6, 0.16, 0.18], [0.62, 0.26, 0.14, 0.2]],
  },
];
export const MAP_COUNT = MAPS.length;

/** Build a map for this screen. Portrait screens get the same map turned on its side. */
export function makeLayout(w: number, h: number, map: number, types: readonly DroneType[] = DRONE_TYPES): Layout {
  const { pads, zones } = MAPS[map % MAPS.length]!;
  const tall = h > w;
  return {
    pads: pads.map(([a, b], i) => ({
      type: types[i]!,
      pos: tall ? { x: b * w, y: a * h } : { x: a * w, y: b * h },
    })),
    zones: zones.map(([a, b, c, d]) =>
      tall ? { x: b * w, y: a * h, w: d * w, h: c * h } : { x: a * w, y: b * h, w: c * w, h: d * h },
    ),
  };
}
