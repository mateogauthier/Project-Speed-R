// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import {
  axisDeadZone,
  ACTIONS,
  defaultBindings,
  detectFamily,
  fillUnboundKeys,
  gamepadValue,
  glyphLabel,
  InputManager,
  mergeBindings,
  pairLabel,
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
  /** Sends a key; `prevented` records whether the input stopped its default (typing it). */
  send(
    type: "keydown" | "keyup",
    code: string,
    target: object | null = null,
  ): { prevented: boolean } {
    const result = { prevented: false };
    const e = {
      code,
      target,
      preventDefault() {
        result.prevented = true;
      },
    } as unknown as KeyboardEvent;
    for (const fn of this.handlers.get(type) ?? []) fn(e);
    return result;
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
    expect(glyphLabel({ device: "key", code: "ShiftLeft" }, "keyboard")).toBe("Left Shift");
    expect(glyphLabel({ device: "key", code: "ControlRight" }, "keyboard")).toBe("Right Ctrl");
    expect(glyphLabel({ device: "key", code: "Slash" }, "keyboard")).toBe("/");
    expect(glyphLabel({ device: "axis", index: 0, direction: -1 }, "xbox")).toBe("Left stick ←");
    expect(glyphLabel({ device: "button", index: 14 }, "xbox")).toBe("D-pad ←");
  });
});

describe("pairLabel", () => {
  it("names a whole stick or the d-pad", () => {
    const g = defaultBindings().gamepad;
    expect(pairLabel(g.steerLeft[0], g.steerRight[0], "xbox")).toEqual(["Left stick"]);
    expect(pairLabel(g.jackLeft[0], g.jackRight[0], "xbox")).toEqual(["Right stick"]);
    expect(pairLabel(g.strafeLeft[0], g.strafeRight[0], "playstation")).toEqual(["D-pad"]);
    const k = defaultBindings().keyboard;
    expect(pairLabel(k.strafeLeft[0], k.strafeRight[0], "keyboard")).toEqual(["Q", "E"]);
    expect(pairLabel(k.jackLeft[0], k.jackRight[0], "keyboard")).toEqual(["←", "→"]);
  });
});

describe("gamepadValue", () => {
  it("uses the original's dead zones: a quarter on the left stick, half on the right", () => {
    expect(axisDeadZone(0)).toBe(0.25);
    expect(axisDeadZone(1)).toBe(0.25);
    expect(axisDeadZone(2)).toBe(0.5);
    expect(axisDeadZone(3)).toBe(0.5);
    const p = pad("pad", [], [0.25, 0, 0.49, 0]);
    expect(gamepadValue(p, { device: "axis", index: 0, direction: 1 })).toBe(0.25);
    expect(gamepadValue(p, { device: "axis", index: 2, direction: 1 })).toBe(0);
    expect(gamepadValue(p, { device: "axis", index: 2, direction: 1, deadZone: 0.1 })).toBe(0.49);
    expect(gamepadValue(p, { device: "axis", index: 0, direction: -1 })).toBe(0);
  });
});

describe("defaultBindings", () => {
  it("gives every action its own key on the keyboard, and no Ctrl", () => {
    const k = defaultBindings().keyboard;
    const codes = ACTIONS.flatMap((a) => k[a].map((b) => (b.device === "key" ? b.code : "")));
    for (const a of ACTIONS) expect(k[a].length, a).toBeGreaterThan(0);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes.some((c) => c.startsWith("Control"))).toBe(false);
  });
});

describe("fillUnboundKeys", () => {
  it("gives an older save's unbound actions their free default keys", () => {
    // A save from before the car-fu keys: arrows still steer, and the car-fu actions are empty.
    const key = (code: string) => ({ device: "key" as const, code });
    const older = defaultBindings();
    older.keyboard.steerLeft = [key("KeyA"), key("ArrowLeft")];
    older.keyboard.spin = [key("KeyV")];
    for (const a of ["shuntLeft", "jackLeft", "jackRight", "lifeSupport"] as const) {
      older.keyboard[a] = [];
    }
    const filled = fillUnboundKeys(older);
    expect(filled.keyboard.shuntLeft).toEqual([key("KeyZ")]);
    expect(filled.keyboard.lifeSupport).toEqual([key("ShiftLeft")]);
    // The left arrow still steers, so the left jack stays unbound; the right one is free.
    expect(filled.keyboard.steerLeft).toEqual([key("KeyA"), key("ArrowLeft")]);
    expect(filled.keyboard.jackLeft).toEqual([]);
    expect(filled.keyboard.jackRight).toEqual([key("ArrowRight")]);
    // Bound actions keep the player's keys.
    expect(filled.keyboard.spin).toEqual([key("KeyV")]);
    expect(filled.gamepad).toEqual(older.gamepad);
  });
});

describe("mergeBindings", () => {
  it("keeps saved actions and fills in new ones", () => {
    const saved = { keyboard: { boost: [{ device: "key", code: "KeyB" }] }, gamepad: 3 };
    const b = mergeBindings(saved);
    expect(b.keyboard.boost).toEqual([{ device: "key", code: "KeyB" }]);
    expect(b.keyboard.strafeLeft).toEqual(defaultBindings().keyboard.strafeLeft);
    expect(b.gamepad).toEqual(defaultBindings().gamepad);
    expect(mergeBindings(null)).toEqual(defaultBindings());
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

  it("leaves keys typed into a text field to the field", () => {
    const keys = new FakeKeys();
    const input = new InputManager(keys);
    const field = { tagName: "INPUT" };
    expect(keys.send("keydown", "KeyW", field).prevented).toBe(false);
    expect(keys.send("keydown", "KeyA", { isContentEditable: true }).prevented).toBe(false);
    expect(input.poll().values.accelerate).toBe(0);
    // Outside the field the same key drives, and the page doesn't get it.
    expect(keys.send("keydown", "KeyW").prevented).toBe(true);
    expect(input.poll().values.accelerate).toBe(1);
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

  it("uses the original's PS2 buttons on the standard mapping", () => {
    const input = new InputManager(new FakeKeys(), () => [state]);
    // R2, R1, L2, square, d-pad right, cross.
    let state = pad("DualShock 054c", [7, 5, 6, 2, 15, 0]);
    const f = input.poll();
    for (const a of ["accelerate", "brake", "boost", "shuntLeft", "strafeRight", "spin"] as const) {
      expect(f.held.has(a), a).toBe(true);
    }
    expect(f.held.has("strafeLeft")).toBe(false);
    state = pad("DualShock 054c", [8, 9, 11, 3, 4]);
    const g = input.poll();
    for (const a of ["camera", "pause", "jumpJack", "handBrake", "lifeSupport"] as const) {
      expect(g.pressed.has(a), a).toBe(true);
    }
  });

  it("applies the original's stick dead zones without rescaling", () => {
    let axes = [0.24, 0, 0, 0];
    const input = new InputManager(new FakeKeys(), () => [pad("pad", [], axes)]);
    expect(input.poll().steer).toBe(0);
    axes = [-0.3, 0, 0, 0];
    expect(input.poll().steer).toBeCloseTo(-0.3); // not stretched to start at 0
    // The right stick needs half its travel.
    axes = [0, 0, 0.45, -0.45];
    let f = input.poll();
    expect(f.held.has("jackRight")).toBe(false);
    expect(f.held.has("jackForward")).toBe(false);
    axes = [0, 0, 0.6, -0.6];
    f = input.poll();
    expect(f.held.has("jackRight")).toBe(true);
    expect(f.held.has("jackForward")).toBe(true);
    expect(f.held.has("jackLeft")).toBe(false);
    expect(f.held.has("jackBack")).toBe(false);
  });

  it("ignores trigger drift below a tenth, and presses once", () => {
    let value = 0.05;
    const trigger = (): GamepadSnapshot => {
      const p = pad("pad");
      return { ...p, buttons: p.buttons.map((b, i) => (i === 7 ? { value, pressed: false } : b)) };
    };
    const input = new InputManager(new FakeKeys(), () => [trigger()]);
    let f = input.poll();
    expect(f.held.has("accelerate")).toBe(false);
    value = 0.15;
    f = input.poll();
    expect(f.held.has("accelerate")).toBe(true);
    expect(f.pressed.has("accelerate")).toBe(true);
    value = 1;
    f = input.poll();
    expect(f.pressed.has("accelerate")).toBe(false);
    value = 0.05;
    expect(input.poll().held.has("accelerate")).toBe(false);
  });

  it("skips the default bindings on a non-standard pad's pedal axes", () => {
    const keys = new FakeKeys();
    // A wheel: axis 0 is the wheel, the pedals rest at ±1 on the other axes.
    let axes = [0, 1, -1, 1];
    const wheel = (): GamepadSnapshot => ({ ...pad("G923 Racing Wheel"), mapping: "", axes });
    const input = new InputManager(keys, () => [wheel()]);
    keys.send("keydown", "KeyW");
    let f = input.poll();
    expect(f.held.has("accelerate")).toBe(true);
    for (const a of ["jackForward", "jackBack", "jackLeft", "jackRight"] as const) {
      expect(f.held.has(a)).toBe(false);
    }
    // The wheel still steers on axis 0.
    axes = [-0.5, 1, -1, 1];
    expect(input.poll().steer).toBeCloseTo(-0.5);
    // A binding the player made on another axis applies.
    input.bindings.gamepad.jackForward = [
      { device: "axis", index: 3, direction: 1, deadZone: 0.5 },
    ];
    expect(input.poll().held.has("jackForward")).toBe(true);
  });

  it("follows the pad the player last used, not a device that only registers as one", () => {
    // An LED controller listed first, its axes resting off centre, then a pad without the
    // standard mapping.
    const led: GamepadSnapshot = { ...pad("LED Controller"), mapping: "", axes: [-1, -1] };
    let real: GamepadSnapshot = { ...pad("Wireless Controller 054c"), mapping: "" };
    const input = new InputManager(new FakeKeys(), () => [led, real]);
    expect(input.poll().values.accelerate).toBe(0);
    real = { ...pad("Wireless Controller 054c", [7]), mapping: "" };
    let f = input.poll();
    expect(f.values.accelerate).toBe(1);
    expect(f.padId).toBe("Wireless Controller 054c");
    // Released, it stays the active pad.
    real = { ...pad("Wireless Controller 054c", [], [0.8, 0, 0, 0]), mapping: "" };
    f = input.poll();
    expect(f.steer).toBeCloseTo(0.8);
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
