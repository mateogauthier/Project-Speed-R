// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type * as THREE from "three";
import type { VehicleState } from "./vehicle.ts";

/**
 * The original's skid, scrape and impact sounds: when each starts and stops (`0x004bd420`), and
 * when an impact plays (`0x00439c10`, `0x00439d80`, `0x004dd830`). See
 * docs/executable/audio.md#skid-and-scrape-sounds. No audio here: the caller plays the events.
 */

export const SKID_EVENT = "Game/Skid_001";
export const SCRAPE_EVENT = "Game/Scrape_001";
export const IMPACT_EVENT = "Game/Impact";

/** The scrape (and the edge impact's sound) needs the driver faster than this. */
export const SCRAPE_MIN_SPEED = 20;

/** What a looping sound should do this tick. */
export type LoopCommand = "start" | "fade-out" | "stop" | null;

/** Starts and stops one looping sound, remembering whether it plays (a bit of `+0x4b1`). */
class Loop {
  playing = false;
  /** `on`: it should play; `grounded`: a stop fades out (else it stops at once). */
  update(on: boolean, grounded: boolean): LoopCommand {
    if (on === this.playing) return null;
    this.playing = on;
    return on ? "start" : grounded ? "fade-out" : "stop";
  }
}

/**
 * A human driver's skid and scrape (`0x004bd420`; other cars have none). The skid plays while
 * the car slides at a boost level other than 4; the scrape while the roof touches something or
 * the car is in the grind strip, faster than 20. Either stops with its fade on the ground and at
 * once in the air. (The original also needs the per-car flag `+0x4b2` bit 0 to start them,
 * which ours takes as set.)
 */
export class SurfaceSounds {
  private readonly skid = new Loop();
  private readonly scrape = new Loop();

  tick(
    s: Pick<
      VehicleState,
      "sliding" | "boostLevel" | "roofContact" | "inStrip" | "speed" | "grounded"
    >,
  ): {
    skid: LoopCommand;
    scrape: LoopCommand;
  } {
    return {
      skid: this.skid.update(s.sliding && s.boostLevel !== 4, s.grounded),
      scrape: this.scrape.update(
        (s.roofContact || s.inStrip) && Math.abs(s.speed) > SCRAPE_MIN_SPEED,
        s.grounded,
      ),
    };
  }
}

/** A concrete contact plays above this severity… */
export const CONCRETE_IMPACT_MIN_SEVERITY = 0.2;
/** …and once the shared wait is above this (seconds since the last impact, about)… */
export const CONCRETE_IMPACT_WAIT = 0.15;
/** …and a contact between cars once it's above this. */
export const CAR_IMPACT_WAIT = 0.2;
/** After an impact sound the wait restarts at this minus up to `IMPACT_WAIT_JITTER`. */
export const IMPACT_WAIT_START = 0.04;
export const IMPACT_WAIT_JITTER = 0.08;

/** A concrete contact's severity: 0.01 × the speed into it, from 0.1 to 1 (`0x00439c10`). */
export function concreteSeverity(speed: number): number {
  return Math.min(1, Math.max(0.1, 0.01 * Math.abs(speed)));
}

/**
 * The impacts of one race: one wait shared by every car (a global in the original, advanced by
 * the world's step), and the positions of the `Game/Impact` sounds to play.
 */
export class ImpactSounds {
  private wait = 0;

  constructor(private readonly random: () => number = Math.random) {}

  /**
   * One step: every car's contacts, in order. Returns where impact sounds start. `edgeImpactMin`
   * is the car's `edge_impact_min_impact_vel`.
   */
  step(
    dt: number,
    cars: readonly {
      state: Pick<
        VehicleState,
        "concreteContact" | "carContact" | "edgeImpact" | "speed" | "position"
      >;
      edgeImpactMin: number;
    }[],
  ): THREE.Vector3[] {
    this.wait += dt;
    const out: THREE.Vector3[] = [];
    const played = (at: THREE.Vector3) => {
      out.push(at.clone());
      this.wait = IMPACT_WAIT_START - IMPACT_WAIT_JITTER * this.random();
    };
    for (const { state: s, edgeImpactMin } of cars) {
      const c = s.concreteContact;
      if (
        c &&
        concreteSeverity(c.speed) > CONCRETE_IMPACT_MIN_SEVERITY &&
        this.wait > CONCRETE_IMPACT_WAIT
      ) {
        played(c.point);
      }
      if (s.carContact && this.wait > CAR_IMPACT_WAIT) played(s.carContact);
      // The edge impact has no wait (`0x004dd830`).
      if (s.edgeImpact > edgeImpactMin && Math.abs(s.speed) > SCRAPE_MIN_SPEED) {
        out.push(s.position.clone());
      }
    }
    return out;
  }
}
