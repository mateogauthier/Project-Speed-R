// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fevEvents, parseFev, type FevCategory, type FevSoundInstance } from "@speed-r/formats";
import { beforeAll, describe, expect, it } from "vitest";
import {
  categoryVolume,
  envelopeAt,
  eventLayers,
  findEvent,
  nextWave,
  layerVolume,
  normalizedParameter,
  soundGain,
  soundRate,
} from "../src/index.ts";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FEV = resolve(ROOT, "extracted/ps2-raw/DATA/PS2_PS2/SOUNDS/SRAUDIO.FEV");

const sound = (o: Partial<FevSoundInstance>): FevSoundInstance => ({
  soundDef: 0,
  start: 0,
  length: 1,
  loopCount: -1,
  autopitch: false,
  autopitchReference: 0,
  autopitchAtMin: 0,
  volume: 1,
  fadeIn: -1,
  fadeOut: -1,
  raw: [],
  ...o,
});

describe("envelopeAt", () => {
  const points = [
    { x: 0.2, value: 0, curve: 1 },
    { x: 0.6, value: 1, curve: 1 },
    { x: 1, value: 0.5, curve: 1 },
  ];

  it("joins points with straight lines and holds the ends", () => {
    expect(envelopeAt(points, 0)).toBe(0);
    expect(envelopeAt(points, 0.4)).toBeCloseTo(0.5);
    expect(envelopeAt(points, 0.8)).toBeCloseTo(0.75);
    expect(envelopeAt(points, 2)).toBe(0.5);
    expect(envelopeAt([], 0.3)).toBe(1);
  });

  it("multiplies only the volume envelopes of a layer", () => {
    const v = [{ x: 0, value: 0.5, curve: 1 }];
    expect(
      layerVolume(
        [
          { kind: 12, points: v },
          { kind: 20, points: [{ x: 0, value: 0.1, curve: 1 }] },
        ],
        0.5,
      ),
    ).toBe(0.5);
  });
});

describe("soundGain", () => {
  const s = sound({ start: 0.2, length: 0.6, volume: 0.8, fadeIn: 0.2, fadeOut: 0.1 });

  it("is silent outside the region and ramps over the crossfades", () => {
    expect(soundGain(s, 0.1)).toBe(0);
    expect(soundGain(s, 0.9)).toBe(0);
    expect(soundGain(s, 0.3)).toBeCloseTo(0.4);
    expect(soundGain(s, 0.5)).toBeCloseTo(0.8);
    expect(soundGain(s, 0.75)).toBeCloseTo(0.4);
  });

  it("has no ramp where the width is -1", () => {
    expect(soundGain(sound({ volume: 0.5 }), 0)).toBe(0.5);
  });
});

describe("soundRate", () => {
  it("plays at its own pitch at the reference and scales linearly from the minimum", () => {
    const s = sound({ autopitch: true, autopitchReference: 0.5, autopitchAtMin: 0 });
    expect(soundRate(s, 0.5)).toBeCloseTo(1);
    expect(soundRate(s, 1)).toBeCloseTo(2);
    expect(soundRate(s, 0)).toBe(0);
    expect(soundRate({ ...s, autopitchAtMin: 0.5 }, 0)).toBe(0.5);
    expect(soundRate(sound({}), 0.9)).toBe(1);
  });
});

describe("normalizedParameter and categoryVolume", () => {
  it("maps a value into its range, clamped", () => {
    expect(normalizedParameter({ min: 1, max: 4 }, 2.5)).toBeCloseTo(0.5);
    expect(normalizedParameter({ min: 1, max: 4 }, 9)).toBe(1);
  });

  it("multiplies the volumes down a category path", () => {
    const cat = (name: string, volume: number, children: FevCategory[] = []): FevCategory => ({
      name,
      volume,
      pitch: 0,
      children,
    });
    const root = cat("master", 0.5, [cat("effects", 0.5, [cat("game", 0.8)])]);
    expect(categoryVolume(root, "effects/game")).toBeCloseTo(0.2);
    expect(categoryVolume(root, "nothing")).toBe(0.5);
  });
});

describe("nextWave", () => {
  it("goes in order, or at random without repeating the last", () => {
    expect(nextWave(3, 0, 2)).toBe(0);
    expect(nextWave(3, 3, -1)).toBe(0);
    expect(nextWave(1, 2, 0)).toBe(0);
    for (let k = 0; k < 50; k++) expect(nextWave(7, 2, 4)).not.toBe(4);
    expect(nextWave(7, 2, 4, () => 0.99)).toBe(6);
    expect(nextWave(7, 2, -1, () => 0.99)).toBe(6);
    expect(nextWave(5, 5, 3)).toBe(0);
  });
});

describe("findEvent", () => {
  const events = [
    { name: "Impact", path: "SR/Sounds/Game/Impact" },
    { name: "Thunderhead", path: "SR/Music/Thunderhead" },
    { name: "Thunderhead", path: "SR/Music/Zone/Thunderhead" },
  ] as never[];

  it("finds the game code's paths relative to SR/Sounds, full paths and names", () => {
    expect(findEvent(events, "Game/Impact")).toBe(events[0]);
    expect(findEvent(events, "SR/Sounds/Game/Impact")).toBe(events[0]);
    expect(findEvent(events, "SR/Music/Zone/Thunderhead")).toBe(events[2]);
    expect(findEvent(events, "Impact")).toBe(events[0]);
    expect(findEvent(events, "Sounds/Game/Impact")).toBeUndefined();
  });
});

describe("eventLayers", () => {
  it("gives a simple event one looping layer with its sound", () => {
    const layers = eventLayers({ kind: "simple", soundDef: 4, layers: [] } as never);
    expect(layers).toHaveLength(1);
    expect(layers[0]!.sounds[0]).toMatchObject({ soundDef: 4, start: 0, length: 1, loopCount: -1 });
  });
});

describe.skipIf(!existsSync(FEV))("the engine events (game data)", () => {
  // Read in beforeAll: a skipped describe still runs its body to collect the tests.
  let events: ReturnType<typeof fevEvents>;
  beforeAll(() => {
    events = fevEvents(parseFev(new Uint8Array(readFileSync(FEV))));
  });

  it("crossfade the low, mid and high loops so the first layer is never silent", () => {
    for (const name of ["Car_Engine_002", "Car_Engine_002b"]) {
      const e = events.find((x) => x.name === name)!;
      const first = e.layers[0]!;
      expect(e.parameters[first.parameter]!.name).toBe("rpm");
      for (let x = 0; x <= 0.95; x += 0.01) {
        const total = first.sounds.reduce((sum, s) => sum + soundGain(s, x), 0);
        expect(total, `${name} at ${x.toFixed(2)}`).toBeGreaterThan(0.3);
      }
    }
  });
});
