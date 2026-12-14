// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The AI's view of a `Vehicle` in a `Race`: the context its behaviours read (context.ts), and
 * `VehicleAi`, which drives a vehicle with an `AiDriver`. The original's track position
 * (`driver+0x80`) is written by `0x004e8110` from the driver's follower and the road profiles
 * (docs/executable/ai.md#the-track-position); ours is made from our guide and the profiles, and
 * each field says how.
 */

import * as THREE from "three";
import type { Vec3 } from "@speed-r/formats";
import { enclosedAt, profileSection } from "../profile-section.ts";
import type { Race } from "../race.ts";
import type { TrackGuide } from "../track-guide.ts";
import type { DriverControls, Vehicle } from "../vehicle.ts";
import type { AllianceTable } from "./alliance.ts";
import type {
  AiContext,
  AiOther,
  AiRace,
  AiTrack,
  AllianceRacer,
  AllianceSense,
} from "./context.ts";
import { AiDriver, type AiDriverOptions } from "./driver.ts";
import type { AiSettings } from "./settings.ts";

/** Ours: the road's half width on each side where the guide has no profiles. */
export const FALLBACK_HALF_WIDTH = 10;
/**
 * The speed reading `+0xd8` (`0x0042c330`): the engine speed × (`0x005ed9c0` · speed / 160 + 1.5)
 * × 3.6 × 0.6214 (`0x005ec790`, `0x005ec794`, `0x005ec008`, `0x005ec00c`). `0x005ed9c0` is 0 in
 * the file and no writer was found, so the factor is a constant (deduced).
 */
export const SPEED_READING = 1.5 * 3.6 * 0.6214;
/** Ours: the car's `+0x8f4` isn't identified; 0 is its smallest value. */
export const SPIN_CLASS = 0;

const v = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);

/** Lap distance `b` − `a`, wrapped to half a lap either way. */
function lapGap(guide: TrackGuide, a: number, b: number): number {
  const L = guide.length;
  return ((((b - a) % L) + 1.5 * L) % L) - L / 2;
}

/** The body's position: the car's (`+0x164`), not the model's origin. */
function bodyPosition(vehicle: Vehicle): THREE.Vector3 {
  const p = vehicle.body.translation();
  return new THREE.Vector3(p.x, p.y, p.z);
}

/** The car's offset along the track's left at its lap distance (ours for `+0xc0`). */
function offsetOf(vehicle: Vehicle): number {
  const f = vehicle.guide.frameAt(vehicle.state.guide.distance);
  return bodyPosition(vehicle).sub(v(f.position)).dot(v(f.left));
}

/**
 * The track sense of a vehicle: the track frame at its lap distance (direction, left), its offset
 * along that left, the road's half widths from the profile's edge points (`FALLBACK_HALF_WIDTH`
 * without profiles) and the room from the car's centre to each, the yaw rate about the track's
 * up for the spin, the speed reading, and the guide's frame ahead for the follower's spline.
 * Ours, against the original's writer `0x004e8110`: both width/room pairs get the edge points'
 * values (the original's second pair, `+0xa8`/`+0xac` with `+0xb8`/`+0xbc`, holds the profile's
 * distances along the surface to the edges and the room from the car's `u`, which our profiles
 * don't keep), the room is clamped at 0, and the spin is about the track's up (the original's is
 * about the car's).
 */
export function trackSense(vehicle: Vehicle, place = 1): AiTrack {
  const { guide } = vehicle;
  const distance = vehicle.state.guide.distance;
  const frame = guide.frameAt(distance);
  const direction = v(frame.forward);
  const side = v(frame.left);
  const offset = bodyPosition(vehicle).sub(v(frame.position)).dot(side);
  const section = profileSection(guide, distance, frame);
  const left = section?.edge7 ? section.edge7.x : FALLBACK_HALF_WIDTH;
  const right = section?.edge1 ? -section.edge1.x : FALLBACK_HALF_WIDTH;
  const w = vehicle.body.angvel();
  // The engine speed (`+0x160`, road-edges.md): the speed when grounded with no car-fu state,
  // slide or shunt wait, else the speed along the track.
  const hs = vehicle.handling.state;
  const velocity = vehicle.state.velocity;
  const plain = hs.grounded && !hs.carfu.active && !hs.sliding && hs.carfu.shuntCooldown <= 0;
  const engineSpeed = plain ? velocity.length() : Math.abs(velocity.dot(direction));
  return {
    onTrack: true,
    direction,
    side,
    offset,
    targetOffset: offset,
    width: [left, right],
    room: [Math.max(0, left - offset), Math.max(0, right + offset)],
    spin: w.x * frame.up[0] + w.y * frame.up[1] + w.z * frame.up[2],
    slow: engineSpeed * SPEED_READING,
    place,
    enclosed: enclosedAt(guide, distance),
    ahead: (d) => {
      const f = guide.frameAt(distance + d);
      return { position: v(f.position), direction: v(f.forward) };
    },
  };
}

/** The race as the AI of `vehicle` reads it; without a race, racing from the start (ours). */
function raceSense(vehicle: Vehicle, race?: Race): AiRace {
  if (!race) {
    return { racing: true, clock: Infinity, racers: 1, laps: 1, lapLength: vehicle.guide.length };
  }
  const racer = race.racers.find((r) => r.vehicle === vehicle);
  return {
    racing: racer?.state === "racing",
    clock: race.clock,
    racers: race.racers.length,
    laps: race.laps,
    // Deduced: the last entry of the track's distance array is the lap's length.
    lapLength: vehicle.guide.length,
  };
}

/** A racer's lap distance (`+0x50`): the race's, from the line, else the guide's. */
function lapDistanceOf(vehicle: Vehicle, race?: Race): number {
  const r = race?.racers.find((x) => x.vehicle === vehicle);
  return r ? r.lapDistance : vehicle.state.guide.distance;
}

/**
 * A racer's race distance (`+0x4c`, `0x004e8110`): the lap distance plus a lap length per lap
 * done. Before the first crossing the original takes a lap off on the start piece past the
 * line; ours takes it off past half a lap.
 */
function raceDistanceOf(vehicle: Vehicle, race?: Race): number {
  const r = race?.racers.find((x) => x.vehicle === vehicle);
  if (!r) return vehicle.state.guide.distance;
  const L = vehicle.guide.length;
  if (r.stats.lap > 0) return (r.stats.lap - 1) * L + r.lapDistance;
  return r.lapDistance > L / 2 ? r.lapDistance - L : r.lapDistance;
}

/**
 * The jump distance (`+0xcc`, `0x004e8110`): 0 on a jump piece; the distance to the next piece's
 * start when that piece is a jump; else none (FLT_MAX there, Infinity here). Only the very next
 * piece is looked at. Ours: the distance wraps round the lap.
 */
export function jumpDistance(guide: TrackGuide, distance: number): number {
  const i = guide.pieceAt(distance);
  if (guide.pieces[i]!.jump) return 0;
  const next = guide.pieces[(i + 1) % guide.pieces.length]!;
  if (!next.jump) return Infinity;
  const L = guide.length;
  return (((next.start - distance) % L) + L) % L;
}

/**
 * `+0xd0`, read by the alliance behaviour against `jack_jump_corner_distance`: set to FLT_MAX by
 * the track position's constructor (`0x004e8740`) and written nowhere found (deduced), so the test
 * always passes.
 */
export const CORNER_DISTANCE = Infinity;

/**
 * Vehicles driven by a `VehicleAi`. Ours: such a racer never counts as a human player for the
 * other AIs, whatever the race's flags (the original's AI drivers never carry the human flag;
 * our test races flag every car human only so that each has to finish).
 */
const aiDriven = new WeakSet<Vehicle>();

/** The alliance behaviour's view of `vehicle` (context.ts `AllianceSense`). */
function allianceSense(
  vehicle: Vehicle,
  driver: AiDriver,
  others: readonly Vehicle[],
  race?: Race,
  relations?: AllianceTable<Vehicle>,
): AllianceSense {
  const hs = vehicle.handling.state;
  const c = hs.carfu;
  const box = vehicle.handling.settings.box;
  const me = bodyPosition(vehicle);
  const myRace = raceDistanceOf(vehicle, race);
  const myLap = lapDistanceOf(vehicle, race);
  const myOffset = offsetOf(vehicle);
  const w = vehicle.body.angvel();
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(vehicle.state.quaternion);
  const racers: AllianceRacer[] = others
    .filter((o) => o !== vehicle)
    .map((o) => {
      const r = race?.racers.find((x) => x.vehicle === o);
      const offset = offsetOf(o) - myOffset;
      return {
        id: o,
        racing: r ? r.state === "racing" : true,
        human: (r?.human ?? false) && !aiDriven.has(o),
        position: bodyPosition(o),
        raceAhead: raceDistanceOf(o, race) - myRace,
        // Not wrapped, as the original's difference of two lap distances.
        lapAhead: lapDistanceOf(o, race) - myLap,
        offsetAhead: offset,
        // Ours: the surface offset (`+0xc4`, from the car's `u`) is taken as the offset.
        targetOffsetAhead: offset,
        mercy: o.handling.state.carfu.sinceTaken < driver.settings.carfuMercyTime,
        ally: relations?.ally(vehicle, o) ?? false,
        rival: relations?.rival(vehicle, o) ?? false,
      };
    });
  return {
    width: box.width,
    length: box.length,
    roll: w.x * forward.x + w.y * forward.y + w.z * forward.z,
    airborne: c.airborne,
    hyperspin: c.hyperspin,
    spinning: c.spinning,
    spinAngle: c.spinTarget,
    boostsForHyperSpin: vehicle.handling.settings.boostsRequiredForHyperSpin,
    boostsForTorpedo: vehicle.handling.settings.boostsRequiredForTorpedo,
    raceDistance: myRace,
    jumpDistance: jumpDistance(vehicle.guide, vehicle.state.guide.distance),
    cornerDistance: CORNER_DISTANCE,
    racers,
  };
}

/**
 * The AI's context for `vehicle`, with `driver`'s timers and generator. `relations`: the
 * championship's allies and rivals (the original reads them only in championship mode); without
 * them every other racer is neutral, as in a single race.
 */
export function senseVehicle(
  vehicle: Vehicle,
  driver: AiDriver,
  race?: Race,
  others: readonly Vehicle[] = race ? race.racers.map((r) => r.vehicle) : vehicle.peers,
  relations?: AllianceTable<Vehicle>,
): AiContext {
  const racer = race?.racers.find((r) => r.vehicle === vehicle);
  const place = racer && racer.place > 0 ? racer.place : 1;
  const hs = vehicle.handling.state;
  const q = vehicle.state.quaternion;
  const velocity = vehicle.state.velocity.clone();
  const distance = vehicle.state.guide.distance;
  const rest: AiOther[] = others
    .filter((o) => o !== vehicle)
    .map((o) => ({
      // Ours: the lap distances' gap stands in for the race distances' (`+0x50`).
      ahead: lapGap(vehicle.guide, distance, o.state.guide.distance),
      offset: offsetOf(o),
      speed: o.state.velocity.length(),
    }));
  return {
    car: {
      position: bodyPosition(vehicle),
      forward: new THREE.Vector3(0, 0, -1).applyQuaternion(q),
      left: new THREE.Vector3(-1, 0, 0).applyQuaternion(q),
      velocity,
      speed: velocity.length(),
      maxSpeed: vehicle.settings.maxSpeed,
      sliding: hs.sliding,
      boostLevel: hs.boostLevel,
      boosts: hs.boosts,
      inStrip: hs.inStrip,
      spinClass: SPIN_CLASS,
    },
    track: trackSense(vehicle, place),
    race: raceSense(vehicle, race),
    others: rest,
    timers: driver.timers,
    random: driver.random,
    alliance: allianceSense(vehicle, driver, others, race, relations),
  };
}

/** Drives a vehicle with the original's AI. */
export class VehicleAi {
  readonly driver: AiDriver;

  /** The championship's allies and rivals, if any (`senseVehicle`). */
  readonly relations?: AllianceTable<Vehicle>;

  constructor(
    readonly vehicle: Vehicle,
    settings: AiSettings,
    options: AiDriverOptions & { relations?: AllianceTable<Vehicle> } = {},
  ) {
    this.driver = new AiDriver(settings, options);
    if (options.relations) this.relations = options.relations;
    aiDriven.add(vehicle);
  }

  /** This tick's controls; call before the vehicle's update. */
  controls(dt: number, race?: Race): DriverControls {
    const others = race ? race.racers.map((r) => r.vehicle) : this.vehicle.peers;
    const ctx = senseVehicle(this.vehicle, this.driver, race, others, this.relations);
    const inputs = this.driver.update(dt, ctx);
    if (this.driver.driveForwards.startBoostNow) this.vehicle.handling.speedup();
    return {
      driver: true,
      throttle: inputs.throttle,
      steering: inputs.steering,
      boost: inputs.boost,
      slide: inputs.slide,
      // The car-fu channels, asked for by the alliance behaviour.
      carfu: {
        jack: inputs.jackJump,
        shunt: inputs.shunt,
        spin: inputs.spin180,
        spin360: inputs.spin360,
        hyperspin: inputs.hyperSpin,
        torpedo: inputs.torpedo,
      },
    };
  }
}
