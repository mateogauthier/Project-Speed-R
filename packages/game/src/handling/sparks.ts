// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Where the original throws sparks (read, `0x004e1350`, at the start of the car's tick, before the
 * handling's own; docs/executable/car-effects.md#sparks). Two sources, each a call to the world's
 * sparks (`0x00455170`), which the renderer turns into particles:
 *
 * - Every body contact of the last physics step, when fewer than two wheels are on the ground or
 *   the car moves into the surface faster than 5: at the contact point moved on by one tick of
 *   the velocity along the surface, thrown along that velocity, at full strength.
 * - Every wheel on the ground and in the grind strip (with a hit within 1000): at the point under
 *   the wheel, thrown along the car's velocity, with strength speed / `max_speed`.
 *
 * Both read the previous tick's wheel flags and the last step's contacts, as the original does.
 */

import * as THREE from "three";
import { wheelPosition } from "./forces.ts";
import type { Handling } from "./handling.ts";
import type { RoadContact, SparkSource } from "./state.ts";

/** A contact sparks when the car moves into it faster than this (`0x004e1350`). */
export const SPARK_CONTACT_SPEED = 5;
/** A wheel's hit further than this doesn't spark (`0x004e1350`). */
const SPARK_WHEEL_REACH = 1000;

/** Fills `state.sparks` for this tick (see above). */
export function recordSparks(h: Handling, contacts: readonly RoadContact[], dt: number): void {
  const { state: st, body, settings: s } = h;
  const sparks: SparkSource[] = [];
  const v = body.velocity;
  const onGround = st.wheels.reduce((n, w) => n + (w.grounded ? 1 : 0), 0);
  for (const c of contacts) {
    const into = v.dot(c.normal);
    if (onGround >= 2 && Math.abs(into) <= SPARK_CONTACT_SPEED) continue;
    const along = v.clone().addScaledVector(c.normal, -into);
    sparks.push({
      point: c.point.clone().addScaledVector(along, dt),
      velocity: along,
      intensity: 1,
    });
  }
  const strength = s.maxSpeed > 0 ? Math.min(Math.max(v.length() / s.maxSpeed, 0), 1) : 0;
  st.wheels.forEach((w, i) => {
    if (!w.inStrip || !w.grounded || w.distance > SPARK_WHEEL_REACH) return;
    const [x, y, z] = wheelPosition(s, i);
    const point = new THREE.Vector3(x, y - w.distance, z)
      .applyQuaternion(body.rotation)
      .add(body.position);
    sparks.push({ point, velocity: v.clone(), intensity: strength });
  });
  st.sparks = sparks;
}
