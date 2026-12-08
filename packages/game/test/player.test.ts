// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import {
  HumanDriver,
  humanDriverControls,
  humanDriverInputs,
  JACK,
  NO_ACTIONS,
  playerActions,
  type PlayerActions,
} from "../src/index.ts";

const act = (a: Partial<PlayerActions>): PlayerActions => ({ ...NO_ACTIONS, ...a });
const ON = { enabled: true };

describe("humanDriverInputs (0x0042cf40)", () => {
  it("gives all-or-nothing throttle, accelerate before brake", () => {
    expect(humanDriverInputs(act({ accelerate: true }), ON).throttle).toBe(1);
    expect(humanDriverInputs(act({ brake: true }), ON).throttle).toBe(-1);
    expect(humanDriverInputs(act({ accelerate: true, brake: true }), ON).throttle).toBe(1);
    expect(humanDriverInputs(act({}), ON).throttle).toBe(0);
  });

  it("passes the stick's value through as steering, positive to the left", () => {
    expect(humanDriverInputs(act({ steer: 0.4 }), ON).steering).toBeCloseTo(-0.4);
    expect(humanDriverInputs(act({ steer: -1 }), ON).steering).toBe(1);
  });

  it("strafes with the digital steering, left positive", () => {
    expect(humanDriverInputs(act({ strafeLeft: true }), ON).strafe).toBe(1);
    expect(humanDriverInputs(act({ strafeRight: true }), ON).strafe).toBe(-1);
    expect(humanDriverInputs(act({ strafeLeft: true, strafeRight: true }), ON).strafe).toBe(0);
  });

  it("picks the jack jump in the original's order and drops driving inputs meanwhile", () => {
    const driving = { accelerate: true, steer: 0.5, strafeLeft: true };
    const back = humanDriverInputs(act({ ...driving, jackForward: true, jackBack: true }), ON);
    expect(back.jack).toBe(JACK.back);
    expect([back.throttle, back.steering, back.strafe]).toEqual([0, 0, 0]);
    expect(humanDriverInputs(act({ jackBack: true }), ON).jack).toBe(JACK.front);
    expect(humanDriverInputs(act({ jackRight: true, jackLeft: true }), ON).jack).toBe(JACK.left);
    expect(humanDriverInputs(act({ jackLeft: true }), ON).jack).toBe(JACK.right);
    expect(humanDriverInputs(act({ jumpJack: true }), ON).jack).toBe(JACK.all);
    const mirrored = { enabled: true, mirror: true };
    expect(humanDriverInputs(act({ jackRight: true }), mirrored).jack).toBe(JACK.right);
    expect(humanDriverInputs(act({ jackLeft: true }), mirrored).jack).toBe(JACK.left);
  });

  it("shunts and spins on presses, the spin towards the steering's side", () => {
    expect(humanDriverInputs(act({ shuntLeft: true }), ON).shunt).toBe(1);
    expect(humanDriverInputs(act({ shuntLeft: true, shuntRight: true }), ON).shunt).toBe(-1);
    const left = humanDriverInputs(act({ spinPressed: true, spinHeld: true, steer: -0.5 }), ON);
    expect([left.spin, left.spinHeld]).toEqual([1, 1]);
    const centred = humanDriverInputs(act({ spinHeld: true }), ON);
    expect([centred.spin, centred.spinHeld]).toEqual([0, -1]);
  });

  it("asks for a boost on the press, except before the start; the torpedo bit always", () => {
    const i = humanDriverInputs(act({ boost: true }), ON);
    expect([i.boost, i.torpedo]).toEqual([true, true]);
    const held = humanDriverInputs(act({ boost: true }), { enabled: true, beforeStart: true });
    expect([held.boost, held.torpedo]).toEqual([false, true]);
  });

  it("mirrors the sideways inputs but not the throttle", () => {
    const i = humanDriverInputs(act({ accelerate: true, steer: 0.5, strafeLeft: true }), {
      enabled: true,
      mirror: true,
    });
    expect([i.throttle, i.steering, i.strafe]).toEqual([1, 0.5, -1]);
    const zero = humanDriverInputs(act({}), { enabled: true, mirror: true });
    expect(Object.is(zero.steering, -0)).toBe(false);
  });

  it("reads nothing but the roll without the controls bit", () => {
    const all = act({ accelerate: true, steer: 1, boost: true, roll: true, lifeSupport: true });
    const i = humanDriverInputs(all, { enabled: false });
    expect([i.throttle, i.steering, i.boost, i.lifeSupport, i.roll]).toEqual([
      0,
      0,
      false,
      false,
      true,
    ]);
    expect(humanDriverInputs(all, { enabled: false, stateFour: true }).lifeSupport).toBe(true);
  });

  it("forces full throttle and drops the hand brake with the force flag", () => {
    const i = humanDriverInputs(act({ handBrake: 0.7 }), { enabled: true, forceThrottle: true });
    expect([i.throttle, i.handBrake]).toEqual([1, 0]);
    expect(humanDriverInputs(act({ handBrake: 0.7 }), ON).handBrake).toBe(0.7);
    expect(humanDriverInputs(act({ handBrakeAlt: true }), ON).handBrake).toBe(1);
  });
});

describe("HumanDriver", () => {
  it("gives a press to one tick only, even with several ticks per frame", () => {
    const h = new HumanDriver();
    h.setActions(act({ boost: true, accelerate: true }));
    expect(h.tick(ON).boost).toBe(true);
    const second = h.tick(ON);
    expect(second.boost).toBe(false);
    expect(second.throttle).toBe(1);
  });

  it("keeps a press for the next tick when a frame has none", () => {
    const h = new HumanDriver();
    h.setActions(act({ shuntRight: true }));
    h.setActions(act({}));
    expect(h.tick(ON).shunt).toBe(-1);
    expect(h.tick(ON).shunt).toBe(0);
  });

  it("feeds throttle, steering, strafe, boost and the car-fu fields to the handling", () => {
    const h = new HumanDriver();
    h.setActions(
      act({ brake: true, steer: 0.25, strafeRight: true, boost: true, shuntLeft: true }),
    );
    expect(humanDriverControls(h.tick(ON))).toEqual({
      driver: true,
      throttle: -1,
      steering: -0.25,
      strafe: -1,
      boost: true,
      slide: false,
      carfu: {
        jack: JACK.none,
        shunt: 1,
        spin: 0,
        spinHeld: 0,
        torpedo: true,
        lifeSupport: false,
        roll: false,
      },
    });
  });
});

describe("playerActions", () => {
  const frame = (held: string[], pressed: string[], steer = 0, handBrake = 0) => ({
    held: new Set(held),
    pressed: new Set(pressed),
    values: { handBrake },
    steer,
  });

  it("reads held actions as held and presses as presses", () => {
    // Everything held but not pressed: the press-only actions stay off.
    const all = [
      "accelerate",
      "brake",
      "strafeLeft",
      "strafeRight",
      "shuntLeft",
      "shuntRight",
      "spin",
      "boost",
      "jackForward",
      "jackBack",
      "jackLeft",
      "jackRight",
      "jumpJack",
      "lifeSupport",
    ];
    expect(playerActions(frame(all, []))).toEqual({
      ...NO_ACTIONS,
      accelerate: true,
      brake: true,
      strafeLeft: true,
      strafeRight: true,
      spinHeld: true,
      jackForward: true,
      jackBack: true,
      jackLeft: true,
      jackRight: true,
    });
    // Pressed (and so held): the presses come through too.
    expect(playerActions(frame(all, all))).toEqual({
      ...NO_ACTIONS,
      accelerate: true,
      brake: true,
      strafeLeft: true,
      strafeRight: true,
      shuntLeft: true,
      shuntRight: true,
      spinHeld: true,
      spinPressed: true,
      boost: true,
      jackForward: true,
      jackBack: true,
      jackLeft: true,
      jackRight: true,
      jumpJack: true,
      lifeSupport: true,
    });
  });

  it("passes the steering and hand brake values, and rolls while steering", () => {
    expect(playerActions(frame([], [], -0.3, 0.4))).toEqual({
      ...NO_ACTIONS,
      steer: -0.3,
      handBrake: 0.4,
      roll: true,
    });
    expect(playerActions(frame([], [])).roll).toBe(false);
  });
});
