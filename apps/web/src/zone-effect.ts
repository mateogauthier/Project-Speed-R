// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The zone's particle tunnel, drawn for the car the screen follows (read in part, not confirmed
 * in PCSX2; docs/executable/car-effects.md#the-zone). The original shows each driver's effect
 * only in that driver's own view (`0x004fe310`), so here only the player's. While the car is in
 * the zone, eight emitters round the road 95 m ahead (`zoneTick` in game) throw still particles
 * of `camera_flash` that flash through orange, lilac, magenta, green and blue as they age, added
 * to the picture; seven flash squares sit on the emitters' ellipses. Leaving the zone hides the
 * whole effect at once.
 *
 * Ours: the flashes face the camera (their node is deduced to be a billboard); the particles are
 * tested against the depth buffer (the original's depth settings aren't certain), so the car
 * hides them.
 */

import { Particles, type ParticleLook } from "@speed-r/engine";
import {
  type Vehicle,
  ZONE_COLOURS,
  ZONE_EMITTER,
  ZONE_FLASH_SIZE,
  ZONE_LAST_EMITTER,
  ZONE_PARTICLE,
  zoneAhead,
  zoneTick,
} from "@speed-r/game";
import * as THREE from "three";

/** The particle system's size (`+0x4c`, `0x004ef4e0`). */
const CAPACITY = 1000;

export class ZoneEffect {
  readonly group = new THREE.Group();
  private readonly particles: Particles;
  private readonly flashes: THREE.Sprite[] = [];
  private shown = false;

  constructor(
    texture: THREE.Texture | null,
    private readonly random: () => number = Math.random,
  ) {
    const look: ParticleLook = {
      texture,
      blending: THREE.AdditiveBlending,
      colours: ZONE_COLOURS,
      grow: ZONE_PARTICLE.grow,
      fade: ZONE_PARTICLE.fade,
    };
    this.particles = new Particles(CAPACITY, look, random);
    this.group.add(this.particles.object);
    const material = new THREE.SpriteMaterial({
      map: texture,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });
    for (let k = 0; k < 7; k++) {
      const flash = new THREE.Sprite(material);
      flash.visible = false;
      this.flashes.push(flash);
      this.group.add(flash);
    }
  }

  /** One simulation tick of `dt` for `vehicle`, at game time `time` (s). */
  step(time: number, dt: number, vehicle: Vehicle): void {
    const zone = vehicle.handling.state.boostLevel === 4;
    if (zone !== this.shown) {
      this.shown = zone;
      for (const f of this.flashes) f.visible = zone;
      if (!zone) this.particles.clear();
    }
    if (!zone) return;
    const { frame, halfWidth } = zoneAhead(vehicle.guide, vehicle.state.guide.distance);
    const tick = zoneTick(time, dt, frame, halfWidth, this.random);
    tick.flashes.forEach((f, k) => {
      const sprite = this.flashes[k]!;
      sprite.position.set(...f.position);
      sprite.scale.setScalar(Math.max(ZONE_FLASH_SIZE * f.scale, 1e-3));
    });
    tick.emitters.forEach((e, k) => {
      if (e.count <= 0) return;
      const last = k === tick.emitters.length - 1;
      const emitter = last ? ZONE_LAST_EMITTER : ZONE_EMITTER;
      this.particles.emit(e.count, {
        position: { x: e.position[0], y: e.position[1], z: e.position[2] },
        radius: emitter.radius,
        declination: 0,
        declinationVariation: 0,
        planarAngle: 0,
        planarAngleVariation: 0,
        speed: 0,
        speedVariation: 0,
        size: emitter.size,
        sizeVariation: emitter.sizeVariation,
        life: ZONE_PARTICLE.life,
        lifeVariation: ZONE_PARTICLE.lifeVariation,
      });
    });
  }

  /** Each frame, after the camera moved: the particles age and face it. */
  update(dt: number, camera: THREE.Camera): void {
    this.particles.update(dt, camera);
  }

  /** Hides everything (a new race, or the car put back). */
  clear(): void {
    this.shown = false;
    for (const f of this.flashes) f.visible = false;
    this.particles.clear();
  }

  dispose(): void {
    this.particles.dispose();
    this.flashes[0]?.material.dispose();
  }
}
