// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateBytes } from "gltf-validator";
import { beforeAll, describe, expect, it } from "vitest";
import { decodeTrackLayout, parseXds, type TrackLayout } from "@speed-r/formats";
import { trackLayoutDebugGlb, trackLayoutJson } from "../src/index.ts";

const T01 = resolve(
  import.meta.dirname,
  "../../../extracted/ps2-raw/zip/ps2_ps2/tracks/t01/t01.xds",
);

describe.skipIf(!existsSync(T01))("track layout outputs (PS2 game data)", () => {
  // Read in beforeAll, not the describe body: the body runs during collection even when skipped.
  let track: TrackLayout;
  beforeAll(() => {
    track = decodeTrackLayout(parseXds(readFileSync(T01)));
  });

  it("resolves a path and lap length for every layout", () => {
    const json = trackLayoutJson(track);
    for (const name of ["short", "medium", "long"]) {
      expect(json.paths[name]!.steps.length).toBeGreaterThan(0);
      expect(json.paths[name]!.length).toBeGreaterThan(1000);
    }
    expect(json.paths.short!.length).toBeLessThan(json.paths.long!.length);
  });

  it("writes valid glTF debug lines", async () => {
    const report = await validateBytes(trackLayoutDebugGlb(track));
    expect(report.issues.numErrors, JSON.stringify(report.issues.messages.slice(0, 5))).toBe(0);
  });
});
