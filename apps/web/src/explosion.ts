// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A wrecked car's explosion, as the original draws it (read statically, not confirmed in PCSX2;
 * docs/executable/car-effects.md#the-explosion). Every wreck shows the model's `GEO_DEATH` in
 * place of `GEO` and `GEO_REFLECTION` until the respawn; the world's one explosion
 * (`ExplosionSlot` in game) goes off at the wrecked car with:
 *
 * - a flash: `explosion_flash_0` on a camera-facing quad 20 across, scaled by 2.5 and fading out
 *   over 0.45 s;
 * - cartoon smoke (`explosion_cartoon_smoke`): four bursts of 80 thrown fast in a narrow cone
 *   along random directions of the upper half, then 160 in a wide spray, slowed by a strong drag,
 *   rising, orange turning grey then gone;
 * - 150 ribbons (`explosion_ribbons`);
 * - debris: `GEO_DEBRIS` thrown four times and `GEO_HULL_PIECES` once (debris.ts), along the car's
 *   motion with its upward part tripled, at least 30 m/s.
 *
 * Ours: the ribbons' life, colours and spread and the plain spray's direction (straight up),
 * which aren't read; the flash's alpha blending; no theme particles, camera shake or rumble.
 */

import type { Emission, ParticleLook } from "@speed-r/engine";
import { emissionAngles, Particles } from "@speed-r/engine";
import { ExplosionSlot } from "@speed-r/game";
import * as THREE from "three";
import { Debris } from "./debris.ts";

export interface ExplosionTextures {
  flash?: THREE.Texture;
  smoke?: THREE.Texture;
  ribbons?: THREE.Texture;
}

/** What the explosion reads from a car after each simulation step. */
export interface WreckCar {
  model: THREE.Object3D;
  position: THREE.Vector3Like;
  velocity: THREE.Vector3Like;
  wrecked: boolean;
  respawns: number;
}

/** The flash: half-size, scale and fade time (`0x004cb680`, `0x004ca2a0`, `0x004cda10`). */
const FLASH_HALF_SIZE = 10;
const FLASH_SCALE = 2.5;
const FLASH_SECONDS = 0.45;
/** The smoke's particle count for the explosion (`0x004ca2a0`), a fifth per cone burst. */
const SMOKE_COUNT = 400;
const CONE_BURSTS = 4;
/** The ribbons' count (`0x004ca2a0`). */
const RIBBON_COUNT = 150;
/** The drag the explosion sets on the smoke (`0x004ca830`). */
const SMOKE_DRAG = 10;
/** Debris: seconds, the least speed and the upward factor (`0x004ca2a0`), and the spreads. */
const DEBRIS_MIN_SPEED = 30;
const DEBRIS_UP = 3;
const DEBRIS_STILL = new THREE.Vector3(0, 3, 0);
const DEBRIS_TIMES = 4;
const DEBRIS_SPREAD = 0.6;
const HULL_SPREAD = 1;

const QUARTER = Math.PI / 2;

/** The cartoon smoke's emitter (`0x00216fe0` from the explosion's set-up). */
const SMOKE: Omit<Emission, "position" | "declination" | "planarAngle"> = {
  radius: 0.5,
  speed: 40,
  speedVariation: 180,
  declinationVariation: QUARTER * 0.8,
  planarAngleVariation: QUARTER * 0.8,
  size: 0.35,
  sizeVariation: 2,
  life: 1,
  lifeVariation: 0.9,
};

const smokeLook = (texture: THREE.Texture | null): ParticleLook => ({
  texture,
  blending: THREE.NormalBlending,
  colours: [
    { time: 0, colour: [1, 0.536, 0, 0.7] },
    { time: 0.25, colour: [0.75, 0.75, 0.66, 0.7] },
    { time: 1, colour: [0, 0, 0, 0] },
  ],
  grow: 0.01,
  fade: 0.1,
  drag: SMOKE_DRAG,
  gravity: { x: 0, y: 2.5, z: 0 },
  spin: 0.5,
  spinVariation: 0.4,
});

/** Ours: the ribbons' look past their texture, size and speed. */
const ribbonLook = (texture: THREE.Texture | null): ParticleLook => ({
  texture,
  blending: THREE.NormalBlending,
  colours: [
    { time: 0, colour: [1, 1, 1, 1] },
    { time: 1, colour: [1, 1, 1, 0] },
  ],
  grow: 0.01,
  fade: 0.1,
  drag: 2,
  gravity: { x: 0, y: -9.81, z: 0 },
  spin: 0,
  spinVariation: 4,
});

/** Shows a wrecked car's death model, or its own again (only when it has one). */
function showDeath(model: THREE.Object3D, dead: boolean): void {
  const death = model.getObjectByName("GEO_DEATH");
  if (!death) return;
  death.visible = dead;
  for (const name of ["GEO", "GEO_REFLECTION"]) {
    const node = model.getObjectByName(name);
    if (node) node.visible = !dead;
  }
}

export class Explosions {
  readonly group = new THREE.Group();
  private readonly slot = new ExplosionSlot<THREE.Object3D>();
  private readonly smoke: Particles;
  private readonly ribbons: Particles;
  private readonly flash: THREE.Sprite;
  private readonly debris: Debris;
  private readonly seen = new Map<THREE.Object3D, { wrecked: boolean; respawns: number }>();
  private time = 0;
  private flashStart = -Infinity;

  constructor(
    textures: ExplosionTextures,
    private readonly random: () => number = Math.random,
  ) {
    this.group.name = "explosions";
    for (const t of [textures.flash, textures.smoke, textures.ribbons])
      if (t) t.colorSpace = THREE.SRGBColorSpace;
    this.smoke = new Particles(SMOKE_COUNT + 100, smokeLook(textures.smoke ?? null), random);
    this.ribbons = new Particles(RIBBON_COUNT, ribbonLook(textures.ribbons ?? null), random);
    this.flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: textures.flash ?? null,
        transparent: true,
        depthWrite: false,
      }),
    );
    this.flash.visible = false;
    this.flash.renderOrder = 2;
    this.debris = new Debris(random);
    this.group.add(this.smoke.object, this.ribbons.object, this.flash, this.debris.group);
  }

  /**
   * After each simulation step of `dt` seconds: wrecks and respawns since the last. Returns where
   * an explosion went off (for its sound).
   */
  step(cars: readonly WreckCar[], dt: number): THREE.Vector3[] {
    this.time += dt;
    const fired: THREE.Vector3[] = [];
    for (const car of cars) {
      const before = this.seen.get(car.model) ?? { wrecked: false, respawns: car.respawns };
      if (car.respawns !== before.respawns) {
        showDeath(car.model, false);
        this.slot.respawn(car.model);
      }
      if (car.wrecked && !before.wrecked) {
        showDeath(car.model, true);
        if (this.slot.wreck(car.model, this.time, this.ribbons.alive === 0)) {
          this.explode(car);
          fired.push(new THREE.Vector3().copy(car.position));
        }
      }
      this.seen.set(car.model, { wrecked: car.wrecked, respawns: car.respawns });
    }
    return fired;
  }

  /** Each frame: moves the particles and debris on by `dt` and fades the flash. */
  update(dt: number, camera: THREE.Camera): void {
    const since = this.time - this.flashStart;
    this.flash.visible = since < FLASH_SECONDS;
    if (this.flash.visible) {
      const fade = 1 - since / FLASH_SECONDS;
      this.flash.scale.setScalar(2 * FLASH_HALF_SIZE * FLASH_SCALE * fade);
      this.flash.material.opacity = fade;
    }
    this.smoke.update(dt, camera);
    this.ribbons.update(dt, camera);
    this.debris.update(dt);
  }

  dispose(): void {
    this.smoke.dispose();
    this.ribbons.dispose();
    this.flash.material.dispose();
  }

  private explode(car: WreckCar): void {
    const r = this.random;
    const position = new THREE.Vector3().copy(car.position);
    this.flashStart = this.time;
    this.flash.position.copy(position);

    // The cone bursts: twice as fast, narrow, smaller (`0x004ca830`).
    const burst = Math.floor(SMOKE_COUNT / 5);
    for (let i = 0; i < CONE_BURSTS; i++) {
      const direction = new THREE.Vector3(2 * r() - 1, r(), 2 * r() - 1);
      this.smoke.emit(burst, {
        ...SMOKE,
        ...emissionAngles(direction),
        position,
        speed: SMOKE.speed * 2,
        speedVariation: SMOKE.speedVariation * 2,
        declinationVariation: QUARTER * 0.025,
        planarAngleVariation: QUARTER * 0.025,
        size: SMOKE.size * 0.6,
        sizeVariation: SMOKE.sizeVariation * 0.6,
      });
    }
    // The wide spray with the emitter's own settings.
    const up = emissionAngles({ x: 0, y: 1, z: 0 });
    this.smoke.emit(2 * burst, { ...SMOKE, ...up, position });
    this.ribbons.emit(RIBBON_COUNT, {
      ...SMOKE,
      ...up,
      position,
      radius: 0.1,
      speed: 70,
      speedVariation: 180,
      declinationVariation: Math.PI,
      planarAngleVariation: Math.PI,
      size: 0.25,
      sizeVariation: 0,
    });

    // The debris (`0x003f64d0`): along the motion, its upward part tripled.
    const v = new THREE.Vector3(
      car.velocity.x,
      Math.abs(DEBRIS_UP * car.velocity.y),
      car.velocity.z,
    );
    if (v.lengthSq() === 0) v.copy(DEBRIS_STILL);
    const speed = Math.max(v.length(), DEBRIS_MIN_SPEED);
    const direction = v.normalize();
    const debris = car.model.getObjectByName("GEO_DEBRIS");
    if (debris)
      for (let i = 0; i < DEBRIS_TIMES; i++)
        this.debris.throw(debris, speed, direction, DEBRIS_SPREAD);
    const hull = car.model.getObjectByName("GEO_HULL_PIECES");
    if (hull) this.debris.throw(hull, speed, direction, HULL_SPREAD);
  }
}
