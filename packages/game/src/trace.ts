// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * A recorder of one car's last seconds, tick by tick (ours): where it was, what the driver asked
 * for, what the handling saw (wheels, edge flags, gravity) and which stage of the step changed
 * its velocity. Saved as JSON by the web app's `telemetry` flag, it lets a script look at, or
 * replay from a snapshot, what a player ran into.
 */

import * as THREE from "three";
import { profilePair } from "./profile-section.ts";
import type { DriverControls, Vehicle, VehicleControls } from "./vehicle.ts";

/** Ticks kept by default: 30 s at the physics rate (ours). */
export const TRACE_TICKS = 1800;
/** A full handling snapshot is kept every this many ticks (ours). */
export const TRACE_SNAPSHOT_TICKS = 60;

type V3 = [number, number, number];

/** How one stage of a step changed the velocity: along the motion and along the track's up. */
export interface TraceDelta {
  along: number;
  up: number;
}

/** One physics tick of the traced car, after the step. */
export interface TraceSample {
  tick: number;
  distance: number;
  piece: number;
  position: V3;
  quaternion: [number, number, number, number];
  velocity: V3;
  angularVelocity: V3;
  /** Signed speed along the car's forward axis (m/s). */
  speed: number;
  /** What the driver asked for on this tick, in the handling's terms (steering + is left). */
  controls: {
    throttle: number;
    steering: number;
    strafe: number;
    boost: boolean;
    slide: boolean;
    carfu?: unknown;
  };
  /** Per wheel: hit distance, folded u, on the ground, in the grind strip. */
  wheels: { d: number; u: number; ground: boolean; strip: boolean }[];
  /** The handling's flags (see `HandlingState`). */
  grounded: boolean;
  bodyContact: boolean;
  inStrip: boolean;
  offRoad: boolean;
  offRoadTime: number;
  edgeLock: boolean;
  lockCooldown: boolean;
  edgeCaught: boolean;
  impact: number;
  roofContact: boolean;
  sliding: boolean;
  drifting: boolean;
  averageU: number;
  gravityBlend: number;
  trackUp: V3;
  groundNormal: V3;
  /** The car's centre in the cross-section's axes (x left, y up), or null without a section. */
  section: { x: number; y: number } | null;
  /** The keys around the car have a roof (a tube). */
  roof: boolean;
  /** The step's velocity changes by stage (`StepTelemetry`). */
  handling: TraceDelta;
  push: TraceDelta;
  step: TraceDelta;
  contacts: number;
  maxDepth: number;
  onShape: boolean;
  health: number;
  gear: number;
  rpm: number;
  respawns: number;
  wrecked: boolean;
  wreckCause: string | null;
}

/** A full copy of the handling's state and engine at one tick, for replays. */
export interface TraceSnapshot {
  tick: number;
  handling: unknown;
  engine: unknown;
}

export interface Trace {
  version: 1;
  /** Free-form context from the caller: track, layout, car… */
  meta: Record<string, unknown>;
  /** Physics tick length (s). */
  step: number;
  samples: TraceSample[];
  /** Snapshots taken at or after the first sample, oldest first. */
  snapshots: TraceSnapshot[];
}

const r = (n: number, d = 3) => {
  const k = 10 ** d;
  return Math.round(n * k) / k;
};
const v3 = (v: { x: number; y: number; z: number }, d = 3): V3 => [r(v.x, d), r(v.y, d), r(v.z, d)];

/** Keeps the last `capacity` ticks of one car. */
export class TraceRecorder {
  private readonly samples: TraceSample[] = [];
  private readonly snapshots: TraceSnapshot[] = [];
  private tick = 0;
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly dir = new THREE.Vector3();
  private readonly up = new THREE.Vector3();

  constructor(
    readonly vehicle: Vehicle,
    readonly capacity = TRACE_TICKS,
    readonly step = 1 / 60,
  ) {}

  /** Records the tick just stepped, with the controls the car was given for it. */
  record(controls: VehicleControls | DriverControls): void {
    const v = this.vehicle;
    const h = v.handling.state;
    const s = v.state;
    const t = v.telemetry;
    const tick = this.tick++;
    if (tick % TRACE_SNAPSHOT_TICKS === 0) {
      this.snapshots.push({
        tick,
        handling: JSON.parse(JSON.stringify(h)),
        engine: JSON.parse(JSON.stringify(v.handling.engine)),
      });
    }

    // Changes along the motion (at the step's start) and along the track's up.
    this.dir.copy(t.velocityAtStart);
    if (this.dir.lengthSq() > 1e-6) this.dir.normalize();
    this.up.copy(h.trackUp);
    const delta = (from: THREE.Vector3, to: THREE.Vector3): TraceDelta => {
      this.a.copy(to).sub(from);
      return { along: r(this.a.dot(this.dir)), up: r(this.a.dot(this.up)) };
    };
    const lv = v.body.linvel();
    this.b.set(lv.x, lv.y, lv.z);

    const sec = h.section;
    let section: TraceSample["section"] = null;
    if (sec) {
      const p = v.body.translation();
      this.a.set(p.x, p.y, p.z).sub(sec.origin);
      section = { x: r(this.a.dot(sec.x), 2), y: r(this.a.dot(sec.y), 2) };
    }
    const c =
      "driver" in controls
        ? controls
        : {
            throttle: controls.throttle - controls.brake,
            steering: -controls.steer,
            strafe: 0,
            boost: controls.boost,
            slide: false,
          };
    const rot = v.body.rotation();
    const sample: TraceSample = {
      tick,
      distance: r(s.guide.distance, 2),
      piece: v.guide.pieceAt(s.guide.distance),
      position: v3(v.body.translation()),
      quaternion: [r(rot.x, 5), r(rot.y, 5), r(rot.z, 5), r(rot.w, 5)],
      velocity: v3(this.b),
      angularVelocity: v3(v.body.angvel()),
      speed: r(s.speed, 2),
      controls: {
        throttle: r(c.throttle),
        steering: r(c.steering),
        strafe: r(c.strafe ?? 0),
        boost: c.boost,
        slide: c.slide,
        ...("carfu" in c && c.carfu ? { carfu: c.carfu } : {}),
      },
      wheels: h.wheels.map((w) => ({
        d: r(Math.min(w.distance, 99)),
        u: r(Math.min(w.u, 99)),
        ground: w.grounded,
        strip: w.inStrip,
      })),
      grounded: h.grounded,
      bodyContact: h.bodyContact,
      inStrip: h.inStrip,
      offRoad: h.offRoad,
      offRoadTime: r(h.offRoadTime),
      edgeLock: h.edgeLock,
      lockCooldown: h.lockCooldown,
      edgeCaught: h.edgeCaught,
      impact: h.impact ? r(h.impactSpeed, 2) : 0,
      roofContact: h.roofContact,
      sliding: h.sliding,
      drifting: h.drifting,
      averageU: r(h.averageU),
      gravityBlend: r(h.gravityBlend),
      trackUp: v3(h.trackUp),
      groundNormal: v3(h.groundNormal),
      section,
      roof: !!profilePair(v.guide, s.guide.distance)?.roof,
      handling: delta(t.velocityAtStart, t.velocityAfterHandling),
      push: delta(t.velocityAfterHandling, t.velocityAfterPush),
      step: delta(t.velocityAfterPush, this.b),
      contacts: t.contacts,
      maxDepth: r(t.maxDepth),
      onShape: t.onShape,
      health: r(s.health),
      gear: s.gear,
      rpm: r(s.rpm, 0),
      respawns: s.respawns,
      wrecked: s.wrecked,
      wreckCause: s.wreckCause,
    };
    this.samples.push(sample);
    if (this.samples.length > this.capacity) this.samples.shift();
    const first = this.samples[0]!.tick;
    while (this.snapshots.length > 0 && this.snapshots[0]!.tick < first) this.snapshots.shift();
  }

  /** The ticks kept so far, as a self-contained trace. */
  trace(meta: Record<string, unknown> = {}): Trace {
    return {
      version: 1,
      meta,
      step: this.step,
      samples: [...this.samples],
      snapshots: [...this.snapshots],
    };
  }

  clear(): void {
    this.samples.length = 0;
    this.snapshots.length = 0;
  }
}
