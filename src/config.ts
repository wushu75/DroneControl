export type DroneType = 'delivery';
export interface DroneSpec { name: string; color: string; speed: number }

/** Distances are world units (see viewport.ts), times are seconds. */
export const DRONES: Record<DroneType, DroneSpec> = {
  delivery: { name: 'Delivery', color: '#ffcf3f', speed: 62 },
};
export const DRONE_TYPES = Object.keys(DRONES) as DroneType[];

export const PAD_RADIUS = 46;
export const GRAB_RADIUS = 30;
export const MIN_PATH = 16;
export const EDGE = 26;
