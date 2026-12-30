import { clamp } from './geometry.ts';

/** All tuning lives here. Distances are world units (see viewport in main.ts), times are seconds. */

export type DroneType = 'delivery' | 'medical' | 'survey';

export interface DroneSpec {
  name: string;
  color: string;
  /** Cruise speed, units per second. */
  speed: number;
  /** Seconds of flight on a full battery. */
  battery: number;
}

export const DRONES: Record<DroneType, DroneSpec> = {
  delivery: { name: 'Delivery', color: '#ffcf3f', speed: 62, battery: 48 },
  medical: { name: 'Medical', color: '#7de3ff', speed: 82, battery: 36 },
  survey: { name: 'Survey', color: '#ff9fe0', speed: 48, battery: 60 },
};
export const DRONE_TYPES: readonly DroneType[] = ['delivery', 'medical', 'survey'];

/** Set to false to make a flat battery cost only that drone instead of the run. */
export const BATTERY_CRASH_ENDS_RUN = true;
export const LOW_BATTERY = 0.25;

export const PAD_RADIUS = 46;
/** Two drones closer than this have collided; closer than WARN_DISTANCE they flash. */
export const HIT_DISTANCE = 27;
export const WARN_DISTANCE = 74;

/** How close a pointer must be to pick a drone up, in world units and in screen pixels. */
export const GRAB_RADIUS = 30;
export const GRAB_PIXELS = 26;
/** Shorter strokes count as a tap and leave the current path alone. */
export const MIN_PATH = 16;

/** Drones without a path turn back this far from the screen edge. */
export const EDGE = 26;
export const LOOK_AHEAD = 55;
export const TURN_RATE = 2.6;
export const ZONE_MARGIN = 20;

/** Flown routes kept for the score card, and the spacing of their points. */
export const MAX_ROUTES = 40;
export const ROUTE_STEP = 8;

/** Seconds of warning before a drone enters. */
export const SPAWN_WARNING = 1.4;
export const SPAWN_CLEARANCE = 150;

/** Traffic for a given score: how many drones may be up, and how often they come. */
export function difficulty(score: number): { maxDrones: number; interval: number } {
  return {
    maxDrones: clamp(2 + Math.floor(score / 3), 2, 12),
    interval: Math.max(1.4, 5 * 0.965 ** score),
  };
}
