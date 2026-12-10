// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { PadRepair, type GamepadSnapshot } from "../src/index.ts";

/** Firefox on Linux, Xbox Series controller over Bluetooth, as logged from a real pad. */
function firefoxXbox(rs: [number, number], axes6: number, axes7: number): GamepadSnapshot {
  return {
    id: "045e-0b13-Xbox Wireless Controller",
    mapping: "standard",
    buttons: Array.from({ length: 20 }, (_, i) => {
      const value = i === 6 ? rs[0] : i === 7 ? rs[1] : 0;
      return { value, pressed: false };
    }),
    axes: [0.02, 0.04, 0, 0, 0, 0, axes6, axes7],
  };
}

describe("PadRepair", () => {
  it("moves the right stick back to axes 2 and 3 and the triggers to buttons 6 and 7", () => {
    const r = new PadRepair();
    // At rest: the stick at 0.5, RT not yet touched (0), LT resting at −1.
    let p = r.repair(firefoxXbox([0.5, 0.5], 0, -1));
    expect(p.axes).toEqual([0.02, 0.04, 0, 0]);
    expect(p.buttons[6]!.value).toBe(0);
    expect(p.buttons[7]!.value).toBe(0);
    // Stick right and down, RT fully pressed, LT half.
    p = r.repair(firefoxXbox([1, 0.9], 1, 0.5));
    expect(p.axes[2]).toBeCloseTo(1);
    expect(p.axes[3]).toBeCloseTo(0.8);
    expect(p.buttons[7]).toEqual({ value: 1, pressed: true });
    expect(p.buttons[6]!.value).toBeCloseTo(0.75);
    // RT released: rests at −1 from now on.
    p = r.repair(firefoxXbox([0.5, 0.5], -1, -1));
    expect(p.buttons[7]!.value).toBe(0);
  });

  it("leaves other pads alone", () => {
    const pad: GamepadSnapshot = {
      ...firefoxXbox([0.5, 0.5], 0, -1),
      id: "Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)",
    };
    expect(new PadRepair().repair(pad)).toBe(pad);
  });
});
