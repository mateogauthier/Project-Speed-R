// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_POST_SETTINGS, parsePostSettings } from "../src/index.ts";
import { PS2_DATA, hasPs2Data } from "./helpers.ts";

describe("parsePostSettings", () => {
  it("reads flags, numbers and colours over 255, keeping defaults for the rest", () => {
    const s = parsePostSettings(`<SRPostSettingsProxy><object_id>-1</object_id><values>
      <grading>0</grading>
      <brightness>255,510,0</brightness>
      <midpoint>51,51,51,102</midpoint>
      <gradient_row>4</gradient_row>
      <bloom_alpha>0.25</bloom_alpha>
      <bloom_burn_in>3</bloom_burn_in>
      <contrast>not a colour</contrast>
    </values></SRPostSettingsProxy>`);
    expect(s.grading).toBe(false);
    expect(s.brightness).toEqual([1, 2, 0, 1]);
    expect(s.midpoint).toEqual([0.2, 0.2, 0.2, 0.4]);
    expect(s.gradientRow).toBe(4);
    expect(s.bloomAlpha).toBe(0.25);
    expect(s.bloomBurnIn).toBe(3);
    expect(s.contrast).toEqual(DEFAULT_POST_SETTINGS.contrast);
    expect(s.persistenceAccumulate).toBe(DEFAULT_POST_SETTINGS.persistenceAccumulate);
  });
});

describe.skipIf(!hasPs2Data)("post_settings.xml (game data)", () => {
  it("parses every track's file, with rows inside the 16-row grading texture", () => {
    for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const s = parsePostSettings(
        readFileSync(resolve(PS2_DATA, `tracks/${t}/post_settings.xml`), "latin1"),
      );
      expect(s.gradientRow, t).toBeGreaterThanOrEqual(0);
      expect(s.gradientRow, t).toBeLessThan(16);
      expect(s.bloom, t).toBe(true);
      expect(s.brightness[0], t).toBeGreaterThan(0.5);
    }
  });
});
