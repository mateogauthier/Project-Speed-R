// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * One race with nothing drawn (ours): the track's physics, the cars on the original's grid, the
 * bots' AI, the fixed-step simulation and the race rules. The web app draws and plays one, and a
 * server can run one with no screen at all. Human seats get their controls from the caller each
 * tick (a keyboard and pad here, a player's inputs over the network there); bot seats drive
 * themselves with the original's AI (`VehicleAi`).
 */

import type RAPIER from "@dimforge/rapier3d-compat";
import type { GameSettings, TrackLayout, TrackProfile } from "@speed-r/formats";
import { seasonForms, type AiSettings, type Random } from "./ai/index.ts";
import { VehicleAi } from "./ai/sense.ts";
import type { SpeedClass } from "./handling/index.ts";
import { TrackObstacles } from "./obstacles.ts";
import { createTrackWorld, type CollisionMesh, type Rapier } from "./physics-world.ts";
import { gridSlot, Race, type RaceOptions } from "./race.ts";
import type { Scenery } from "./scenery.ts";
import { Simulation, STEP } from "./simulation.ts";
import { SpeedupPads } from "./speedup-pads.ts";
import { TrackGuide } from "./track-guide.ts";
import { obstacleItems } from "./track-items.ts";
import { Vehicle, type DriverControls, type VehicleControls } from "./vehicle.ts";

/** What a race needs of its track, however it was loaded. */
export interface RaceTrack {
  layout: TrackLayout;
  /** The route: `short`, `medium` or `long`. */
  route: string;
  /** The road profiles (`game/profiles.json`); without them no edge code runs and no obstacles. */
  profiles?: ReadonlyMap<string, TrackProfile> | Record<string, TrackProfile> | null;
  /** The road's collision (the route's baked `geo/fwd_<route>` mesh). */
  road: readonly CollisionMesh[];
  /** The track's scenery, as its resource list names it (`sceneryFromResources`). */
  scenery: readonly Scenery[];
}

/** A seat on the grid: its car's settings, and whether a bot drives it. */
export interface RaceSeat {
  settings: GameSettings;
  bot?: boolean;
}

export interface RaceSimOptions {
  laps: number;
  carClass: SpeedClass;
  /** The class's AI settings; needed when any seat is a bot, or may become one (`takeOver`). */
  ai?: AiSettings;
  /** Draws the bots' forms (a fresh season's). */
  random: Random;
  /** The bots' own generators are seeded from it (`seed · 31 + k`, the k-th bot). */
  seed: number;
  /** Debugging: start the first seat this many metres along the lap, already racing. */
  startAt?: number;
  /** The humans' lap-record check (`Race`'s `record`). */
  record?: RaceOptions["record"];
  /** The time limit after the winner finishes (s); `Race`'s default otherwise. */
  timeLimit?: number;
  /**
   * Each seat's index in the original's pool, which gives its grid slot (humans first, at the
   * back); the seats' own order by default. Ours: an online race's browser lists its own seat
   * first and keeps the server's grid.
   */
  pool?: readonly number[];
}

/** A human seat's controls for the coming tick. */
export type SeatControls = (seat: number, vehicle: Vehicle) => VehicleControls | DriverControls;

const NO_INPUT: VehicleControls = { throttle: 0, brake: 0, steer: 0, boost: false };

export class RaceSim {
  readonly world: RAPIER.World;
  readonly guide: TrackGuide;
  readonly obstacles: TrackObstacles;
  /** One per seat, in the seats' order. */
  readonly vehicles: Vehicle[];
  /** The bots' AI, by seat (none for a human seat). */
  readonly bots: (VehicleAi | undefined)[];
  readonly simulation: Simulation;
  readonly race: Race;
  /** How many seats are human: the first ones in the original's pool. */
  readonly humans: number;
  private readonly options: RaceSimOptions;

  /**
   * Humans come first in the pool (the original's: the race counts the first ones as human, and
   * the grid puts them at the back).
   */
  constructor(rapier: Rapier, track: RaceTrack, seats: readonly RaceSeat[], o: RaceSimOptions) {
    this.options = o;
    const pool = o.pool ?? seats.map((_, k) => k);
    this.humans = seats.filter((s) => !s.bot).length;
    if (seats.some((s, k) => !s.bot !== pool[k]! < this.humans)) {
      throw new Error("RaceSim: the human seats must come before the bots");
    }
    const profiles = track.profiles ?? undefined;
    this.world = createTrackWorld(rapier, track.road, track.scenery);
    this.guide = TrackGuide.fromLayout(track.layout, track.route, profiles);
    const speedupPads = SpeedupPads.fromLayout(track.layout);
    this.obstacles = new TrackObstacles(
      rapier,
      this.world,
      profiles ? obstacleItems(track.layout, track.route, profiles) : [],
    );
    const count = seats.length;
    this.vehicles = seats.map((seat, k) => {
      const slot = gridSlot(this.guide, pool[k]!, count);
      const start =
        k === 0 && o.startAt
          ? {
              startIndex: Math.max(
                0,
                this.guide.samples.findIndex((s) => s.distance >= o.startAt! % this.guide.length),
              ),
            }
          : { startPiece: { piece: slot.piece, t: slot.t }, startLateral: slot.lateral };
      return new Vehicle(rapier, this.world, seat.settings, this.guide, {
        carClass: o.carClass,
        speedupPads,
        // The original's extra capsules are the humans' (`player`).
        player: !seat.bot,
        ...start,
      });
    });
    const botCount = count - this.humans;
    if (botCount && !o.ai) throw new Error("RaceSim: bots need the AI settings");
    // The season's forms (one race: a fresh season), spread and shuffled.
    const forms = botCount ? seasonForms(botCount, o.ai!, o.random) : [];
    this.bots = this.vehicles.map((v, k) => {
      const bot = pool[k]! - this.humans;
      return bot < 0
        ? undefined
        : new VehicleAi(v, o.ai!, { form: forms[bot]!, seed: o.seed * 31 + bot });
    });
    this.simulation = new Simulation(this.world, this.vehicles, this.obstacles);
    this.race = new Race(this.guide, this.vehicles, {
      laps: o.laps,
      humans: seats.map((s) => !s.bot),
      startRacing: Boolean(o.startAt),
      ...(o.record && { record: o.record }),
      ...(o.timeLimit !== undefined && { timeLimit: o.timeLimit }),
    });
  }

  /** One seat's controls this tick: the caller's for a human, the AI's for a bot. */
  private controls(human: SeatControls): (v: Vehicle) => VehicleControls | DriverControls {
    return (v) => {
      const seat = this.vehicles.indexOf(v);
      const bot = this.bots[seat];
      if (!bot) return human(seat, v);
      // Held on the grid until green, and coasting after the finish (ours: the original's
      // autopilot drives on).
      return this.race.canDrive(v) ? bot.controls(STEP, this.race) : NO_INPUT;
    };
  }

  /** One fixed step: the cars, the physics, then the race rules. */
  step(human: SeatControls): void {
    this.simulation.step(this.controls(human));
    this.race.step(STEP);
  }

  /**
   * As many fixed steps as `seconds` covers (`Simulation.advance`), calling `afterStep` after
   * each one's race rules; returns the leftover fraction of a step, to draw between steps.
   */
  advance(seconds: number, human: SeatControls, afterStep?: () => void): number {
    return this.simulation.advance(seconds, this.controls(human), () => {
      this.race.step(STEP);
      afterStep?.();
    });
  }

  /**
   * A bot drives `seat` from now on (ours: an online player left). The race still counts it as
   * human, so it still has to finish.
   */
  takeOver(seat: number): void {
    const vehicle = this.vehicles[seat];
    if (!vehicle || this.bots[seat]) return;
    if (!this.options.ai) throw new Error("RaceSim: bots need the AI settings");
    this.bots[seat] = new VehicleAi(vehicle, this.options.ai, {
      seed: this.options.seed * 31 + 1000 + seat,
    });
  }

  /** Frees the physics world; the race can't step after this. */
  free(): void {
    this.world.free();
  }
}
