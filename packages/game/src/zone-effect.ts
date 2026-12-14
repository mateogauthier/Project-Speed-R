// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The zone's particle tunnel (`vehicle_zone_effects`; set up by `0x004ef4e0`, updated by
 * `0x004ed420`; docs/executable/car-effects.md#the-zone). While a car is in the zone (boost level
 * 4), eight emitters sit round the track's cross-section 95 m ahead of it: seven on ellipses that
 * turn with time, each with a flash quad, and the eighth anywhere on a wider ring, up to 50 m
 * along. Their particles don't move, so the car drives into them. No drawing here: this says
 * where the emitters and flashes are on one tick, and how many particles each throws.
 */

import { FALLBACK_HALF_WIDTH } from "./ai/sense.ts";
import { profileSection } from "./profile-section.ts";
import type { GuideFrame, TrackGuide } from "./track-guide.ts";

type Vec3 = [number, number, number];

/** The emitters' cross-section is this far ahead of the car along the track (`0x00464bb0`). */
export const ZONE_AHEAD = 95;
/** Particles each emitter throws a second (`+0x4e`, `0x004ef4e0`); the last throws twice as many. */
export const ZONE_RATE = 120;
/** With none due on a tick, one is thrown 3 times in 10 (`rand() % 10 > 6`). */
const ZONE_EXTRA_CHANCE = 0.3;

/**
 * The seven emitters on ellipses: each one's rate of turn, and its ellipse across and up
 * (`0x005c2af0`, `0x005c2b10`, `0x005c2b30`; their eighth values go unused).
 */
const RATES = [1.0, 1.1, 1.5, 0.9, 1.3, 0.78, 1.2];
const ACROSS = [1.0, 1.0, 1.25, 1.5, 1.3, 1.4, 3.6];
const UP = [0.7, 0.85, 0.75, 0.9, 0.8, 0.95, 3.3];
/** The angle turns at this times the time (s), plus this step per emitter (radians). */
const SPIN = 3;
const PHASE_STEP = 15;
/** The ellipses' scale: this times the road's wider half width. */
const RADIUS_PER_HALF_WIDTH = 3;
/** Each emitter is moved by up to this along all three of the frame's axes, every tick. */
const JITTER = 3;
/** Its flash's scale is half that move. */
const FLASH_PER_JITTER = 0.5;
/** The eighth emitter: a ring this many times the radius, and up to this far along the track. */
const LAST_RING = 1.5;
const LAST_ALONG = 50;

/** The particles' emitters (`0x00216fe0` from `0x004eeb60`, and the update's changes to the last). */
export const ZONE_EMITTER = { radius: 0.5, size: 7.5, sizeVariation: 3.5 } as const;
export const ZONE_LAST_EMITTER = { radius: 15, size: 15, sizeVariation: 10 } as const;
/** Every particle: no speed, a life of 1.45 ± 0.5 s, growing for 0.5 s and fading for 0.25 s. */
export const ZONE_PARTICLE = { life: 1.45, lifeVariation: 0.5, grow: 0.5, fade: 0.25 } as const;
/** The flashes: squares this wide at scale 1 (`0x004ee4b0`). */
export const ZONE_FLASH_SIZE = 20;

/**
 * The particles' colour over their life (`0x004ee850`): times are shares of the life, colours red,
 * green, blue and alpha. Flashes of colour between dim grey.
 */
export const ZONE_COLOURS: readonly { time: number; colour: [number, number, number, number] }[] = [
  { time: 0.1, colour: [1, 0.5084, 0.04114, 0] },
  { time: 0.2, colour: [0.1, 0.1, 0.1, 0.1] },
  { time: 0.3, colour: [0.465, 0.465, 0.571, 1] },
  { time: 0.4, colour: [0.1, 0.1, 0.1, 0.1] },
  { time: 0.5, colour: [0.9908, 0.16724, 0.93583, 0.85] },
  { time: 0.6, colour: [0.1, 0.1, 0.1, 0.1] },
  { time: 0.7, colour: [0.5495, 0.96287, 0.47856, 0.8] },
  { time: 0.8, colour: [0, 0, 0.198, 0.5] },
  { time: 0.9, colour: [0, 0.64191, 1, 1] },
  { time: 1.0, colour: [1, 0.5084, 0.04114, 0] },
];

export interface ZoneEmitter {
  position: Vec3;
  /** Particles to throw this tick. */
  count: number;
}

export interface ZoneFlash {
  position: Vec3;
  scale: number;
}

export interface ZoneTick {
  /** Eight: the seven on ellipses, then the last. */
  emitters: ZoneEmitter[];
  /** Seven, one per emitter on an ellipse. */
  flashes: ZoneFlash[];
}

/** How many particles an emitter throws on a tick of `dt` seconds. */
export function zoneCount(dt: number, random: () => number): number {
  const n = Math.trunc(ZONE_RATE * dt);
  return n === 0 && random() < ZONE_EXTRA_CHANCE ? 1 : n;
}

/**
 * One tick of the tunnel at game time `time` (s): `frame` is the track frame `ZONE_AHEAD` ahead
 * of the car, `halfWidth` the road's wider half width there; `random` gives 0 to 1.
 */
export function zoneTick(
  time: number,
  dt: number,
  frame: GuideFrame,
  halfWidth: number,
  random: () => number,
): ZoneTick {
  const radius = RADIUS_PER_HALF_WIDTH * halfWidth;
  const at = (x: number, y: number, z: number): Vec3 => {
    const { position: p, left: l, up: u, forward: f } = frame;
    return [
      p[0] + x * l[0] + y * u[0] + z * f[0],
      p[1] + x * l[1] + y * u[1] + z * f[1],
      p[2] + x * l[2] + y * u[2] + z * f[2],
    ];
  };
  const count = zoneCount(dt, random);
  const emitters: ZoneEmitter[] = [];
  const flashes: ZoneFlash[] = [];
  for (let k = 0; k < RATES.length; k++) {
    const angle = SPIN * time * RATES[k]! + PHASE_STEP * k;
    // The odd ones turn the other way.
    const [c, s] =
      k % 2 === 0 ? [Math.cos(angle), Math.sin(angle)] : [-Math.sin(angle), -Math.cos(angle)];
    const x = c * radius * ACROSS[k]!;
    const y = s * radius * UP[k]!;
    const jitter = random() * JITTER;
    flashes.push({ position: at(x, y, 0), scale: jitter * FLASH_PER_JITTER });
    emitters.push({ position: at(x + jitter, y + jitter, jitter), count });
  }
  // The last: one draw from −1 to 1 gives both its angle (± π) and its distance along.
  const r = 2 * random() - 1;
  const angle = Math.PI * r;
  emitters.push({
    position: at(
      LAST_RING * radius * Math.cos(angle),
      LAST_RING * radius * Math.sin(angle),
      LAST_ALONG * r,
    ),
    count: 2 * count,
  });
  return { emitters, flashes };
}

/**
 * The track frame `ZONE_AHEAD` ahead of lap distance `distance` (`0x004693d0`), and the road's
 * wider half width there (`0x004650f0`: the larger of the two from `0x00464f90`). Ours: one
 * place, where the original takes one on each branch ahead, and `FALLBACK_HALF_WIDTH` where the
 * guide has no profiles.
 */
export function zoneAhead(
  guide: TrackGuide,
  distance: number,
): { frame: GuideFrame; halfWidth: number } {
  const at = distance + ZONE_AHEAD;
  const frame = guide.frameAt(at);
  const section = profileSection(guide, at, frame);
  const left = section?.edge7 ? section.edge7.x : FALLBACK_HALF_WIDTH;
  const right = section?.edge1 ? -section.edge1.x : FALLBACK_HALF_WIDTH;
  return { frame, halfWidth: Math.max(left, right) };
}
