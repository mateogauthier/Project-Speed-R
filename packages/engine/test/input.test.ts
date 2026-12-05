// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import {
  detectFamily,
  glyphLabel,
  InputManager,
  type GamepadSnapshot,
  type KeyEventTarget,
} from "../src/index.ts";

class FakeKeys implements KeyEventTarget {
  private readonly handlers = new Map<string, Set<(e: KeyboardEvent) => void>>();
  addEventListener(type: string, fn: (e: KeyboardEvent) => void): void {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type)!.add(fn);
  }
  removeEventListener(type: string, fn: (e: KeyboardEvent) => void): void {
    this.handlers.get(type)?.delete(fn);
  }
  send(type: "keydown" | "keyup", code: string): void {
    const e = { code, preventDefault() {} } as KeyboardEvent;
    for (const fn of this.handlers.get(type) ?? []) fn(e);
  }
}

function pad(id: string, pressed: number[] = [], axes: number[] = [0, 0, 0, 0]): GamepadSnapshot {
  return {
    id,
    mapping: "standard",
    buttons: Array.from({ length: 17 }, (_, i) => ({
      value: pressed.includes(i) ? 1 : 0,
      pressed: pressed.includes(i),
    })),
    axes,
  };
}

describe("detectFamily", () => {
  it.each([
    ["Xbox Wireless Controller (STANDARD GAMEPAD Vendor: 045e Product: 0b13)", "xbox"],
    ["054c-0ce6-DualSense Wireless Controller", "playstation"],
    ["Pro Controller (STANDARD GAMEPAD Vendor: 057e Product: 2009)", "switch"],
    ["Some USB Joystick", "generic"],
  ])("%s → %s", (id, family) => expect(detectFamily(id)).toBe(family));
});

describe("glyphLabel", () => {
  it("uses each family's conventions", () => {
    const bottom = { device: "button", index: 0 } as const;
    expect(glyphLabel(bottom, "xbox")).toBe("A");
    expect(glyphLabel(bottom, "playstation")).toBe("✕");
    expect(glyphLabel(bottom, "switch")).toBe("B");
    expect(glyphLabel({ device: "key", code: "KeyW" }, "keyboard")).toBe("W");
    expect(glyphLabel({ device: "key", code: "ArrowLeft" }, "keyboard")).toBe("←");
    expect(glyphLabel({ device: "axis", index: 0, direction: -1 }, "xbox")).toBe("Left stick ←");
    expect(glyphLabel({ device: "button", index: 14 }, "xbox")).toBe("D-pad ←");
  });
});

describe("InputManager", () => {
  it("maps keys to actions with press edges", () => {
    const keys = new FakeKeys();
    const input = new InputManager(keys);
    keys.send("keydown", "KeyW");
    keys.send("keydown", "KeyA");
    let f = input.poll();
    expect(f.values.accelerate).toBe(1);
    expect(f.steer).toBe(-1);
    expect(f.pressed.has("accelerate")).toBe(true);
    f = input.poll();
    expect(f.pressed.has("accelerate")).toBe(false);
    keys.send("keyup", "KeyA");
    expect(input.poll().steer).toBe(0);
  });

  it("reads gamepads with a stick deadzone and switches the active family", () => {
    let state = pad("DualSense 054c", [7], [-0.1, 0, 0, 0]);
    const input = new InputManager(new FakeKeys(), () => [null, state]);
    let f = input.poll();
    expect(f.values.accelerate).toBe(1);
    expect(f.steer).toBe(0);
    expect(f.family).toBe("playstation");
    state = pad("DualSense 054c", [], [1, 0, 0, 0]);
    f = input.poll();
    expect(f.steer).toBeCloseTo(1);
  });

  it("rebinds to the next key or newly pressed button", async () => {
    const keys = new FakeKeys();
    let state = pad("xbox", [0]);
    const input = new InputManager(keys, () => [state]);

    const k = input.rebind("boost", "keyboard");
    keys.send("keydown", "KeyB");
    expect(await k).toEqual({ device: "key", code: "KeyB" });
    expect(input.bindings.keyboard.boost).toEqual([{ device: "key", code: "KeyB" }]);

    const g = input.rebind("camera", "gamepad");
    input.poll(); // button 0 is already held: ignored
    state = pad("xbox", [0, 4]);
    input.poll();
    expect(await g).toEqual({ device: "button", index: 4 });
    expect(input.rebinding).toBe(false);
  });
});
