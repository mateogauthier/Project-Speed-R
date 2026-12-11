// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { nif } from "@speed-r/formats";
import { NifAnimator } from "../src/index.ts";

const LOOP = { cycle: nif.CycleType.LOOP, frequency: 1, phase: 0, start: 0, stop: 2 };
const line = (a: number, b: number) => ({
  interpolation: nif.KeyType.LINEAR,
  keys: [
    { time: 0, value: a },
    { time: 2, value: b },
  ],
});

describe("NifAnimator", () => {
  it("moves, shows and scrolls the nodes the extractor marked", () => {
    const root = new THREE.Group();
    const spinner = new THREE.Object3D();
    spinner.position.set(5, 6, 7);
    spinner.userData.animations = [
      {
        kind: "transform",
        timing: LOOP,
        translation: null,
        rotation: { euler: [line(0, 0), line(0, 0), line(0, Math.PI)] },
        scale: null,
      },
    ] satisfies nif.AnimationTrack[];
    const blinker = new THREE.Object3D();
    blinker.userData = {
      hidden: true,
      animations: [
        {
          kind: "visibility",
          timing: LOOP,
          keys: {
            interpolation: nif.KeyType.CONST,
            keys: [
              { time: 0, value: false },
              { time: 1, value: true },
            ],
          },
        },
      ],
    };
    const material = new THREE.MeshBasicMaterial({ map: new THREE.Texture() });
    const still = new THREE.Mesh(new THREE.BufferGeometry(), material);
    const screen = new THREE.Mesh(new THREE.BufferGeometry(), material);
    screen.userData = {
      animations: [
        { kind: "uv", timing: LOOP, slot: 0, operation: 1, keys: line(0, 1) },
      ] satisfies nif.AnimationTrack[],
      textureTransforms: nif.textureTransforms({} as never, [0]),
    };
    root.add(spinner, blinker, still, screen);

    const animator = new NifAnimator(root);
    expect(animator.animated).toBe(true);
    expect(blinker.visible).toBe(false);
    // The animated mesh got its own material and texture; the still one kept the shared one.
    expect(screen.material).not.toBe(material);
    expect(still.material).toBe(material);

    animator.update(1);
    expect(spinner.position.toArray()).toEqual([5, 6, 7]); // translation left at rest
    const x = new THREE.Vector3(1, 0, 0).applyQuaternion(spinner.quaternion);
    expect(x.y).toBeCloseTo(1); // a quarter turn about Z at half the span
    expect(blinker.visible).toBe(true);
    const map = (screen.material as THREE.MeshBasicMaterial).map!;
    expect(map.matrixAutoUpdate).toBe(false);
    expect(map.matrix.elements[7]).toBeCloseTo(0.5); // v offset (column-major [1][2])
    expect(material.map!.matrix.elements[7]).toBe(0);

    animator.update(2.5); // looped back to 0.5 s
    expect(blinker.visible).toBe(false);
  });
});
