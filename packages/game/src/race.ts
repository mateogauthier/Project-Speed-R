// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The race rules, from the original (docs/executable/race-rules.md): the start grid, the phases and
 * start lights, the lap counter with its eighths, lap times, wrong way, standings, split times and
 * the end of the race. Names are ours; the rules and constants are the original's, with their
 * addresses. What is ours is named and listed in docs/gameplay/race-flow.md. Read statically, not
 * yet confirmed in PCSX2.
 */

import * as THREE from "three";
import { lapDistance, lapFraction, lapLength, LINE_T, startPiece } from "./circuit.ts";
import type { TrackGuide } from "./track-guide.ts";
import type { Vehicle } from "./vehicle.ts";

/** Laps per race (ours: every championship race stores 2 in the field we read as the lap count). */
export const DEFAULT_LAPS = 2;

/** A jump of the lap distance by more than this share of a lap is a wrap (`0x005ebf60`, `0x005ebfbc`). */
export const WRAP_THRESHOLD = 0.8;
/** The lap counter's checkpoints: eighths of the lap fraction (`0x004d03b0`). */
export const SECTORS = 8;

/** The intro (phase 1, `0x0040b860`): the glory camera's timer (s). */
export const INTRO_SECONDS = 60;
/** "Ready" (phase 2, `0x0040b730`): the cars are held before the lights (s). */
export const READY_SECONDS = 0.5;
/** The start lights (phase 3, `0x0040b640`): green when this runs out (s). */
export const LIGHTS_SECONDS = 3;
/** The light clock's times for the red and the amber light (s, `0x003f5af0`). */
export const RED_AT = 1;
export const AMBER_AT = 2;
/** The race over (phase 6, `0x00414e50`): the wait before the results (s). */
export const OVER_SECONDS = 5;
/** Once the winner finishes, the humans still racing have this long (s, `0x0040bdc0`). */
export const TIME_LIMIT_SECONDS = 30;
/** A projected finishing time is capped here (s, `0x004b9630`). */
export const PROJECTION_CAP = 5999;

/** Wrong way: velocity along the track below this (units/s = m/s, `0x004bbef0`)… */
export const WRONG_WAY_SPEED = -5;
/** …and the car's forward axis along the track below this (more than 120° off). */
export const WRONG_WAY_HEADING = -0.5;

/** The grid (`0x004fbc50`): the front row's driving fraction on the start piece (`0x005ec210`)… */
export const GRID_FRONT_T = 0.85;
/** …and the fraction between rows (`0x005ebe3c`). */
export const GRID_ROW_T = 0.1;
/** Sideways offsets (m) by slot mod 5, along the turned frame's X (+ is the car's right). */
export const GRID_OFFSETS = [0, -6, 6, -3, 3] as const;

/** Split-time marks along the lap (length units = m, `0x0040aa40`). */
export const SPLIT_SPACING = 30;

/** A grid slot: the piece, its driving fraction and the sideways offset (m, + is right). */
export interface GridSlot {
  /** The original's slot number: driver count − pool index (slot 0 is unused). */
  slot: number;
  row: number;
  piece: number;
  t: number;
  lateral: number;
}

/**
 * The grid slot of the driver at pool index `index` of `count` (`0x004fbc50`): slot = count −
 * index, so the first driver (the human) starts at the back. Rows alternate three cars (centre,
 * ±6) and two (±3), every `GRID_ROW_T` of the start piece back from `GRID_FRONT_T`; the front row
 * has its centre empty. The car faces along the track (the original turns the frame by π about Y,
 * which makes the car's −Z the track's forward and its X the track's right).
 */
export function gridSlot(guide: TrackGuide, index: number, count: number): GridSlot {
  const slot = count - index;
  const column = slot % 5;
  const row = 2 * Math.floor(slot / 5) + (column > 2 ? 1 : 0);
  const t = Math.max(0, Math.min(1, GRID_FRONT_T - GRID_ROW_T * row));
  return { slot, row, piece: startPiece(guide), t, lateral: GRID_OFFSETS[column]! };
}

/** What the lap counter reads each tick (from the follower and the circuit). */
export interface LapCounterInput {
  /** Lap distance / lap length. */
  share: number;
  /** Lap fraction (piece-weighted). */
  fraction: number;
  /** On the start piece (always true without a circuit). */
  onStartPiece: boolean;
  /** Driving fraction along the current piece. */
  t: number;
  /** The stats lap number (R). */
  lap: number;
}

/**
 * The lap counter (`SRVehicleLapCounter`, update `0x004d03b0`): a wrap count for progress and
 * standings, and the eighths that gate an official lap.
 */
export class LapCounter {
  /** Wraps of the lap distance (`+0x24`): +1 forwards over the line, −1 back, never below 0. */
  wraps = 0;
  /** Eighths passed in order this lap (`+0x20`), up to 7. */
  sectors = 0;
  private last = -1;

  reset(): void {
    this.wraps = 0;
    this.sectors = 0;
    this.last = -1;
  }

  /** One tick; returns true on a lap completion (the original's event 2). */
  update(input: LapCounterInput): boolean {
    const d = input.share;
    if (this.last < 0) this.last = d;
    else {
      const delta = d - this.last;
      if (delta > WRAP_THRESHOLD) this.wraps--;
      else if (delta < -WRAP_THRESHOLD) this.wraps++;
      this.wraps = Math.max(0, this.wraps);
      this.last = d;
    }
    if (input.lap >= 1 && Math.trunc(input.fraction * SECTORS) === this.sectors + 1) {
      this.sectors++;
    }
    if (!input.onStartPiece || !(input.t > LINE_T)) return false;
    if (this.sectors !== SECTORS - 1 && input.lap !== 0) return false;
    this.sectors = 0;
    return true;
  }
}

/** A driver's race stats (the original's stats object, `+0x84`). Times in seconds. */
export class RaceStats {
  /** Official lap number R (`+0x20`): 1 after the first crossing from the grid. */
  lap = 0;
  /** Current lap's time (`+0x10`), running only once R > 0. */
  current = 0;
  /** Last lap's time (`+0x18`). */
  last = 0;
  /** Best lap (`+0x14`), negative while there is none. */
  best = -1;
  /** The lap number of the best lap (`+0x24`). */
  bestLap = 0;
  /** Total race time (`+0x1c`), from the green light (so it includes the run to the line). */
  total = 0;
  /** The furthest lap distance this lap (`+0x2c`). */
  furthest = 0;
  /** One-tick pulse: a new lap record (`+0x28`). */
  newBest = false;
  /** One-tick pulse: the final lap has begun (`+0x2a`). */
  finalLap = false;
  /** One-tick pulse: a personal best lap in this race, the first lap's included. */
  personalBest = false;
  /** Set by the race-over phase for cars still racing when the humans finished (flag bit 0). */
  project = false;
  private newBestSource = false;
  private finalLapSource = false;
  private personalBestSource = false;

  /**
   * A crossing that counts (`0x004e5ab0`) in a race of `laps` laps; returns true when the driver
   * has finished. `record` is the human's time-table check (`SRFastestTime`), called on every
   * personal best; null for a computer driver. `timed` false (ours, for the debug start) leaves
   * the lap out of the best lap and the record check.
   */
  completeLap(laps: number, record: ((time: number) => boolean) | null, timed = true): boolean {
    if (timed && this.lap > 0 && (this.current < this.best || this.best < 0)) {
      this.best = this.current;
      this.bestLap = this.lap;
      this.personalBestSource = true;
      if (record) this.newBestSource = record(this.current);
    }
    if (laps >= 1 && this.lap >= laps) return true;
    this.lap++;
    this.last = this.current;
    this.current = 0;
    this.furthest = 0;
    if (this.lap === laps) this.finalLapSource = true;
    return false;
  }

  /** The race timers (`0x004e5c20`), for a driver that hasn't finished. */
  tick(dt: number, clockRunning: boolean, distance: number): void {
    if (clockRunning) {
      this.total += dt;
      if (this.lap > 0) this.current += dt;
    }
    this.newBest = this.newBestSource;
    this.newBestSource = false;
    this.finalLap = this.finalLapSource;
    this.finalLapSource = false;
    this.personalBest = this.personalBestSource;
    this.personalBestSource = false;
    this.furthest = Math.max(this.furthest, distance);
  }
}

/**
 * The race's phases (the mode's `+0x40`): 1 intro, 2 ready, 3 lights, 4 racing, 6 over, 8 results.
 */
export type RacePhase = "intro" | "ready" | "lights" | "racing" | "over" | "results";

/**
 * The driver states we use (`+0x1a8`): 5 intro, 1 held, 2 racing, 6 finished, 13 reset, and 0, a
 * wreck (from `recovery.ts`), while the car waits to be put back.
 */
export type DriverState = "reset" | "intro" | "held" | "racing" | "wreck" | "finished";

/** The start lights (`0x003f5af0`…`0x003f5c00`). */
export type StartLight = "off" | "red" | "amber" | "green";

export interface Racer {
  readonly vehicle: Vehicle;
  readonly human: boolean;
  /** The driver's state; `wreck` while the car is wrecked during the race. */
  state: DriverState;
  readonly stats: RaceStats;
  readonly counter: LapCounter;
  /** Lap distance (m) and lap fraction this tick. */
  lapDistance: number;
  lapFraction: number;
  /** Wraps + lap fraction (`+0x488`): 1.0 is the line after the start. */
  progress: number;
  /** max(progress − 1, 0) × lap length (`+0x490`, piece-weighted, not metres). */
  distanceRaced: number;
  /** Place, 1-based; −1 before the first standings. */
  place: number;
  finished: boolean;
  wrongWay: boolean;
  /** Our addition, for the results: every timed lap. */
  lapTimes: number[];
  /** Split times: the total time at each `SPLIT_SPACING` mark of the current lap. */
  splits: number[];
  lastSplit: number;
}

export interface RaceOptions {
  laps?: number;
  /**
   * How many of the vehicles (the first ones, as in the original's pool) are human, default 1; or
   * which ones, by index (ours: an online race's browser lists its own car first).
   */
  humans?: number | readonly boolean[];
  /** Play the intro phase (ours: skipped by default, as the original's card lets a click do). */
  intro?: boolean;
  /**
   * Start in the racing phase with the counters seeded, as if past the line (ours, for debugging
   * from the middle of a lap). The seeded lap, from the car's place to the line, counts towards
   * the laps but isn't timed: no lap time, no best lap and no record check.
   */
  startRacing?: boolean;
  /** The time limit after the winner finishes (s); ours to change, for tests. */
  timeLimit?: number;
  /** The human's lap-record check (`SRFastestTime`): true when `time` is a new record. */
  record?: (racer: Racer, time: number) => boolean;
}

/** One race: call `step` after each physics step. */
export class Race {
  readonly laps: number;
  readonly racers: Racer[];
  readonly lapLength: number;
  phase: RacePhase;
  /** Seconds left in the current phase's timer (intro, ready, lights, over). */
  phaseTime = 0;
  /** The light clock (phase 3), advanced separately from the phase timer. */
  lightTime = 0;
  /** The race clock (`+0xd0`): runs in the racing phase. */
  clock = 0;
  /** Green has been given (the mode's `+0x79`): the drivers' timers run. */
  timersRunning = false;
  /** Seconds left of the time limit, while it is armed. */
  timeLimit: number | undefined;
  private readonly limitSeconds: number;
  private readonly splitCount: number;
  /** Racers still on the debug start's untimed first lap (ours, `startRacing`). */
  private readonly untimed = new Set<Racer>();

  constructor(
    readonly guide: TrackGuide,
    vehicles: Vehicle[],
    private readonly options: RaceOptions = {},
  ) {
    this.laps = Math.round(options.laps ?? DEFAULT_LAPS);
    this.lapLength = lapLength(guide);
    this.limitSeconds = options.timeLimit ?? TIME_LIMIT_SECONDS;
    this.splitCount = Math.floor(Math.trunc(this.lapLength) / SPLIT_SPACING) + 1;
    const humans = options.humans ?? 1;
    this.racers = vehicles.map((vehicle, i) => ({
      vehicle,
      human: typeof humans === "number" ? i < humans : Boolean(humans[i]),
      state: "reset",
      stats: new RaceStats(),
      counter: new LapCounter(),
      lapDistance: -1,
      lapFraction: -1,
      progress: -1,
      distanceRaced: 0,
      place: -1,
      finished: false,
      wrongWay: false,
      lapTimes: [],
      splits: new Array<number>(this.splitCount).fill(0),
      lastSplit: -1,
    }));
    this.phase = "intro";
    if (options.startRacing) {
      this.enter("racing");
      for (const r of this.racers) {
        const { fraction } = this.measure(r);
        r.counter.wraps = 1;
        r.counter.sectors = Math.min(SECTORS - 1, Math.trunc(fraction * SECTORS));
        r.stats.lap = 1;
        this.untimed.add(r);
      }
    } else if (options.intro) this.enter("intro");
    else this.enter("ready");
  }

  /** The start lights now. */
  get light(): StartLight {
    if (this.phase === "lights") {
      return this.lightTime >= AMBER_AT ? "amber" : this.lightTime >= RED_AT ? "red" : "off";
    }
    return this.timersRunning && this.phase === "racing" ? "green" : "off";
  }

  /** Whether a car may drive: only while racing (a wrecked car ignores its controls anyway). */
  canDrive(vehicle: Vehicle): boolean {
    const r = this.racers.find((x) => x.vehicle === vehicle);
    return r !== undefined && (r.state === "racing" || r.state === "wreck");
  }

  /**
   * Whether a car is held on the grid (driver state 1): its player's controls are read, all but
   * the boost, and the throttle revs the engine for the start boost.
   */
  held(vehicle: Vehicle): boolean {
    return this.racers.find((x) => x.vehicle === vehicle)?.state === "held";
  }

  /** Skips the intro (the original's card calls `GABeginRace` on a click). */
  beginRace(): void {
    if (this.phase === "intro") this.enter("ready");
  }

  /** Advances the race by one physics step. */
  step(dt: number): void {
    this.updatePhase(dt);
    for (const r of this.racers) this.updateRacer(r, dt);
    this.rank();
  }

  /** Racers in standings order (`0x004d15a0`). */
  standings(): Racer[] {
    return [...this.racers].sort(compareRacers);
  }

  /** The race's fastest lap (`0x004d17d0`): the smallest best lap > 0. */
  fastestLap(): { racer: Racer; time: number } | undefined {
    let out: { racer: Racer; time: number } | undefined;
    for (const racer of this.racers) {
      const time = racer.stats.best;
      if (time > 0 && (!out || time < out.time)) out = { racer, time };
    }
    return out;
  }

  private enter(phase: RacePhase): void {
    this.phase = phase;
    switch (phase) {
      case "intro":
        this.phaseTime = INTRO_SECONDS;
        this.setDrivers("intro");
        break;
      case "ready":
        this.phaseTime = READY_SECONDS;
        this.setDrivers("held");
        break;
      case "lights":
        this.phaseTime = LIGHTS_SECONDS;
        this.lightTime = 0;
        this.setDrivers("held");
        break;
      case "racing":
        this.timersRunning = true;
        this.setDrivers("racing");
        break;
      case "over":
        this.phaseTime = OVER_SECONDS;
        this.timeLimit = undefined;
        this.raceOver();
        break;
      case "results":
        break;
    }
  }

  /** Mode events 9–12 (`0x004b8fc0`): set every unfinished driver's state. */
  private setDrivers(state: DriverState): void {
    for (const r of this.racers) {
      if (r.finished) continue;
      r.state = state;
      // Intro and held: the clutch is out until the start (`0x004b9630` cases 5 and 1).
      r.vehicle.held = state === "intro" || state === "held";
    }
  }

  private updatePhase(dt: number): void {
    if (this.phase === "racing") this.clock += dt;
    if (this.timeLimit !== undefined) {
      this.timeLimit -= dt;
      if (this.timeLimit <= 0) {
        this.timeLimit = undefined;
        this.enter("over");
        return;
      }
    }
    if (this.phase === "lights") this.lightTime += dt;
    if (this.phase === "racing" || this.phase === "results") return;
    this.phaseTime -= dt;
    if (this.phaseTime > 0) return;
    const next: Record<string, RacePhase> = {
      intro: "ready",
      ready: "lights",
      lights: "racing",
      over: "results",
    };
    this.enter(next[this.phase]!);
  }

  /** The piece, fraction and lap values of a racer's car now. */
  private measure(r: Racer) {
    const { distance } = r.vehicle.state.guide;
    const { piece, t } = this.guide.place(distance);
    return {
      piece,
      t,
      distance: lapDistance(this.guide, distance),
      fraction: lapFraction(this.guide, piece, t),
    };
  }

  /** The driver race update (`0x004bce70`). */
  private updateRacer(r: Racer, dt: number): void {
    const { vehicle } = r;
    const m = this.measure(r);
    r.lapDistance = m.distance;
    r.lapFraction = m.fraction;
    if (r.state === "racing" && vehicle.state.wrecked) r.state = "wreck";
    else if (r.state === "wreck" && !vehicle.state.wrecked) r.state = "racing";
    if (!r.finished) r.stats.tick(dt, this.timersRunning, m.distance);
    this.recordSplit(r, m.distance);
    const crossed = r.counter.update({
      share: m.distance / this.lapLength,
      fraction: m.fraction,
      onStartPiece: m.piece === startPiece(this.guide),
      t: m.t,
      lap: r.stats.lap,
    });
    if (crossed && !r.finished) this.lapComplete(r);
    r.progress = r.counter.wraps + m.fraction;
    r.distanceRaced = Math.max(r.progress - 1, 0) * this.lapLength;
    r.wrongWay = r.state === "racing" && wrongWay(vehicle);
  }

  /** Event 2 (`0x004b8db0`): a crossing that counts. */
  private lapComplete(r: Racer): void {
    const seeded = this.untimed.delete(r);
    const timed = r.stats.lap > 0 && !seeded ? r.stats.current : undefined;
    const record = r.human ? (time: number) => this.options.record?.(r, time) ?? true : null;
    const done = r.stats.completeLap(this.laps, record, !seeded);
    if (timed !== undefined) r.lapTimes.push(timed);
    if (done) this.finish(r);
  }

  /** Entering state 6 (`0x004b9630`), the first time. */
  private finish(r: Racer): void {
    if (r.finished) return;
    r.finished = true;
    r.state = "finished";
    r.wrongWay = false;
    const s = r.stats;
    if (s.project) {
      // The rest of the current lap at the car's average speed, read literally.
      const speed = r.distanceRaced / s.total;
      const projected = s.total + (this.lapLength - r.lapDistance) / speed;
      s.total = projected >= PROJECTION_CAP || !(speed > 0) ? PROJECTION_CAP : projected;
      // What the code does after it (it looks wrong): best = min(best, total − best).
      s.best = Math.min(s.best, s.total - s.best);
    }
    if (this.phase !== "racing") return;
    // Event 6 (`0x00414ff0`): the winner finished.
    if (r.place === 1) {
      if (!this.humanRacing()) this.enter("over");
      else this.timeLimit ??= this.limitSeconds;
    } else if (r.human && !this.humanRacing()) {
      // Ours: the last human to finish ends the race, standing in for event 5 ("no human
      // racing → over"), whose poster isn't found.
      this.enter("over");
    }
  }

  private humanRacing(): boolean {
    return this.racers.some((r) => r.human && !r.finished);
  }

  /** Phase 6's entry (`0x00414e50`): everyone finishes, the clock stops. */
  private raceOver(): void {
    const humans = this.racers.filter((r) => r.human);
    const humansFinished = humans.length
      ? humans.every((r) => r.finished)
      : (this.racers[0]?.finished ?? false);
    for (const r of this.racers) if (!r.finished) r.stats.project = humansFinished;
    this.timersRunning = false;
    for (const r of this.racers) this.finish(r);
  }

  /**
   * Split times (`0x0040a8f0`), for every driver, finished or not: the total time when each mark
   * of the lap was passed. The overshoot past the mark is taken off only while the car moves
   * forwards (signed speed > 0), as in the original.
   */
  private recordSplit(r: Racer, distance: number): void {
    if (distance < 0) return;
    const k = Math.floor(Math.trunc(distance) / SPLIT_SPACING);
    if (k === r.lastSplit || k >= this.splitCount) return;
    const { speed } = r.vehicle.state;
    const overshoot = speed > 0 ? (distance - SPLIT_SPACING * k) / speed : 0;
    r.splits[k] = Math.max(r.stats.total - overshoot, 0);
    r.lastSplit = k;
  }

  /** Places (`0x004d15a0`), sorted every tick. */
  private rank(): void {
    this.standings().forEach((r, i) => (r.place = i + 1));
  }
}

/**
 * x before y (`0x004d3ab0`): finished drivers by total time, ahead of the rest, who go by
 * progress. Ours: a stable sort (the original's selection sort isn't).
 */
function compareRacers(x: Racer, y: Racer): number {
  if (x.finished && y.finished) return x.stats.total - y.stats.total;
  if (x.finished !== y.finished) return x.finished ? -1 : 1;
  return y.progress - x.progress;
}

const tmpForward = new THREE.Vector3();
const tmpTrack = new THREE.Vector3();

/**
 * Wrong way (`0x004bbef0`): moving back along the track faster than 5 units/s with the car's
 * forward axis more than 120° off the track's direction. No delay.
 */
export function wrongWay(vehicle: Vehicle): boolean {
  const { state } = vehicle;
  tmpTrack.set(...state.guide.forward);
  if (state.velocity.dot(tmpTrack) >= WRONG_WAY_SPEED) return false;
  tmpForward.set(0, 0, -1).applyQuaternion(state.quaternion);
  return tmpForward.dot(tmpTrack) < WRONG_WAY_HEADING;
}

/** Formats seconds as `m:ss.cc`. */
export function formatRaceTime(seconds: number): string {
  const s = Math.max(0, seconds);
  const minutes = Math.floor(s / 60);
  const rest = s - minutes * 60;
  return `${minutes}:${rest.toFixed(2).padStart(5, "0")}`;
}
