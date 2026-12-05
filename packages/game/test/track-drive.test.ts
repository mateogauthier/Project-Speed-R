// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeTrackLayout, parseGameSettings, parseXds } from "@speed-r/formats";
import {
  autopilotSteer,
  createTrackWorld,
  loadRapier,
  Simulation,
  TrackGuide,
  Vehicle,
  vehicleTuning,
} from "../src/index.ts";
import { glbTriangles } from "./glb.ts";

const ROOT = resolve(import.meta.dirname, "../../..");
const PS2 = resolve(ROOT, "extracted/ps2-raw/zip/ps2_ps2");
const ROAD = resolve(ROOT, "extracted/assets/tracks/t01/geo/fwd_short.glb");
const hasData = existsSync(PS2);

const layout = (track: string) =>
  decodeTrackLayout(parseXds(readFileSync(resolve(PS2, `tracks/${track}/${track}.xds`))));

describe.skipIf(!hasData)("track guides from the PS2 data", () => {
  it("builds a closed, smooth guide for every layout", () => {
    for (const track of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
      const data = layout(track);
      for (const variant of ["short", "medium", "long"]) {
        const guide = TrackGuide.fromLayout(data, variant);
        const s = guide.samples;
        let maxGap = 0;
        let maxTurn = 0;
        for (let i = 0; i < s.length; i++) {
          const a = s[i]!;
          const b = s[(i + 1) % s.length]!;
          maxGap = Math.max(maxGap, Math.hypot(...a.position.map((v, k) => v - b.position[k]!)));
          maxTurn = Math.max(
            maxTurn,
            Math.acos(
              Math.min(
                1,
                a.forward.reduce((d, v, k) => d + v * b.forward[k]!, 0),
              ),
            ),
          );
        }
        expect(maxGap, `${track} ${variant}`).toBeLessThan(40);
        expect(maxTurn, `${track} ${variant}`).toBeLessThan(0.6);
        expect(guide.length).toBeGreaterThan(3000);
      }
    }
  });
});

describe.skipIf(!hasData || !existsSync(ROAD))("driving on Thunderhead", () => {
  it("stays on the road at full throttle for 20 seconds with simple line following", async () => {
    const rapier = await loadRapier();
    const world = createTrackWorld(rapier, [glbTriangles(readFileSync(ROAD))]);
    const guide = TrackGuide.fromLayout(layout("t01"), "short");
    const tuning = vehicleTuning(
      parseGameSettings(readFileSync(resolve(PS2, "game/vehicle_settings_mach_6.xml"), "utf8")),
    );
    const car = new Vehicle(rapier, world, tuning, guide);
    const sim = new Simulation(world, [car]);
    let grounded = 0;
    const frames = 60 * 20;
    for (let i = 0; i < frames; i++) {
      sim.step(() => ({ throttle: 1, brake: 0, steer: autopilotSteer(car), boost: false }));
      if (car.state.wheelsOnGround > 0) grounded++;
    }
    expect(car.state.respawns).toBe(0);
    expect(grounded / frames).toBeGreaterThan(0.95);
    expect(car.state.guide.distance + car.state.lap * guide.length).toBeGreaterThan(1100);
  });
});
