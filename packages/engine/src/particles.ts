// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Particles the way the original's effects set up Gamebryo's particle systems (docs/executable/
 * car-effects.md): an emitter that throws particles from a small sphere, along a direction given
 * as a declination (from world +Z) and a planar angle (round Z, from +X), each with a variation;
 * a speed, size and life span with variations; and modifiers over each particle's life: colour
 * keys, grow and fade, drag, gravity and spin. Drawn as camera-facing quads, or as streaks along
 * the velocity (the sparks).
 *
 * Ours: the variations are applied as ±half the variation for speed, size and life span and ±the
 * variation for the angles (Gamebryo's own random draws aren't read); drag takes `drag` · dt of
 * the velocity away each step; gravity is a plain acceleration.
 */

import * as THREE from "three";

/** A colour key: at `time` (0 to 1 of the particle's life), red, green, blue and alpha. */
export interface ColourKey {
  time: number;
  colour: [number, number, number, number];
}

/** How a system's particles look and move once emitted. */
export interface ParticleLook {
  /** The particle picture; null draws the colour alone. */
  texture: THREE.Texture | null;
  blending: THREE.Blending;
  colours: readonly ColourKey[];
  /** Seconds to grow from nothing at birth, and to shrink to nothing before death. */
  grow: number;
  fade: number;
  /** The share of the velocity taken away per second. */
  drag?: number;
  /** Acceleration (world units per second²). */
  gravity?: THREE.Vector3Like;
  /** Spin (radians per second) and its variation. */
  spin?: number;
  spinVariation?: number;
  /** Draw as streaks along the velocity, this many seconds of travel long, instead of quads. */
  streak?: number;
}

/** One burst: where and how particles leave the emitter. */
export interface Emission {
  position: THREE.Vector3Like;
  /** The emitter sphere's radius: particles start anywhere inside it. */
  radius: number;
  /** Direction: declination from +Z and planar angle round Z from +X, with variations (radians). */
  declination: number;
  declinationVariation: number;
  planarAngle: number;
  planarAngleVariation: number;
  speed: number;
  speedVariation: number;
  /** Half the quad's width (Gamebryo's particle radius). */
  size: number;
  sizeVariation: number;
  life: number;
  lifeVariation: number;
}

/** The declination and planar angle of a direction, as an emission wants them. */
export function emissionAngles(direction: THREE.Vector3Like): {
  declination: number;
  planarAngle: number;
} {
  const len = Math.hypot(direction.x, direction.y, direction.z) || 1;
  const declination = Math.acos(Math.min(Math.max(direction.z / len, -1), 1));
  const planarAngle = Math.atan2(direction.y, direction.x);
  return { declination, planarAngle };
}

/** Ours: the smallest size a particle is drawn with when a variation would make it negative. */
const MIN_SIZE = 0.01;

interface Particle {
  position: THREE.Vector3;
  velocity: THREE.Vector3;
  age: number;
  life: number;
  size: number;
  angle: number;
  spin: number;
}

/**
 * A particle system with a fixed pool: when it's full, new particles replace the oldest. Add
 * `object` to the scene; call {@link update} once a frame.
 */
export class Particles {
  readonly object: THREE.Mesh;
  private readonly particles: Particle[] = [];
  private readonly positions: Float32Array;
  private readonly colours: Float32Array;
  private readonly geometry = new THREE.BufferGeometry();

  constructor(
    readonly capacity: number,
    readonly look: ParticleLook,
    private readonly random: () => number = Math.random,
  ) {
    this.positions = new Float32Array(capacity * 12);
    this.colours = new Float32Array(capacity * 16);
    const uvs = new Float32Array(capacity * 8);
    const index = new Uint32Array(capacity * 6);
    for (let i = 0; i < capacity; i++) {
      uvs.set([0, 1, 1, 1, 0, 0, 1, 0], i * 8);
      const v = i * 4;
      index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], i * 6);
    }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute("color", new THREE.BufferAttribute(this.colours, 4));
    this.geometry.setAttribute("uv", new THREE.BufferAttribute(uvs, 2));
    this.geometry.setIndex(new THREE.BufferAttribute(index, 1));
    this.geometry.setDrawRange(0, 0);
    const material = new THREE.MeshBasicMaterial({
      map: look.texture,
      vertexColors: true,
      transparent: true,
      depthWrite: false,
      blending: look.blending,
      side: THREE.DoubleSide,
    });
    this.object = new THREE.Mesh(this.geometry, material);
    this.object.frustumCulled = false;
    this.object.renderOrder = 2;
  }

  /** How many particles are alive. */
  get alive(): number {
    return this.particles.length;
  }

  /** Throws `count` particles. */
  emit(count: number, e: Emission): void {
    const r = this.random;
    const half = () => r() - 0.5;
    const symmetric = () => 2 * r() - 1;
    for (let i = 0; i < count; i++) {
      // A point inside the emitter's sphere.
      const start = new THREE.Vector3(symmetric(), symmetric(), symmetric());
      if (start.lengthSq() > 1) start.normalize();
      start.multiplyScalar(e.radius * r()).add(e.position);
      const dec = e.declination + e.declinationVariation * symmetric();
      const pla = e.planarAngle + e.planarAngleVariation * symmetric();
      const speed = e.speed + e.speedVariation * half();
      const velocity = new THREE.Vector3(
        Math.sin(dec) * Math.cos(pla),
        Math.sin(dec) * Math.sin(pla),
        Math.cos(dec),
      ).multiplyScalar(speed);
      const particle: Particle = {
        position: start,
        velocity,
        age: 0,
        life: Math.max(e.life + e.lifeVariation * half(), 1e-3),
        size: Math.max(e.size + e.sizeVariation * half(), MIN_SIZE),
        angle: r() * Math.PI * 2,
        spin: (this.look.spin ?? 0) + (this.look.spinVariation ?? 0) * symmetric(),
      };
      if (this.particles.length >= this.capacity) this.particles.shift();
      this.particles.push(particle);
    }
  }

  /** Moves the particles on by `dt` seconds and rebuilds the quads for `camera`. */
  update(dt: number, camera: THREE.Camera): void {
    const { look } = this;
    const gravity = look.gravity;
    const drag = look.drag ?? 0;
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i]!;
      p.age += dt;
      if (p.age >= p.life) {
        this.particles.splice(i, 1);
        continue;
      }
      if (gravity) {
        p.velocity.x += gravity.x * dt;
        p.velocity.y += gravity.y * dt;
        p.velocity.z += gravity.z * dt;
      }
      if (drag > 0) p.velocity.multiplyScalar(Math.max(0, 1 - drag * dt));
      p.position.addScaledVector(p.velocity, dt);
      p.angle += p.spin * dt;
    }
    this.draw(camera);
  }

  /** Removes every particle. */
  clear(): void {
    this.particles.length = 0;
    this.geometry.setDrawRange(0, 0);
  }

  dispose(): void {
    this.geometry.dispose();
    (this.object.material as THREE.Material).dispose();
  }

  private draw(camera: THREE.Camera): void {
    const e = camera.matrixWorld.elements;
    const right = new THREE.Vector3(e[0], e[1], e[2]).normalize();
    const up = new THREE.Vector3(e[4], e[5], e[6]).normalize();
    const eye = new THREE.Vector3(e[12], e[13], e[14]);
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const corner = new THREE.Vector3();
    const colour: [number, number, number, number] = [1, 1, 1, 1];
    this.particles.forEach((p, k) => {
      const t = p.age / p.life;
      keyColour(this.look.colours, t, colour);
      let scale = 1;
      if (this.look.grow > 0 && p.age < this.look.grow) scale = p.age / this.look.grow;
      const left = p.life - p.age;
      if (this.look.fade > 0 && left < this.look.fade)
        scale = Math.min(scale, left / this.look.fade);
      const size = p.size * scale;
      if (this.look.streak) {
        // Along the velocity, across it facing the camera.
        a.copy(p.velocity).multiplyScalar(this.look.streak);
        b.copy(p.position).sub(eye).cross(a).normalize().multiplyScalar(size);
        if (!Number.isFinite(b.x)) b.copy(right).multiplyScalar(size);
      } else {
        const c = Math.cos(p.angle) * size;
        const s = Math.sin(p.angle) * size;
        a.copy(right).multiplyScalar(c).addScaledVector(up, s);
        b.copy(up).multiplyScalar(c).addScaledVector(right, -s);
      }
      const base = k * 12;
      const put = (i: number, x: number, y: number) => {
        if (this.look.streak) corner.copy(p.position).addScaledVector(a, -y).addScaledVector(b, x);
        else corner.copy(p.position).addScaledVector(a, x).addScaledVector(b, y);
        this.positions[base + i * 3] = corner.x;
        this.positions[base + i * 3 + 1] = corner.y;
        this.positions[base + i * 3 + 2] = corner.z;
        this.colours.set(colour, k * 16 + i * 4);
      };
      if (this.look.streak) {
        put(0, -1, 0);
        put(1, 1, 0);
        put(2, -1, 1);
        put(3, 1, 1);
      } else {
        put(0, -1, -1);
        put(1, 1, -1);
        put(2, -1, 1);
        put(3, 1, 1);
      }
    });
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.attributes.color!.needsUpdate = true;
    this.geometry.setDrawRange(0, this.particles.length * 6);
  }
}

/** The colour keys' value at life share `t`, linear between keys. */
export function keyColour(
  keys: readonly ColourKey[],
  t: number,
  out: [number, number, number, number] = [1, 1, 1, 1],
): [number, number, number, number] {
  if (!keys.length) {
    out.fill(1);
    return out;
  }
  let i = 0;
  while (i < keys.length - 1 && keys[i + 1]!.time <= t) i++;
  const k0 = keys[i]!;
  const k1 = keys[Math.min(i + 1, keys.length - 1)]!;
  const span = k1.time - k0.time;
  const f = span > 0 ? Math.min(Math.max((t - k0.time) / span, 0), 1) : 0;
  for (let c = 0; c < 4; c++) out[c] = k0.colour[c]! + (k1.colour[c]! - k0.colour[c]!) * f;
  return out;
}
