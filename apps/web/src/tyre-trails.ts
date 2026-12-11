// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A car's tyre trails, as the original builds them (read statically, `0x004e89b0` and
 * `0x004e92f0`; docs/executable/car-effects.md#tyre-trails). The car keeps its last 8 frames (a
 * new one every 0.01 s), each with the texture's U, the row (`tyreTrail` in game) and which
 * wheels trailed then. From each wheel locator (`<model>.wheels.json`) a ribbon runs back through
 * those frames: its bottom edge at the wheel, its top edge lifted (2 at the front wheels, 3 at the
 * rear) and pushed 0.35 outwards with the point's age, fading out with it. The front wheels'
 * ribbons age faster.
 *
 * Ours: at most one new point a frame.
 */

import {
  TRAIL_FRONT_SHORTEN,
  TRAIL_INTERVAL,
  TRAIL_POINTS,
  TRAIL_RISE,
  TRAIL_SIDE,
  TRAIL_U_PER_METRE,
  TRAIL_U_SCALE_MIN,
  TRAIL_V_BOTTOM,
  TRAIL_V_TOP,
  tyreTrail,
  type HandlingState,
} from "@speed-r/game";
import * as THREE from "three";

/** The wheel locators in model space (extractor engine-trail.ts), in the trails' order. */
export interface WheelLocators {
  front_left: [number, number, number];
  front_right: [number, number, number];
  back_left: [number, number, number];
  back_right: [number, number, number];
}
const ORDER = ["front_left", "front_right", "back_left", "back_right"] as const;

/** What the trails read from a car each frame. */
export interface TrailCar {
  model: THREE.Object3D;
  state: Pick<HandlingState, "sliding" | "boostLevel" | "speedupTime" | "carfu" | "wheels">;
  speed: number;
  maxSpeed: number;
}

interface Point {
  frame: THREE.Matrix4;
  position: THREE.Vector3;
  u: number;
  row: number;
  wheels: boolean[];
}

const WHEELS = 4;

export class TyreTrails {
  readonly mesh: THREE.Mesh;
  private readonly locators: THREE.Vector3[];
  private readonly points: Point[] = [];
  private readonly positions: Float32Array;
  private readonly uvs: Float32Array;
  private readonly colours: Float32Array;
  private readonly geometry = new THREE.BufferGeometry();
  private wait = 0;

  constructor(locators: WheelLocators, texture: THREE.Texture | null) {
    this.locators = ORDER.map((n) => new THREE.Vector3(...locators[n]));
    const verts = WHEELS * TRAIL_POINTS * 2;
    this.positions = new Float32Array(verts * 3);
    this.uvs = new Float32Array(verts * 2);
    this.colours = new Float32Array(verts * 4);
    const index: number[] = [];
    for (let w = 0; w < WHEELS; w++)
      for (let k = 0; k < TRAIL_POINTS - 1; k++) {
        const v = (w * TRAIL_POINTS + k) * 2;
        index.push(v, v + 2, v + 1, v + 1, v + 2, v + 3);
      }
    this.geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    this.geometry.setAttribute("uv", new THREE.BufferAttribute(this.uvs, 2));
    this.geometry.setAttribute("color", new THREE.BufferAttribute(this.colours, 4));
    this.geometry.setIndex(index);
    if (texture) {
      texture.colorSpace = THREE.SRGBColorSpace;
      // V runs down the picture, as the original's rows count.
      texture.flipY = false;
      texture.wrapS = THREE.RepeatWrapping;
      texture.needsUpdate = true;
    }
    this.mesh = new THREE.Mesh(
      this.geometry,
      new THREE.MeshBasicMaterial({
        map: texture,
        vertexColors: true,
        transparent: true,
        alphaTest: 0.01,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    this.mesh.name = "tyre-trails";
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }

  /** Records the car's frame when it's time and rebuilds the ribbons. */
  update(dt: number, car: TrailCar): void {
    this.wait -= dt;
    if (this.wait <= 0 || !this.points.length) {
      this.wait = TRAIL_INTERVAL;
      this.record(car);
    }
    this.build();
  }

  /** Forgets the trail (after a respawn: the car jumped). */
  clear(): void {
    this.points.length = 0;
    this.mesh.visible = false;
  }

  dispose(): void {
    this.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }

  private record(car: TrailCar): void {
    car.model.updateWorldMatrix(true, false);
    const frame = car.model.matrixWorld.clone();
    const position = new THREE.Vector3().setFromMatrixPosition(frame);
    const { show, row } = tyreTrail(car.state);
    const wheels = car.state.wheels.slice(0, WHEELS).map((w) => show && w.grounded);
    const newest = this.points[0];
    let u = 0;
    if (newest) {
      const scale = car.maxSpeed > 0 ? 1 - (2 * car.speed) / car.maxSpeed : 1;
      const clamped = Math.min(Math.max(scale, TRAIL_U_SCALE_MIN), 1);
      u = newest.u + TRAIL_U_PER_METRE * position.distanceTo(newest.position) * clamped;
    }
    this.points.unshift({ frame, position, u, row, wheels });
    if (this.points.length > TRAIL_POINTS) this.points.length = TRAIL_POINTS;
    if (u > 1) {
      const shift = Math.floor(u);
      for (const p of this.points) p.u -= shift;
    }
  }

  private build(): void {
    const n = TRAIL_POINTS;
    const bottom = new THREE.Vector3();
    const top = new THREE.Vector3();
    let any = false;
    for (let w = 0; w < WHEELS; w++) {
      const front = w < 2;
      const span = front ? n - 1 - TRAIL_FRONT_SHORTEN * n : n - 1;
      const side = w % 2 === 0 ? -TRAIL_SIDE : TRAIL_SIDE;
      const locator = this.locators[w]!;
      for (let k = 0; k < n; k++) {
        // Points not recorded yet repeat the oldest one, unseen.
        const p = this.points[Math.min(k, this.points.length - 1)]!;
        const f = k / span;
        bottom.copy(locator).applyMatrix4(p.frame);
        top
          .set(locator.x + side * f, locator.y + f * TRAIL_RISE[w]!, locator.z)
          .applyMatrix4(p.frame);
        const shown = k < this.points.length && p.wheels[w];
        const alpha = shown ? 1 - Math.min(Math.max(f, 0), 1) : 0;
        if (alpha > 0) any = true;
        const v = (w * n + k) * 2;
        this.positions.set([bottom.x, bottom.y, bottom.z, top.x, top.y, top.z], v * 3);
        this.uvs.set([p.u, TRAIL_V_BOTTOM * (p.row + 1), p.u, TRAIL_V_TOP * p.row], v * 2);
        this.colours.set([1, 1, 1, alpha, 1, 1, 1, alpha], v * 4);
      }
    }
    this.mesh.visible = any;
    this.geometry.attributes.position!.needsUpdate = true;
    this.geometry.attributes.uv!.needsUpdate = true;
    this.geometry.attributes.color!.needsUpdate = true;
  }
}
