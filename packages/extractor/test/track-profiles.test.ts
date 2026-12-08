// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import type { TrackProfile } from "@speed-r/formats";
import { trackProfilesJson } from "../src/index.ts";

const GAME = resolve(import.meta.dirname, "../../../extracted/ps2-raw/zip/ps2_ps2/game");
const DICTIONARY = resolve(GAME, "profile_dictionary.xds");

describe.skipIf(!existsSync(DICTIONARY))("game/profiles.json (PS2 game data)", () => {
  // Read in beforeAll, not the describe body: the body runs during collection even when skipped.
  let withTolerance: Record<string, TrackProfile>;
  let everyPoint: Record<string, TrackProfile>;
  beforeAll(() => {
    const dictionary = readFileSync(DICTIONARY);
    withTolerance = trackProfilesJson(
      dictionary,
      readFileSync(resolve(GAME, "roadbuilder_settings.xml"), "latin1"),
    );
    everyPoint = trackProfilesJson(dictionary);
  });

  it("builds every profile with its nine points, the edges on either side", () => {
    const profiles = Object.values(withTolerance);
    expect(profiles.length).toBeGreaterThan(0);
    for (const p of profiles) {
      expect(p.points, p.name).toHaveLength(9);
      expect(p.normals, p.name).toHaveLength(9);
      const us = p.vertices.map((v) => v.u);
      expect(us, p.name).toEqual([...us].sort((a, b) => a - b));
      if (!p.closed) continue;
      // Closed outlines: edge 1 on −x, edge 7 on +x, u from 0 to 2 around the outline.
      expect(p.points[1]![0], p.name).toBeLessThan(0);
      expect(p.points[7]![0], p.name).toBeGreaterThan(0);
      expect(us[us.length - 1], p.name).toBe(2);
    }
  });

  it("drops control points within the road builder's LOD 0 tolerance", () => {
    const count = (ps: Record<string, TrackProfile>) =>
      Object.values(ps).reduce((n, p) => n + p.vertices.length, 0);
    expect(count(withTolerance)).toBeLessThan(count(everyPoint));
  });
});
