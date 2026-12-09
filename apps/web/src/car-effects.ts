// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The cars' effects as the original draws them (read statically, not confirmed in PCSX2):
 *
 * - The engine trail (`0x004c9fb0`, updated by `0x004c5bf0` for every car): from each exhaust
 *   outlet (the model's `ENGINETRAIL_LOCATORS`, extracted to `<model>.trail.json`), a flame tube of
 *   8 rings bending from straight back towards "against the motion", a "shot diamonds" flame
 *   streak, and a corona. Shown while the engine runs; its intensity is the forward speed over
 *   50 m/s (capped at 1), its colour pale blue at half health or more, fading to red at none.
 * - The speed lines (`0x00458300`, `0x00457010`): an additive spindle tube 60 m long and 40 m across
 *   around the player's car, along its motion, shown with a boost level above 0 at 40 m/s or more,
 *   its streaks scrolling with the speed.
 *
 * Ours: the engine counts as running, there's no 180 m camera cut, and the time is the page's
 * clock.
 */

import * as THREE from "three";

/** An exhaust outlet (extractor engine-trail.ts), in model space. */
export interface TrailOutlet {
  name: string;
  points: [number, number, number][];
  centre: [number, number, number];
}

export interface EffectTextures {
  trail?: THREE.Texture;
  diamonds?: THREE.Texture;
  corona?: THREE.Texture;
  speedLines?: THREE.Texture;
}

/** What the effects read from a car each frame. */
export interface EffectCar {
  /** The car's model (outlets are in its space). */
  model: THREE.Object3D;
  velocity: THREE.Vector3;
  /** Health over its maximum. */
  health: number;
  /** The human player's car (its trail shortens with the camera close behind). */
  player?: boolean;
  boostLevel: number;
  speed: number;
}

const RINGS = 8;
/** The trail's length scale (`0x004c5bf0`). */
const LENGTH_SCALE = 2.5;
/** Ours: the trail's length without a boost, as a share of the full one. */
const IDLE_LENGTH = 0.2;
/** Full intensity at this forward speed (m/s). */
const FULL_SPEED = 50;
const HEALTHY = new THREE.Color(0.5313, 0.7368, 1.0);
const HURT = new THREE.Color(1.0, 0.2, 0.2);
/** Speed lines: tube length and radius (m), the speed they need (m/s), V repeats. */
const LINES_LENGTH = 60;
const LINES_RADIUS = 20;
const LINES_SPEED = 40;
const LINES_REPEAT = 4;

const additiveOne = (map?: THREE.Texture) =>
  new THREE.MeshBasicMaterial({
    map: map ?? null,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor,
    blendDst: THREE.OneFactor,
    alphaTest: 0.001,
  });

function prepare(t: THREE.Texture | undefined, wrap: boolean): THREE.Texture | undefined {
  if (!t) return undefined;
  t.colorSpace = THREE.SRGBColorSpace;
  if (wrap) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

/** The colour by health (`0x004c5bf0`): red at none, pale blue from half health. */
function healthColour(health: number, out: THREE.Color): THREE.Color {
  const h = Math.max(0, Math.min(1, 2 * health));
  return out.copy(HURT).lerp(HEALTHY, h);
}

/** A ripple of the trail's rings (`0x004c5bf0`): the parabolic sine used by the original. */
function parabolicSine(x: number): number {
  return 1.27324 * x - 0.405285 * x * Math.abs(x);
}

interface OutletParts {
  outlet: TrailOutlet;
  radius: number;
  tube: THREE.Mesh;
  diamond: THREE.Mesh;
  diamondPivot: THREE.Object3D;
}

/** One car's engine trail. */
export class EngineTrail {
  /** In world space: the tubes. */
  readonly world = new THREE.Group();
  /** In the car's model space: the diamonds and coronas. */
  readonly local = new THREE.Group();
  private readonly parts: OutletParts[] = [];
  private readonly colour = new THREE.Color();
  private lengthBefore = 0;

  constructor(outlets: TrailOutlet[], textures: EffectTextures) {
    this.world.name = "engine_trails";
    this.local.name = "engine_trails_local";
    const tubeMap = prepare(textures.trail, true);
    const diamondMap = prepare(textures.diamonds, false);
    const coronaMap = prepare(textures.corona, false);
    for (const outlet of outlets) {
      const n = outlet.points.length;
      const radius = Math.max(
        ...outlet.points.map((p) =>
          Math.hypot(p[0] - outlet.centre[0], p[1] - outlet.centre[1], p[2] - outlet.centre[2]),
        ),
      );
      // The tube: RINGS rings of n points, joined round the loop; u = ring, v = point / (n − 1).
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(new Float32Array(n * RINGS * 3), 3),
      );
      geometry.setAttribute(
        "color",
        new THREE.Float32BufferAttribute(new Float32Array(n * RINGS * 4), 4),
      );
      const uv: number[] = [];
      for (let k = 0; k < RINGS; k++)
        for (let j = 0; j < n; j++) uv.push(k, j / Math.max(1, n - 1));
      geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      const index: number[] = [];
      for (let k = 0; k < RINGS - 1; k++) {
        for (let j = 0; j < n; j++) {
          const a = k * n + j;
          const b = k * n + ((j + 1) % n);
          index.push(a, a + n, b, b, a + n, b + n);
        }
      }
      geometry.setIndex(index);
      const tubeMaterial = new THREE.MeshBasicMaterial({
        map: tubeMap ?? null,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      });
      const tube = new THREE.Mesh(geometry, tubeMaterial);
      tube.frustumCulled = false;
      this.world.add(tube);

      // The diamonds: a quad 3r wide from the outlet backwards (+Z), turned about its length to
      // face the camera; U along the length (1 at the outlet), V across.
      const quad = new THREE.BufferGeometry();
      quad.setAttribute(
        "position",
        new THREE.Float32BufferAttribute(
          [-1.5 * radius, 0, 0, 1.5 * radius, 0, 0, -1.5 * radius, 0, 1, 1.5 * radius, 0, 1],
          3,
        ),
      );
      quad.setAttribute("uv", new THREE.Float32BufferAttribute([1, 0, 1, 1, 0, 0, 0, 1], 2));
      quad.setIndex([0, 2, 1, 1, 2, 3]);
      const diamond = new THREE.Mesh(quad, additiveOne(diamondMap));
      diamond.frustumCulled = false;
      const diamondPivot = new THREE.Object3D();
      diamondPivot.position.set(...outlet.centre);
      diamondPivot.add(diamond);
      this.local.add(diamondPivot);

      // The corona: a square 2·(1.75r + 0.1) wide just behind the outlet, facing ±Z.
      if (coronaMap) {
        const half = 1.75 * radius + 0.1;
        const corona = new THREE.Mesh(
          new THREE.PlaneGeometry(2 * half, 2 * half),
          additiveOne(coronaMap),
        );
        corona.position.set(outlet.centre[0], outlet.centre[1], outlet.centre[2] + 0.012);
        corona.name = "trail_corona";
        this.local.add(corona);
      }
      this.parts.push({ outlet, radius, tube, diamond, diamondPivot });
    }
  }

  /** Updates the trail for this frame (after the car's model is placed). */
  update(car: EffectCar, camera: THREE.Camera, time: number): void {
    const { model } = car;
    model.updateMatrixWorld();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(
      model.getWorldQuaternion(new THREE.Quaternion()),
    );
    const intensity = Math.max(0, Math.min(1, car.velocity.dot(forward) / FULL_SPEED));
    const visible = intensity > 0;
    this.world.visible = this.local.visible = visible;
    if (!visible) return;
    healthColour(car.health, this.colour);
    const back = forward.clone().negate();
    const against =
      car.velocity.lengthSq() > 1e-6 ? car.velocity.clone().normalize().negate() : back.clone();
    // The length scale: 2.5, but for the player's car shorter with the camera close behind its
    // first outlet (`0x004c5bf0`): with a the camera's distance behind it along the car and b its
    // distance off that line, 2.5 · min(1, √((1 − a)² + (1 − b)²) / 7.5), kept in 0.5 to 2.5.
    let scale = LENGTH_SCALE;
    const first = this.parts[0];
    if (car.player && first) {
      const outlet = new THREE.Vector3(...first.outlet.centre).applyMatrix4(model.matrixWorld);
      const eye = camera.getWorldPosition(new THREE.Vector3()).sub(outlet);
      const a = eye.dot(back);
      const b = eye.addScaledVector(back, -a).length();
      const near = Math.min(1, Math.hypot(1 - a, 1 - b) / 7.5);
      scale = Math.max(0.5, Math.min(LENGTH_SCALE, LENGTH_SCALE * near));
    }
    // The tube uses the length stored the frame before (`trail+0x48`).
    const length = this.lengthBefore;
    // Ours (from gameplay video; the original's boost flame isn't read): without a boost only a
    // short, dim trail and no diamonds; the full flame while a boost is in use.
    const boosting = car.boostLevel > 0;
    if (!boosting) scale *= IDLE_LENGTH;
    this.lengthBefore = scale * intensity;
    const cameraLocal = model.worldToLocal(camera.getWorldPosition(new THREE.Vector3()));
    const point = new THREE.Vector3();
    for (const part of this.parts) {
      const { outlet, tube } = part;
      const n = outlet.points.length;
      const position = tube.geometry.getAttribute("position") as THREE.BufferAttribute;
      const colour = tube.geometry.getAttribute("color") as THREE.BufferAttribute;
      const [cx, cy, cz] = outlet.centre;
      for (let k = 0; k < RINGS; k++) {
        const w = (k / RINGS) ** 4;
        const s = ((1.5 * length) / RINGS) * k;
        const u = (k + 1) / RINGS;
        const alpha = (1 - (3 - 2 * u) * u * u) * intensity;
        for (let j = 0; j < n; j++) {
          const p = outlet.points[j]!;
          point.set(p[0], p[1], p[2]);
          if (k > 0) {
            // Pushed out from the centre by a jittery ripple travelling along the tube.
            const x =
              Math.PI - ((((60 * time - (k + j)) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI));
            const x2 = x + Math.PI / 2 > Math.PI ? x - 1.5 * Math.PI : x + Math.PI / 2;
            const wave = 0.7 * (parabolicSine(x) + parabolicSine(x2));
            const m = 0.1 * Math.random() + 0.05 * wave;
            const out = new THREE.Vector3(p[0] - cx, p[1] - cy, p[2] - cz);
            if (out.lengthSq() > 0) point.addScaledVector(out.normalize(), m);
          }
          point.applyMatrix4(model.matrixWorld);
          point.addScaledVector(against, s * w).addScaledVector(back, s * (1 - w));
          const i = k * n + j;
          position.setXYZ(i, point.x, point.y, point.z);
          colour.setXYZW(i, this.colour.r, this.colour.g, this.colour.b, alpha);
        }
      }
      position.needsUpdate = colour.needsUpdate = true;
      tube.geometry.computeBoundingSphere();

      // The diamonds: length S·I plus a flicker, brightness I·(0.85…1.15).
      part.diamond.visible = boosting;
      part.diamond.scale.set(1, 1, scale * intensity + 0.25 * Math.random());
      const material = part.diamond.material as THREE.MeshBasicMaterial;
      material.color.copy(this.colour).multiplyScalar(intensity * (0.85 + 0.3 * Math.random()));
      // Turned about its length (Z) so its face looks at the camera.
      part.diamondPivot.rotation.set(0, 0, Math.atan2(-(cameraLocal.x - cx), cameraLocal.y - cy));
    }
    for (const child of this.local.children) {
      if (child.name !== "trail_corona") continue;
      const material = (child as THREE.Mesh).material as THREE.MeshBasicMaterial;
      material.color.copy(this.colour).multiplyScalar(intensity);
    }
  }
}

/** The player's speed lines. */
export class SpeedLines {
  readonly mesh: THREE.Mesh;
  private readonly texture: THREE.Texture | undefined;

  constructor(textures: EffectTextures) {
    this.texture = prepare(textures.speedLines, true);
    if (this.texture) this.texture.repeat.set(1, LINES_REPEAT);
    // A grid of 41 rings by 13 along: x from −30 to 30, radius 20·w with w = 1 at the middle and
    // 0 at the tips; vertex alpha 0.25·w; u around, v along (`0x00458580`).
    const positions: number[] = [];
    const uvs: number[] = [];
    const colours: number[] = [];
    for (let j = 0; j <= 12; j++) {
      const w = (6 - Math.abs(j - 6)) / 6;
      for (let i = 0; i <= 40; i++) {
        const a = i * (Math.PI / 20);
        positions.push(
          LINES_LENGTH * (j / 12) - LINES_LENGTH / 2,
          LINES_RADIUS * w * Math.cos(a),
          LINES_RADIUS * w * Math.sin(a),
        );
        uvs.push(i / 40, j / 12);
        colours.push(1, 1, 1, 0.25 * w);
      }
    }
    const index: number[] = [];
    for (let j = 0; j < 12; j++) {
      for (let i = 0; i < 40; i++) {
        const a = i + 41 * j;
        index.push(a, a + 41, a + 1, a + 1, a + 41, a + 42);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute("color", new THREE.Float32BufferAttribute(colours, 4));
    geometry.setIndex(index);
    this.mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({
        map: this.texture ?? null,
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
      }),
    );
    this.mesh.name = "speedlines";
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Shown with a boost at 40 m/s or more, centred on the car along its motion. */
  update(car: EffectCar, position: THREE.Vector3, dt: number): void {
    const on = !!this.texture && car.boostLevel > 0 && car.speed >= LINES_SPEED;
    this.mesh.visible = on;
    if (!on) return;
    this.mesh.position.copy(position);
    const along = car.velocity.clone().normalize();
    this.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), along);
    // The streaks move with the ground speed; the pattern turns at random each frame.
    const t = this.texture!;
    t.offset.y = (((t.offset.y - (LINES_REPEAT * car.speed * dt) / LINES_LENGTH) % 1) + 1) % 1;
    t.offset.x = Math.random();
  }
}
