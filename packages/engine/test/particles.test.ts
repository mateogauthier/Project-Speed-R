// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { emissionAngles, keyColour, Particles, type Emission } from "../src/index.ts";

const burst = (over: Partial<Emission> = {}): Emission => ({
  position: { x: 0, y: 0, z: 0 },
  radius: 0,
  ...emissionAngles({ x: 0, y: 1, z: 0 }),
  declinationVariation: 0,
  planarAngleVariation: 0,
  speed: 10,
  speedVariation: 0,
  size: 1,
  sizeVariation: 0,
  life: 1,
  lifeVariation: 0,
  ...over,
});

const camera = () => {
  const c = new THREE.PerspectiveCamera();
  c.position.set(0, 0, 10);
  c.updateMatrixWorld();
  return c;
};

const look = { texture: null, blending: THREE.NormalBlending, colours: [], grow: 0, fade: 0 };

describe("particles", () => {
  it("turns a direction into a declination from +Z and a planar angle round Z", () => {
    expect(emissionAngles({ x: 0, y: 0, z: 1 }).declination).toBeCloseTo(0);
    const up = emissionAngles({ x: 0, y: 2, z: 0 });
    expect(up.declination).toBeCloseTo(Math.PI / 2);
    expect(up.planarAngle).toBeCloseTo(Math.PI / 2);
  });

  it("blends the colour keys over a particle's life", () => {
    const keys = [
      { time: 0, colour: [1, 0, 0, 1] as [number, number, number, number] },
      { time: 0.5, colour: [0, 1, 0, 1] as [number, number, number, number] },
      { time: 1, colour: [0, 0, 0, 0] as [number, number, number, number] },
    ];
    expect(keyColour(keys, 0)).toEqual([1, 0, 0, 1]);
    expect(keyColour(keys, 0.25)).toEqual([0.5, 0.5, 0, 1]);
    expect(keyColour(keys, 0.75)).toEqual([0, 0.5, 0, 0.5]);
    expect(keyColour(keys, 2)).toEqual([0, 0, 0, 0]);
  });

  it("moves particles along their direction, with gravity, until their life ends", () => {
    const p = new Particles(10, { ...look, gravity: { x: 0, y: -10, z: 0 } }, () => 0.5);
    p.emit(3, burst());
    expect(p.alive).toBe(3);
    p.update(0.5, camera());
    // 10 up, less 10 · 0.5 of gravity, over 0.5 s: 2.5 m up.
    const y = p.object.geometry.attributes.position!.array as Float32Array;
    expect((y[1]! + y[7]!) / 2).toBeCloseTo(2.5, 5);
    p.update(0.6, camera());
    expect(p.alive).toBe(0);
  });

  it("keeps its pool's size, the newest replacing the oldest", () => {
    const p = new Particles(4, look);
    p.emit(10, burst());
    expect(p.alive).toBe(4);
  });

  it("slows particles with drag", () => {
    const p = new Particles(1, { ...look, drag: 1 }, () => 0.5);
    p.emit(1, burst());
    p.update(0.5, camera());
    const y = p.object.geometry.attributes.position!.array as Float32Array;
    // Half the speed left, then half a second of it.
    expect((y[1]! + y[7]!) / 2).toBeCloseTo(2.5, 5);
  });
});
