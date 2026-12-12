// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * An online player's own car, driven at once in the browser and kept to the server's (ours, the
 * other half of net.ts). The browser runs its car ahead of the server: its controls reach the
 * server a moment later. It records the car's body after each step it drives, tagged with the
 * step's controls; a snapshot says which tag the server has used last (`acks`), so the server's
 * car is compared with the browser's own record of the same step, and the difference is what the
 * two copies of the race disagree on. A small difference is closed a part at a time, the records
 * after that step moved with the car so it isn't counted twice; a large one (a crash, a respawn)
 * is closed at once. Nothing is replayed, so a correction costs nothing like a step.
 */

import * as THREE from "three";
import type { CarSnapshot } from "./net.ts";
import { STEP } from "./simulation.ts";
import type { Vehicle } from "./vehicle.ts";

/** Ours: the part of a small difference closed at each snapshot (20 a second). */
const BLEND = 0.25;
/** Ours: a difference beyond this (m) is put right at once. */
const SNAP_DISTANCE = 4;
/** Ours: differences under these are left alone (m, m/s). */
const DEAD_ZONE = 0.01;
/** Ours: a snap carries the server's car on by the steps we're ahead, at most this long (s). */
const MAX_AHEAD = 0.3;
/** Ours: records kept (steps; 2 s), and the round trip's smoothing per sample. */
const HISTORY = 120;
const RTT_SMOOTHING = 0.1;

interface BodyRecord {
  position: THREE.Vector3;
  rotation: THREE.Quaternion;
  linvel: THREE.Vector3;
  angvel: THREE.Vector3;
}

export type Correction = "none" | "blend" | "snap";

const dp = new THREE.Vector3();
const dv = new THREE.Vector3();
const dw = new THREE.Vector3();
const dq = new THREE.Quaternion();
const q = new THREE.Quaternion();
const partQ = new THREE.Quaternion();
const identity = new THREE.Quaternion();

export class OwnCarPrediction {
  private readonly history = new Map<number, BodyRecord>();
  private readonly sentAt = new Map<number, number>();
  /** The round trip (s): from controls sent to the snapshot that used them. */
  rtt = 0.1;
  /** The last snapshot's distance between the server's car and ours (m; NaN: nothing to compare). */
  lastError = Number.NaN;

  /** The controls tagged `tick` were sent at `now` (ms). */
  sent(tick: number, now: number): void {
    this.sentAt.set(tick, now);
    this.sentAt.delete(tick - HISTORY);
  }

  /** After the step that used the controls tagged `tick`: the car's body then. */
  record(tick: number, vehicle: Vehicle): void {
    const b = vehicle.body;
    const p = b.translation();
    const r = b.rotation();
    const l = b.linvel();
    const a = b.angvel();
    this.history.set(tick, {
      position: new THREE.Vector3(p.x, p.y, p.z),
      rotation: new THREE.Quaternion(r.x, r.y, r.z, r.w),
      linvel: new THREE.Vector3(l.x, l.y, l.z),
      angvel: new THREE.Vector3(a.x, a.y, a.z),
    });
    this.history.delete(tick - HISTORY);
  }

  /**
   * The server's car after the controls tagged `ack`; `tick` is the browser's latest tag and
   * `now` the time (ms). Moves the car (and the later records) towards the server's.
   */
  reconcile(
    vehicle: Vehicle,
    server: CarSnapshot,
    ack: number,
    tick: number,
    now: number,
  ): Correction {
    const sent = this.sentAt.get(ack);
    if (sent !== undefined) {
      this.rtt += ((now - sent) / 1000 - this.rtt) * RTT_SMOOTHING;
      this.sentAt.delete(ack);
    }
    const mine = this.history.get(ack);
    if (!mine) {
      // Nothing of ours to compare with (none of our controls used yet, or too long ago): the
      // server's car, carried on by the steps we're ahead.
      this.lastError = Number.NaN;
      vehicle.correct(server, Math.min(MAX_AHEAD, Math.max(0, tick - ack) * STEP));
      return "snap";
    }
    dp.fromArray(server.position).sub(mine.position);
    dv.fromArray(server.linvel).sub(mine.linvel);
    dw.fromArray(server.angvel).sub(mine.angvel);
    this.lastError = dp.length();
    if (dp.length() < DEAD_ZONE && dv.length() < DEAD_ZONE) return "none";
    // A large difference is closed at once, a small one a part at a time.
    const snap = dp.length() > SNAP_DISTANCE;
    const part = snap ? 1 : BLEND;
    // The rotation's difference, server = dq · mine, and its part.
    dq.fromArray(server.rotation).multiply(q.copy(mine.rotation).invert());
    partQ.slerpQuaternions(identity, dq, part);
    dp.multiplyScalar(part);
    dv.multiplyScalar(part);
    dw.multiplyScalar(part);
    const b = vehicle.body;
    const p = b.translation();
    const r = b.rotation();
    const l = b.linvel();
    const a = b.angvel();
    const rotation = new THREE.Quaternion(r.x, r.y, r.z, r.w).premultiply(partQ).normalize();
    vehicle.correct({
      position: [p.x + dp.x, p.y + dp.y, p.z + dp.z],
      rotation: [rotation.x, rotation.y, rotation.z, rotation.w],
      linvel: [l.x + dv.x, l.y + dv.y, l.z + dv.z],
      angvel: [a.x + dw.x, a.y + dw.y, a.z + dw.z],
    });
    // The later records move with the car, so the next snapshot sees only what's left.
    for (const [t, rec] of this.history) {
      if (t <= ack) continue;
      rec.position.add(dp);
      rec.linvel.add(dv);
      rec.angvel.add(dw);
      rec.rotation.premultiply(partQ).normalize();
    }
    return snap ? "snap" : "blend";
  }
}
