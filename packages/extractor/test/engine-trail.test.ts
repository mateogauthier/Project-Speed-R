// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { nif } from "@speed-r/formats";
import { describe, expect, it } from "vitest";
import { engineTrailOutlets, wheelLocators } from "../src/index.ts";

const PS2 = resolve(import.meta.dirname, "../../../extracted/ps2-raw/zip/ps2_ps2");
const MACH6 = resolve(PS2, "game/models/v01_mach6/v01gsrp.nif");

describe.skipIf(!existsSync(MACH6))("engine trail outlets (PS2 game data)", () => {
  it("finds the Mach 6's exhaust ring at its back", () => {
    const outlets = engineTrailOutlets(
      nif.parseNif(new Uint8Array(readFileSync(MACH6)), { platform: "ps2" }),
    );
    expect(outlets.map((o) => o.name)).toEqual(["OUTLET_1"]);
    const [outlet] = outlets;
    expect(outlet!.points).toHaveLength(8);
    // On the car's centre line, about half a metre up, 2.37 m behind (the car faces −Z).
    expect(outlet!.centre[0]).toBeCloseTo(0, 3);
    expect(outlet!.centre[1]).toBeCloseTo(0.527, 2);
    expect(outlet!.centre[2]).toBeCloseTo(2.371, 3);
  });

  it("finds the Mach 6's four wheels, the front ones ahead (−Z)", () => {
    const wheels = wheelLocators(
      nif.parseNif(new Uint8Array(readFileSync(MACH6)), { platform: "ps2" }),
    );
    expect(wheels).not.toBeNull();
    const { front_left, front_right, back_left, back_right } = wheels!;
    expect(front_left[0]).toBeLessThan(0);
    expect(front_right[0]).toBeGreaterThan(0);
    expect(back_left[0]).toBeLessThan(0);
    expect(back_right[0]).toBeGreaterThan(0);
    expect(front_left[2]).toBeCloseTo(-1.686, 3);
    expect(back_right[2]).toBeCloseTo(1.61, 3);
  });
});
