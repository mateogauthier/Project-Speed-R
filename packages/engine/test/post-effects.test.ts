// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { DEFAULT_POST_SETTINGS, type PostSettings } from "@speed-r/formats";
import { describe, expect, it } from "vitest";
import { burnIn, gradingPalette, postPlan, type GradingImage } from "../src/index.ts";

/** A 256 × 2 test image: row 0 a grey ramp, row 1 a fixed orange. */
function image(): GradingImage {
  const data = new Uint8Array(256 * 2 * 4);
  for (let i = 0; i < 256; i++) {
    data.set([i, i, i, 255], i * 4);
    data.set([200, 100, 0, 255], (256 + i) * 4);
  }
  return { width: 256, height: 2, data };
}

const ONE = [1, 1, 1, 1] as const;

describe("gradingPalette", () => {
  it("is the row itself with brightness and contrast 1", () => {
    const p = gradingPalette(image(), [{ row: 0, weight: 1 }], ONE, ONE, [0.5, 0.5, 0.5, 1]);
    expect([...p.slice(0, 4)]).toEqual([0, 0, 0, 255]);
    expect([...p.slice(100 * 4, 100 * 4 + 3)]).toEqual([100, 100, 100]);
    expect([...p.slice(255 * 4, 255 * 4 + 3)]).toEqual([255, 255, 255]);
  });

  it("scales by the contrast around a midpoint on the 0–1 scale, clamped to 0–255", () => {
    const p = gradingPalette(
      image(),
      [{ row: 0, weight: 1 }],
      ONE,
      [2, 2, 2, 1],
      [0.5, 0.5, 0.5, 1],
    );
    // 2 · (100 − 0.5) + 0.5 = 199.5, cut down to 199.
    expect(p[100 * 4]).toBe(199);
    expect(p[200 * 4]).toBe(255);
  });

  it("takes a brightness under 1 as a scale and over 1 as a small lift", () => {
    const dim = gradingPalette(
      image(),
      [{ row: 0, weight: 1 }],
      [0.5, 0.5, 0.5, 1],
      ONE,
      [0, 0, 0, 1],
    );
    expect(dim[200 * 4]).toBe(100);
    const lit = gradingPalette(image(), [{ row: 0, weight: 1 }], [2, 2, 2, 1], ONE, [0, 0, 0, 1]);
    expect(lit[200 * 4]).toBe(201);
  });

  it("sums weighted rows and skips rows outside the texture", () => {
    const rows = [
      { row: 0, weight: 0.5 },
      { row: 1, weight: 0.5 },
      { row: 9, weight: 1 },
    ];
    const p = gradingPalette(image(), rows, ONE, ONE, [0, 0, 0, 1]);
    expect([...p.slice(100 * 4, 100 * 4 + 3)]).toEqual([150, 100, 50]);
  });
});

describe("postPlan", () => {
  const settings = (over: Partial<PostSettings>): PostSettings => ({
    ...DEFAULT_POST_SETTINGS,
    ...over,
  });

  it("turns bloom, persistence and blur off when their alpha is too small to show", () => {
    const plan = postPlan(
      settings({ grading: false, bloomAlpha: 0.001, persistenceAlpha: 0.003, blurAlpha: 0.005 }),
    );
    expect(plan.glow).toBe(false);
    expect(plan.persistence).toBe(false);
    expect(plan.blurAlpha).toBe(0);
  });

  it("still makes the glow for grading alone", () => {
    expect(postPlan(settings({ grading: true, bloom: false })).glow).toBe(true);
  });

  it("clamps the numbers as the original does", () => {
    const plan = postPlan(
      settings({
        bloomAlpha: 0.5,
        bloomBlackPoint: 2,
        bloomBurnIn: 9,
        blurSize: -40,
        gradientAlpha: 3,
      }),
    );
    expect(plan.blackPoint).toBe(0.95);
    expect(plan.burnIn).toBe(5);
    expect(plan.blurSize).toBe(-16);
    expect(plan.gradientAlpha).toBe(1);
    expect(postPlan(settings({ bloomBlackPoint: 0.0005 })).blackPoint).toBe(0);
  });
});

describe("burnIn", () => {
  it("leaves the value alone with no passes", () => {
    expect(burnIn(0.4, 0)).toBeCloseTo(102 / 255);
  });

  it("darkens values under half and brightens those over it, up to 1", () => {
    expect(burnIn(0.25, 1)).toBeLessThan(0.25);
    expect(burnIn(0.75, 1)).toBe(1);
    // 128 is 1 as an alpha: it stays.
    expect(burnIn(128 / 255, 3)).toBeCloseTo(128 / 255);
    expect(burnIn(0.25, 2)).toBeLessThan(burnIn(0.25, 1));
  });
});
