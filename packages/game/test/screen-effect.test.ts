// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { DEFAULT_POST_SETTINGS } from "@speed-r/formats";
import { CarScreenEffect, type ScreenEffectInput } from "../src/index.ts";

const STEP = 1 / 60;
const still: ScreenEffectInput = {
  boostLevel: 0,
  speedupFlash: false,
  jumping: false,
  speed: 0,
  maxSpeed: 100,
  zones: 0,
};

/** A fixed sequence of "random" numbers, then ones that cycle through every row. */
function sequence(...values: number[]): () => number {
  let i = 0;
  return () => (i < values.length ? values[i++]! : (i++ * 0.37) % 1);
}

function run(effect: CarScreenEffect, input: ScreenEffectInput, seconds: number): void {
  for (let t = 0; t < seconds; t += STEP) effect.update(STEP, input);
}

describe("CarScreenEffect", () => {
  it("eases the boost effect towards its level's aim, quickly up and slowly down", () => {
    const e = new CarScreenEffect(sequence(0.5));
    e.update(STEP, { ...still, boostLevel: 2 });
    expect(e.boostTarget).toBe(0.25);
    expect(e.rise).toBeCloseTo(1 - 4 * STEP, 6);
    run(e, { ...still, boostLevel: 2 }, 3);
    expect(e.boost).toBeGreaterThan(0.24);
    expect(e.boost).toBeLessThanOrEqual(0.25);
    // Level 0 aims for 0, which it reaches slowly (0.3 of the gap a second).
    run(e, still, 1);
    expect(e.boost).toBeGreaterThan(0.17);
    expect(e.boost).toBeLessThan(0.2);
  });

  it("counts a speed-up's second timer as level 1, with a 0.7 rise", () => {
    const e = new CarScreenEffect(sequence(0.5));
    e.update(STEP, { ...still, speedupFlash: true });
    expect(e.level).toBe(1);
    expect(e.boostTarget).toBe(0.1);
    expect(e.rise).toBeCloseTo(0.7 - 4 * STEP, 6);
  });

  it("keeps the aim when the level drops but stays above 0", () => {
    const e = new CarScreenEffect(sequence(0.5));
    e.update(STEP, { ...still, boostLevel: 3 });
    e.update(STEP, { ...still, boostLevel: 2 });
    expect(e.boostTarget).toBe(0.5);
  });

  it("flashes on entering and leaving the zone, and fades the flash", () => {
    const e = new CarScreenEffect(sequence(0.5));
    e.update(STEP, { ...still, boostLevel: 4, zones: 1 });
    expect(e.zoneFlash).toBeCloseTo(1 - 0.8 * STEP, 6);
    run(e, { ...still, boostLevel: 4, zones: 1 }, 2);
    expect(e.zoneFlash).toBe(0);
    e.update(STEP, { ...still, boostLevel: 0, zones: 1 });
    expect(e.zoneFlash).toBeCloseTo(1 - 3 * STEP, 6);
  });

  it("weights the track's row and two random rows from 8 to 15 by the boost effect in the zone", () => {
    const e = new CarScreenEffect(sequence(0.1, 0.2, 0.3, 0.9));
    expect(e.zoneRows).toEqual([10, 15]);
    run(e, { ...still, boostLevel: 4, zones: 1 }, 2);
    const rows = e.rows(3);
    expect(rows[0]).toEqual({ row: 3, weight: 1 - e.boost });
    const zone = rows.filter((r) => r.row >= 8);
    expect(zone.map((r) => r.row)).toEqual(e.zoneRows);
    expect(zone[0]!.weight + zone[1]!.weight).toBeCloseTo(e.boost, 6);
  });

  it("uses row 9 twice, with the track's row whole, outside the zone", () => {
    const e = new CarScreenEffect(sequence(0.5));
    run(e, { ...still, boostLevel: 3 }, 1);
    const rows = e.rows(3);
    expect(rows[0]).toEqual({ row: 3, weight: 1 });
    expect(rows.filter((r) => r.row === 9).map((r) => r.weight)).toEqual([e.boost, e.boost]);
  });

  it("changes a zone row when its cycle wraps, never to the other's", () => {
    // Phases 0 and 0 (the second set to 6 below), rows 8 and 9.
    const e = new CarScreenEffect(sequence(0, 0, 0, 0.125));
    expect(e.zoneRows).toEqual([8, 9]);
    e.phases[1] = 6;
    run(e, still, 1);
    // The second cycle wrapped: a new row, not the first's.
    expect(e.zoneRows[0]).toBe(8);
    expect(e.zoneRows[1]).not.toBe(9);
    expect(e.zoneRows[1]).not.toBe(8);
  });

  it("adds the boost's tint, glow, trails and blur to the settings", () => {
    const e = new CarScreenEffect(sequence(0.5));
    run(e, { ...still, boostLevel: 4, zones: 1 }, 10);
    const s = { ...DEFAULT_POST_SETTINGS, gradientAlpha: 0.1, bloomAlpha: 0.2 };
    const out = e.apply(s, true);
    const b = e.boost;
    expect(b).toBeGreaterThan(0.99);
    expect(out.gradientAlpha).toBeCloseTo(0.1 + 0.75 * b, 6);
    expect(out.bloomAlpha).toBeCloseTo(0.2 + 0.45 * b, 6);
    expect(out.bloomBlackPoint).toBeCloseTo(s.bloomBlackPoint - 0.25 * b, 6);
    expect(out.blurSize).toBeCloseTo(s.blurSize + 8 * b, 6);
    expect(out.blurAlpha).toBe(0.75);
    expect(out.persistenceAlpha).toBeCloseTo(s.persistenceAlpha + 0.5 * b, 6);
    // Without a grading texture the tint isn't raised.
    expect(e.apply(s, false).gradientAlpha).toBe(0.1);
  });

  it("pulses the emblem by the zones reached, up to 5", () => {
    const e = new CarScreenEffect(sequence(0.5));
    run(e, { ...still, boostLevel: 4, zones: 2 }, 10);
    const peak = Math.PI / 4;
    expect(e.emblem(peak)).toBeCloseTo(e.boost * 0.15 * (2 / 5), 6);
    expect(e.emblem(-peak)).toBe(0);
    run(e, { ...still, boostLevel: 4, zones: 9 }, STEP);
    expect(e.emblem(peak)).toBeCloseTo(e.boost * 0.15, 6);
    expect(new CarScreenEffect().emblem(peak)).toBe(0);
  });

  it("has the Wii's rise, rows and additions, without trails, emblem or the glow's share", () => {
    const e = new CarScreenEffect(sequence(0.5), "wii");
    e.update(STEP, { ...still, boostLevel: 1 });
    expect(e.rise).toBeCloseTo(0.4 - 2 * STEP, 6);
    run(e, { ...still, boostLevel: 4, zones: 5 }, 4);
    // Entering the zone flashes at 0.6.
    expect(e.zoneFlash).toBeLessThan(0.6);
    expect(e.rows(5).map((r) => r.row)).toEqual([5, 1]);
    expect(e.rows(5)[1]!.weight).toBeCloseTo(e.boost, 6);
    const s = e.apply(DEFAULT_POST_SETTINGS, true);
    expect(s.persistenceAlpha).toBe(DEFAULT_POST_SETTINGS.persistenceAlpha);
    expect(s.bloomAlpha).toBeCloseTo(DEFAULT_POST_SETTINGS.bloomAlpha + 0.15 * e.boost, 6);
    expect(s.blurSize).toBeCloseTo(DEFAULT_POST_SETTINGS.blurSize + 1.5 * e.boost + 4 * e.rise, 6);
    expect(e.emblem(1)).toBe(0);
    expect(e.filterBoost).toBe(0);
  });
});
