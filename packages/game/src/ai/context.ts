// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * What the AI's behaviours read each tick, as plain data, so they run without a physics engine
 * (sense.ts builds it from a `Vehicle` and a `Race`; tests build it by hand). Offsets name the
 * original's fields (docs/executable/ai.md): the car (`car`), the driver's track position
 * (`driver+0x80`, here `track`) and the race.
 */

import type * as THREE from "three";
import type { Random } from "./random.ts";

/** The car's state (the handling object). */
export interface AiCar {
  /** Position (`+0x164`), forward axis (`+0x190`), left axis (`+0x180`), velocity (`+0x1a0`). */
  position: THREE.Vector3;
  forward: THREE.Vector3;
  left: THREE.Vector3;
  velocity: THREE.Vector3;
  /** Speed (`+0x15c`, copied to `driver+0x78`). */
  speed: number;
  /** `max_speed_<class>` × `magical_scale` (`+0x590`). */
  maxSpeed: number;
  /** Sliding (`+0x48e`). */
  sliding: boolean;
  /** Boost level 0–4 (`+0x41c`; 4 is the zone). */
  boostLevel: number;
  /** Boosts in hand: the bar has a charge (`driver+0x1a4` → `+0x58`). */
  boosts: number;
  /** In the grind strip by the road's edge (`+0x48a`). */
  inStrip: boolean;
  /** `+0x8f4`, 0–4 (not identified; it widens the collision distance and lowers the slide-start speed). */
  spinClass: number;
}

/** A point of the follower's spline ahead of the car. */
export interface AiPathPoint {
  position: THREE.Vector3;
  /** Unit track direction there. */
  direction: THREE.Vector3;
}

/**
 * The driver's track position (`driver+0x80`), as the behaviours read it. The writer of most of
 * these fields isn't read yet: what they hold is ours (sense.ts says how each is made).
 */
export interface AiTrack {
  /** The follower is on a piece (`+0x40` ≠ 0). */
  onTrack: boolean;
  /** Unit track direction (`+0x6c`). */
  direction: THREE.Vector3;
  /** Unit sideways track vector (`+0x78`): the track's left (deduced). */
  side: THREE.Vector3;
  /** The car's offset along `side` from the driving line (`+0xc0`), and its target (`+0xc4`). */
  offset: number;
  targetOffset: number;
  /** The road's half width on each side, left then right (`+0xa0`/`+0xa4`, `+0xa8`/`+0xac`). */
  width: [number, number];
  /** The room left on each side of the car, left then right (`+0xb0`/`+0xb4`, `+0xb8`/`+0xbc`). */
  room: [number, number];
  /** A spin rate (`+0xc8`), positive turning left. */
  spin: number;
  /**
   * The speed reading (`+0xd8`, `0x0042c330`): the car's engine speed (`+0x160`) × 1.5 × 3.6 ×
   * 0.6214, the units of `boost_when_slow_speed`, `min_car_fu_speed` and `min_throttle_speed`.
   */
  slow: number;
  /** Place in the race, 1-based (`+0xdc`). */
  place: number;
  /** Both profile entries at the follower are enclosed (their `+0xc`): no track-side push. */
  enclosed: boolean;
  /** The follower's spline `distance` ahead (`0x00464bb0`, `0x0046a520`), or null past its end. */
  ahead(distance: number): AiPathPoint | null;
}

/** Another racer, as the avoidance sees it. */
export interface AiOther {
  /** Race distance ahead of this car (`+0x50` difference; negative behind). */
  ahead: number;
  /** Its offset along its own track's side vector (`+0xc0`). */
  offset: number;
  speed: number;
}

/** The race, as the AI reads it. */
export interface AiRace {
  /** The driver is racing (state 2). */
  racing: boolean;
  /** The race clock (s, `driver+0x84` → `+0x1c`). */
  clock: number;
  /** Racers in the race. */
  racers: number;
  /** The race's laps (`race+0x98`). */
  laps: number;
  /** The lap's length: the last entry of the track's distance array (`0x004b87b0`, deduced). */
  lapLength: number;
}

/** The two timers of the track position that the behaviours share (`+0xf0`, `+0xf4`). */
export interface AiTimers {
  /** Slide exit (`+0xf0`). */
  slideExit: number;
  /** Fish-tail damping (`+0xf4`). */
  fishTail: number;
}

/** Another racer, as the alliance behaviour sees it (the race's driver list). */
export interface AllianceRacer {
  /** Which racer (kept between ticks as the behaviour's target, `+0x6c`). */
  id: unknown;
  /** Its driver is racing (state 2). */
  racing: boolean;
  /** A human player (driver flag `+0x4b0` bit `0x40`). */
  human: boolean;
  /** Its car's position (`0x004ba5a0`). */
  position: THREE.Vector3;
  /** Its race distance (`+0x4c`) and lap distance (`+0x50`), less this car's. */
  raceAhead: number;
  lapAhead: number;
  /** Its offset (`+0xc0`) and surface offset (`+0xc4`), less this car's. */
  offsetAhead: number;
  targetOffsetAhead: number;
  /** Its car-fu mercy timer is running (its controller's `+0x10`): it was hit lately. */
  mercy: boolean;
  /** An ally or a rival of this racer (championship relations, `0x003cb550`); else neutral. */
  ally: boolean;
  rival: boolean;
}

/** What only the alliance behaviour reads. */
export interface AllianceSense {
  /** `physics_shape_box_width` and `_length` (`+0x5a4`, `+0x5a8`). */
  width: number;
  length: number;
  /** Angular velocity about the car's forward axis (`+0x1b0` · `+0x190`). */
  roll: number;
  /** In the air after a jack jump (`+0x491`), hyperspinning (`+0x4a1`), spinning (`+0x4a4`). */
  airborne: boolean;
  hyperspin: boolean;
  spinning: boolean;
  /** The spin's angle to turn (`+0x45c`): π for a 180 spin, 2π for a 360. */
  spinAngle: number;
  /** `boosts_required_for_hyper_spin` and `_for_torpedo` (bars `+0x50`, `+0x54`). */
  boostsForHyperSpin: number;
  boostsForTorpedo: number;
  /** Race distance (`+0x4c`). */
  raceDistance: number;
  /** Distance to the next piece when it is a jump, 0 on a jump, else Infinity (`+0xcc`). */
  jumpDistance: number;
  /** `+0xd0`, compared with `jack_jump_corner_distance`. */
  cornerDistance: number;
  /** The other racers. */
  racers: readonly AllianceRacer[];
}

export interface AiContext {
  car: AiCar;
  track: AiTrack;
  race: AiRace;
  others: readonly AiOther[];
  timers: AiTimers;
  random: Random;
  /** The alliance behaviour's view; without it that behaviour does nothing (ours). */
  alliance?: AllianceSense;
}
