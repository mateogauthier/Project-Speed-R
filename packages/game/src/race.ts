// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Race flow: the start grid, the countdown, lap counting and timing, standings and the finish.
 *
 * From the data: the start/finish line is at distance 0 of the layout's driving line (the front
 * edge of the painted start grid is there on every layout), and the grid stretches 120–349 m
 * behind it. Everything else here (countdown length, slot spacing, wrong-way rule) is our own
 * choice until the original's rules are reverse engineered; see docs/gameplay/race-flow.md.
 */

import * as THREE from "three";
import type { TrackGuide } from "./track-guide.ts";
import type { Vehicle } from "./vehicle.ts";

/** Laps per race. Every championship race stores 2 in the field we read as the lap count. */
export const DEFAULT_LAPS = 2;
/** Seconds of "3, 2, 1" before the start, with the cars held on the grid. */
export const COUNTDOWN_SECONDS = 3;
/** Distance (m) from the start line back to the pole car's centre. */
export const GRID_FIRST_SLOT = 6;
/** Distance (m) between consecutive grid slots: one repeat of the painted start-grid texture. */
export const GRID_SLOT_SPACING = 7.5;
/** Sideways offset (m) of the two grid columns from the driving line. Pole is on the left. */
export const GRID_COLUMN_OFFSET = 4;
/** Driving backwards along the track faster than this (m/s) counts as going the wrong way… */
const WRONG_WAY_SPEED = 3;
/** …once it has lasted this long (s). */
const WRONG_WAY_SECONDS = 1;
/**
 * Larger jumps (m) in a car's lap distance between two steps are teleports (a respawn, or the
 * nearest-point search snapping to another part of the track), not driving, and don't count.
 */
const MAX_STEP_DISTANCE = 50;

/** A grid slot: where a car starts, as a guide sample and a sideways offset (m, + is right). */
export interface GridSlot {
  index: number;
  lateral: number;
}

/** Grid slot `slot` (0 = pole) on `guide`: staggered two columns behind the start line. */
export function gridSlot(guide: TrackGuide, slot: number): GridSlot {
  const behind = GRID_FIRST_SLOT + slot * GRID_SLOT_SPACING;
  const distance = (((guide.length - behind) % guide.length) + guide.length) % guide.length;
  let index = guide.samples.findIndex((s) => s.distance >= distance);
  if (index < 0) index = 0;
  return { index, lateral: (slot % 2 === 0 ? -1 : 1) * GRID_COLUMN_OFFSET };
}

export type RacePhase = "countdown" | "racing" | "finished";

export interface RacerState {
  readonly vehicle: Vehicle;
  /**
   * Distance driven along the race (m): 0 at the start line, lap length × laps at the finish.
   * Starts slightly negative on the grid.
   */
  distance: number;
  /** Furthest `distance` reached; laps count from this, so backing over the line can't count. */
  best: number;
  /** Completed laps. */
  laps: number;
  /** Duration of each completed lap (s). */
  lapTimes: number[];
  /** Race time when the current lap began (s). */
  lapStart: number;
  /** Race time at the finish (s), once finished. */
  finishTime?: number;
  /** Final position (1-based), once finished. */
  place?: number;
  /** True while the car is driving the wrong way. */
  wrongWay: boolean;
  wrongWayTime: number;
  lastGuideDistance: number;
  /** The car's respawn count when last seen, to tell a respawn from other teleports. */
  respawns: number;
}

export interface RaceOptions {
  laps?: number;
  /** Countdown length (s); 0 starts the race at once. */
  countdown?: number;
}

/** One race: call `step` after each physics step. */
export class Race {
  readonly laps: number;
  readonly racers: RacerState[];
  phase: RacePhase;
  /** Seconds left in the countdown. */
  countdown: number;
  /** Race time since the start (s). */
  time = 0;
  private finishedCount = 0;

  constructor(
    readonly guide: TrackGuide,
    vehicles: Vehicle[],
    options: RaceOptions = {},
  ) {
    this.laps = Math.max(1, Math.round(options.laps ?? DEFAULT_LAPS));
    this.countdown = Math.max(0, options.countdown ?? COUNTDOWN_SECONDS);
    this.phase = this.countdown > 0 ? "countdown" : "racing";
    this.racers = vehicles.map((vehicle) => {
      const d = vehicle.state.guide.distance;
      // Cars on the grid are just behind the line, at the end of the lap.
      const distance = d > guide.length / 2 ? d - guide.length : d;
      return {
        vehicle,
        distance,
        best: distance,
        laps: 0,
        lapTimes: [],
        lapStart: 0,
        wrongWay: false,
        wrongWayTime: 0,
        lastGuideDistance: d,
        respawns: vehicle.state.respawns,
      };
    });
  }

  /** Total race distance (m). */
  get length(): number {
    return this.guide.length * this.laps;
  }

  /** Whether a car may drive: not during the countdown, and not after it has finished. */
  canDrive(vehicle: Vehicle): boolean {
    if (this.phase === "countdown") return false;
    const racer = this.racers.find((r) => r.vehicle === vehicle);
    return racer?.finishTime === undefined;
  }

  /** Advances the race clock and every racer's progress by one physics step. */
  step(dt: number): void {
    if (this.phase === "countdown") {
      this.countdown = Math.max(0, this.countdown - dt);
      if (this.countdown === 0) this.phase = "racing";
      for (const r of this.racers) r.lastGuideDistance = r.vehicle.state.guide.distance;
      return;
    }
    if (this.phase === "racing") this.time += dt;
    for (const r of this.racers) this.track(r, dt);
    if (this.phase === "racing" && this.racers.every((r) => r.finishTime !== undefined)) {
      this.phase = "finished";
    }
  }

  private track(r: RacerState, dt: number): void {
    const { state } = r.vehicle;
    const L = this.guide.length;
    let delta = state.guide.distance - r.lastGuideDistance;
    if (delta > L / 2) delta -= L;
    else if (delta < -L / 2) delta += L;
    r.lastGuideDistance = state.guide.distance;
    if (state.respawns !== r.respawns) {
      // A respawn puts the car back behind where it was lost (for a run-up) or past a jump's gap:
      // carry on from there, on the lap of the furthest point reached.
      r.respawns = state.respawns;
      const d = state.guide.distance;
      r.distance = d + L * Math.round((r.best - d) / L);
    } else if (Math.abs(delta) <= MAX_STEP_DISTANCE) r.distance += delta;
    else r.distance = r.best; // after another teleport, carry on from the furthest point reached

    // Wrong way: moving backwards along the track for a while.
    const along = state.velocity.dot(tmp.set(...state.guide.forward));
    r.wrongWayTime = along < -WRONG_WAY_SPEED ? r.wrongWayTime + dt : 0;
    r.wrongWay = r.wrongWayTime >= WRONG_WAY_SECONDS;

    if (r.finishTime !== undefined) return;
    r.best = Math.max(r.best, r.distance);
    const laps = Math.min(this.laps, Math.max(0, Math.floor(r.best / L)));
    while (r.laps < laps) {
      r.lapTimes.push(this.time - r.lapStart);
      r.lapStart = this.time;
      r.laps++;
    }
    if (r.laps >= this.laps) {
      r.finishTime = this.time;
      r.place = ++this.finishedCount;
    }
  }

  /** Racers in race order: finishers by place, then the rest by distance covered. */
  standings(): RacerState[] {
    return [...this.racers].sort((a, b) => {
      if (a.place !== undefined || b.place !== undefined) {
        return (a.place ?? Infinity) - (b.place ?? Infinity);
      }
      return b.best - a.best;
    });
  }

  /** Fastest completed lap of a racer (s), if any. */
  static bestLap(r: RacerState): number | undefined {
    return r.lapTimes.length ? Math.min(...r.lapTimes) : undefined;
  }
}

const tmp = new THREE.Vector3();

/** Formats seconds as `m:ss.cc`. */
export function formatRaceTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const minutes = Math.floor(s / 60);
  const rest = s - minutes * 60;
  return `${minutes}:${rest.toFixed(2).padStart(5, "0")}`;
}
