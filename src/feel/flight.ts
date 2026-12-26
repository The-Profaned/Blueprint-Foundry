import type { Vec3 } from '../blueprint/types';

/** Speeds of the game's flight mode in cm/s, plain and when sprinting. */
const SPEED = { across: 1400, up: 1400 };
const SPRINT = { across: 2777, up: 2400 };
/** Seconds to cover most of the way to a new speed. A guess, to be tuned against the game. */
const EASE = 0.12;
const MAX_PITCH = 89;

export interface Flight {
  position: Vec3;
  velocity: Vec3;
  /** Degrees. Yaw 0 faces +X and grows towards +Y, as in the game. Positive pitch looks up. */
  yaw: number;
  pitch: number;
}

export interface MoveInput {
  /** Each from -1 to 1. */
  forward: number;
  right: number;
  up: number;
  sprint: boolean;
}

const radians = (degrees: number) => (degrees * Math.PI) / 180;

export function look(flight: Flight, yaw: number, pitch: number): Flight {
  return {
    ...flight,
    yaw: (((flight.yaw + yaw) % 360) + 360) % 360,
    pitch: Math.min(MAX_PITCH, Math.max(-MAX_PITCH, flight.pitch + pitch)),
  };
}

/** Moves for `dt` seconds. W keeps its height however far up or down the camera looks. */
export function fly(flight: Flight, input: MoveInput, dt: number): Flight {
  const cos = Math.cos(radians(flight.yaw));
  const sin = Math.sin(radians(flight.yaw));
  const wish = {
    x: input.forward * cos - input.right * sin,
    y: input.forward * sin + input.right * cos,
    z: input.up,
  };
  const { across, up } = input.sprint ? SPRINT : SPEED;
  const speed = across / Math.max(1, Math.hypot(wish.x, wish.y));
  const target = { x: wish.x * speed, y: wish.y * speed, z: wish.z * up };

  // Solved exactly, so the result doesn't depend on the frame rate.
  const decay = Math.exp(-dt / EASE);
  const axis = (p: number, v: number, t: number) => ({
    v: t + (v - t) * decay,
    p: p + t * dt + (v - t) * EASE * (1 - decay),
  });
  const x = axis(flight.position.x, flight.velocity.x, target.x);
  const y = axis(flight.position.y, flight.velocity.y, target.y);
  const z = axis(flight.position.z, flight.velocity.z, target.z);
  return { ...flight, position: { x: x.p, y: y.p, z: z.p }, velocity: { x: x.v, y: y.v, z: z.v } };
}
