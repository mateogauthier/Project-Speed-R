// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  boostEvent,
  carEventSounds,
  concreteSeverity,
  ImpactSounds,
  noSounds,
  RaceSounds,
  SurfaceSounds,
} from "../src/index.ts";

const ground = {
  sliding: false,
  boostLevel: 0,
  roofContact: false,
  inStrip: false,
  speed: 40,
  grounded: true,
};

describe("SurfaceSounds", () => {
  it("starts the skid while sliding below boost level 4 and fades it out on the ground", () => {
    const s = new SurfaceSounds();
    expect(s.tick({ ...ground, sliding: true }).skid).toBe("start");
    expect(s.tick({ ...ground, sliding: true }).skid).toBeNull();
    expect(s.tick(ground).skid).toBe("fade-out");
    expect(s.tick({ ...ground, sliding: true, boostLevel: 4 }).skid).toBeNull();
  });

  it("scrapes in the strip or on the roof above 20, and stops at once in the air", () => {
    const s = new SurfaceSounds();
    expect(s.tick({ ...ground, inStrip: true, speed: 15 }).scrape).toBeNull();
    expect(s.tick({ ...ground, inStrip: true }).scrape).toBe("start");
    expect(s.tick({ ...ground, grounded: false }).scrape).toBe("stop");
    expect(s.tick({ ...ground, roofContact: true, speed: -30 }).scrape).toBe("start");
  });
});

describe("ImpactSounds", () => {
  const car = (o: object) => ({
    state: {
      concreteContact: null,
      carContact: null,
      edgeImpact: 0,
      speed: 40,
      position: new THREE.Vector3(1, 2, 3),
      ...o,
    },
    edgeImpactMin: 8,
  });
  const hard = { concreteContact: { speed: 30, point: new THREE.Vector3(5, 0, 0) } };

  it("plays a hard concrete contact once the shared wait passes 0.15", () => {
    const sounds = new ImpactSounds(() => 0.5);
    expect(sounds.step(0.1, [car(hard)])).toHaveLength(0);
    const out = sounds.step(0.1, [car(hard)]);
    expect(out.map((p) => p.x)).toEqual([5]);
    // The wait restarts at 0.04 − 0.08 · 0.5 = 0.
    expect(sounds.step(0.1, [car(hard)])).toHaveLength(0);
    expect(sounds.step(0.1, [car(hard)])).toHaveLength(1);
  });

  it("ignores soft concrete contacts and waits 0.2 between cars", () => {
    const sounds = new ImpactSounds(() => 0.5);
    const soft = { concreteContact: { speed: 15, point: new THREE.Vector3() } };
    expect(sounds.step(1, [car(soft)])).toHaveLength(0);
    const cars = { carContact: new THREE.Vector3(0, 0, 9) };
    expect(sounds.step(0, [car(cars)])).toHaveLength(1);
    expect(sounds.step(0.18, [car(cars)])).toHaveLength(0);
    expect(sounds.step(0.03, [car(cars)])).toHaveLength(1);
  });

  it("plays edge impacts above the minimum speed with no wait", () => {
    const sounds = new ImpactSounds(() => 0.5);
    expect(sounds.step(0, [car({ edgeImpact: 9 }), car({ edgeImpact: 9 })])).toHaveLength(2);
    expect(
      sounds.step(0, [car({ edgeImpact: 7 }), car({ edgeImpact: 9, speed: 10 })]),
    ).toHaveLength(0);
  });

  it("rates concrete from 0.1 to 1", () => {
    expect(concreteSeverity(5)).toBe(0.1);
    expect(concreteSeverity(-50)).toBeCloseTo(0.5);
    expect(concreteSeverity(500)).toBe(1);
  });
});

describe("carEventSounds", () => {
  const state = (o: object = {}, sounds: object = {}) => ({
    sounds: { ...noSounds(), ...sounds },
    boostLevelUp: 0,
    position: new THREE.Vector3(1, 2, 3),
    wrecked: false,
    destroyed: false,
    ...o,
  });
  const events = (s: ReturnType<typeof state>, human: boolean) =>
    carEventSounds(s, human).map((c) => [c.event, c.at === null ? "2D" : "3D"].join(" "));

  it("plays shunts, jack jumps, speed-ups and broken obstacles at any car", () => {
    const all = {
      shunt: true,
      jackJump: true,
      speedup: true,
      obstacle: true,
      boostFull: true,
      healthRefill: true,
    };
    expect(events(state({ boostLevelUp: 2 }, all), false)).toEqual([
      "Game/Shunt_001 3D",
      "Game/JumpJack_001 3D",
      "Game/Speedup_Square 3D",
      "Game/Impact_Pillar 3D",
    ]);
  });

  it("gives a human the boost bursts, BoostFull while racing and HealthRefill", () => {
    expect(
      events(state({ boostLevelUp: 3 }, { boostFull: true, healthRefill: true }), true),
    ).toEqual(["Game/Boost_003 3D", "Game/BoostFull 2D", "Game/HealthRefill 2D"]);
    expect(events(state({ wrecked: true }, { boostFull: true }), true)).toEqual([]);
    expect(boostEvent(0)).toBe("Game/Boost_001");
    expect(boostEvent(7)).toBe("Game/Boost_004");
  });
});

describe("RaceSounds", () => {
  it("rings the lap record, the final lap and the finish once", () => {
    const r = new RaceSounds();
    const racer = (personalBest: boolean, finalLap: boolean, state: string) => ({
      stats: { personalBest, finalLap },
      state,
    });
    expect(r.tick(racer(true, true, "racing")).map((c) => c.event)).toEqual([
      "Game/LapRecord",
      "Game/FinalLapBell",
    ]);
    expect(r.tick(racer(false, false, "finished")).map((c) => c.event)).toEqual([
      "Game/FinishRace",
    ]);
    expect(r.tick(racer(false, false, "finished"))).toEqual([]);
  });
});
