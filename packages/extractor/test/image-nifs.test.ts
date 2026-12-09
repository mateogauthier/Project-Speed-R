// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { isImageNif } from "../src/ps2.ts";

describe("texture-only NIFs written as PNG", () => {
  it("takes the front end, the grading and the speed-up pads' textures", () => {
    expect(isImageNif("ui/hud/4x3/hdtspd01.nif")).toBe(true);
    expect(isImageNif("tracks/t01/grading.nif")).toBe(true);
    expect(isImageNif("tracks/t01/t01tspd1_colr.nif")).toBe(true);
    expect(isImageNif("tracks/generic/t99tspdb1_colr.nif")).toBe(true);
    expect(isImageNif("game/fx/enginetrail_texture_0.nif")).toBe(true);
    expect(isImageNif("game/fx/speedlines_0.nif")).toBe(true);
  });

  it("leaves models and other track textures", () => {
    expect(isImageNif("tracks/t01/geo/t01_short.nif")).toBe(false);
    expect(isImageNif("tracks/generic/t99tspd1_glow.nif")).toBe(false);
  });
});
