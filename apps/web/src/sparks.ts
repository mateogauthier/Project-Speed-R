// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The world's sparks (`0x00455170`, read statically; docs/executable/car-effects.md#sparks): each
 * source the handling records (`HandlingState.sparks`) within 200 m of the camera throws
 * 36 · its strength streaks from a pool of 350, along the source's velocity tipped up by 2.5,
 * at 0.6 of its speed (± 0.4), white turning orange and fading, falling.
 *
 * Ours: the streak's length (the original draws one triangle per spark; its length isn't read).
 */

import { Particles, emissionAngles, type ParticleLook } from "@speed-r/engine";
import type { SparkSource } from "@speed-r/game";
import * as THREE from "three";

/** The pool, the most per source and the reach from the camera (`0x00455170`). */
const POOL = 350;
const PER_SOURCE = 36;
const REACH = 200;
/** The upward tip of the direction and the speed shares (`0x00455170`). */
const TIP_UP = 2.5;
const SPEED_SHARE = 0.6;
const SPEED_VARIATION = 0.4;
const CONE = 0.015708;
/** Ours: a streak is this many seconds of its travel long. */
const STREAK_SECONDS = 0.02;

const LOOK: ParticleLook = {
  texture: null,
  blending: THREE.NormalBlending,
  colours: [
    { time: 0, colour: [1, 1, 1, 1] },
    { time: 0.6, colour: [1, 0.7, 0, 0.8] },
    { time: 1, colour: [1, 0.7, 0, 0] },
  ],
  grow: 0.15,
  fade: 0.15,
  gravity: { x: 0, y: -2, z: 0 },
  streak: STREAK_SECONDS,
};

export class Sparks {
  private readonly particles: Particles;

  constructor(random: () => number = Math.random) {
    this.particles = new Particles(POOL, LOOK, random);
  }

  get object(): THREE.Object3D {
    return this.particles.object;
  }

  /** Throws the sparks of one car's tick, as seen from `eye`. */
  emit(sources: readonly SparkSource[], eye: THREE.Vector3Like): void {
    for (const s of sources) {
      const dx = s.point.x - eye.x;
      const dy = s.point.y - eye.y;
      const dz = s.point.z - eye.z;
      if (dx * dx + dy * dy + dz * dz > REACH * REACH) continue;
      const count = Math.trunc(PER_SOURCE * s.intensity);
      if (count <= 0) continue;
      const speed = s.velocity.length();
      const direction = s.velocity.clone();
      direction.y += TIP_UP;
      this.particles.emit(count, {
        ...emissionAngles(direction),
        position: s.point,
        radius: 0.05,
        declinationVariation: CONE,
        planarAngleVariation: CONE,
        speed: SPEED_SHARE * speed,
        speedVariation: SPEED_VARIATION * speed,
        size: 0.04,
        sizeVariation: 0.028,
        life: 0.25,
        lifeVariation: 0.25,
      });
    }
  }

  update(dt: number, camera: THREE.Camera): void {
    this.particles.update(dt, camera);
  }

  dispose(): void {
    this.particles.dispose();
  }
}
