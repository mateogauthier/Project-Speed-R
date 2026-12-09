// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { AI_ENGINE_VOLUME, ENGINE_EVENTS, EngineSound, engineSoundRpm } from "../src/index.ts";

describe("engineSoundRpm", () => {
  it("is 0.8 of the rpm over the maximum, from 0 to 0.95", () => {
    expect(engineSoundRpm(4000, 8000)).toBeCloseTo(0.4);
    expect(engineSoundRpm(8000, 8000)).toBeCloseTo(0.8);
    expect(engineSoundRpm(12000, 8000)).toBeCloseTo(0.95);
    expect(engineSoundRpm(-100, 8000)).toBe(0);
    expect(engineSoundRpm(4000, 0)).toBe(0);
    expect(engineSoundRpm(4000, 8000, 2)).toBeCloseTo(0.8);
  });
});

describe("EngineSound", () => {
  it("picks the event and volume by driver", () => {
    expect(new EngineSound(true)).toMatchObject({ event: ENGINE_EVENTS.human, volume: 1 });
    expect(new EngineSound(false)).toMatchObject({
      event: ENGINE_EVENTS.ai,
      volume: AI_ENGINE_VOLUME,
    });
  });

  it("writes a human's rpm every tick and an AI's one tick in four", () => {
    const human = new EngineSound(true);
    const ai = new EngineSound(false);
    const seen: number[] = [];
    for (let k = 0; k < 8; k++) {
      human.tick(1000 * (k + 1), 8000);
      ai.tick(1000 * (k + 1), 8000);
      expect(human.rpm).toBeCloseTo(0.1 * (k + 1));
      seen.push(ai.rpm);
    }
    expect(seen.map((v) => v.toFixed(2))).toEqual([
      "0.10",
      "0.10",
      "0.10",
      "0.10",
      "0.50",
      "0.50",
      "0.50",
      "0.50",
    ]);
  });
});
