// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The human driver (`SRHumanDriver`, per-tick update `0x0042cf40`;
 * docs/executable/player-input.md): turns the player's actions into the driver's inputs, the same
 * fields the AI's arbitrator writes (`ai/arbitrator.ts`). Throttle, steering, strafe, the boost
 * request and the car-fu fields reach the handling (docs/executable/boost-and-car-fu.md); the hand
 * brake has no reader, in the original or here.
 */

import type { DriverControls } from "./vehicle.ts";

/**
 * The player's actions on one tick, as the original's action map delivers them (action numbers
 * in brackets). "Held" is past the input's threshold; "pressed" is held now and not on the tick
 * before.
 */
export interface PlayerActions {
  /** `SR_ACCEL` [0, 1] held. */
  accelerate: boolean;
  /** `SR_BRAKE` [10, 11] held. */
  brake: boolean;
  /** `SR_STEER_ANALOG` [12, 13]: −1 (left) to 1 (right), the stick's value past its dead zone. */
  steer: number;
  /** `SR_STEER_LEFT_DIG` [14] held (the d-pad on the PS2): strafe left. */
  strafeLeft: boolean;
  /** `SR_STEER_RIGHT_DIG` [15] held: strafe right. */
  strafeRight: boolean;
  /** `SR_STRAFE_LEFT` [16] pressed (square on the PS2): a shunt to the left. */
  shuntLeft: boolean;
  /** `SR_STRAFE_RIGHT` [17] pressed (circle): a shunt to the right. */
  shuntRight: boolean;
  /** `SR_SPIN` [18] held (cross). */
  spinHeld: boolean;
  /** `SR_SPIN` pressed. */
  spinPressed: boolean;
  /** `SR_HAND_BRAKE` [19] value, 0..1 (triangle's pressure). */
  handBrake: number;
  /** `SR_HAND_BRAKE_ALT` [20] held (no button on the PS2). */
  handBrakeAlt: boolean;
  /** `SR_BOOST` [21, 22] pressed (L2). */
  boost: boolean;
  /** `SR_JACKDIR_FWD` [2, 3]: the right stick pushed forward past its dead zone. */
  jackForward: boolean;
  /** `SR_JACKDIR_BCK` [4, 5]: the right stick pulled back. */
  jackBack: boolean;
  /** `SR_JACKDIR_LFT` [6, 7]: the right stick pushed left. */
  jackLeft: boolean;
  /** `SR_JACKDIR_RGT` [8, 9]: the right stick pushed right. */
  jackRight: boolean;
  /** `SR_JUMP_JACK` [26, 27] pressed (R3). */
  jumpJack: boolean;
  /** `SR_LIFESUPPORT` [24] pressed (L1). */
  lifeSupport: boolean;
  /** `SR_ROLLVEHICLE` [25] held: on the PS2 it's the steering stick past its dead zone. */
  roll: boolean;
}

/**
 * One frame of the input layer, as far as the driver cares: the shape of the engine's
 * `InputFrame` (declared here so `game` doesn't depend on `engine`). `held` is past the held
 * threshold, `pressed` is held now and not on the frame before.
 */
export interface ActionFrame {
  held: ReadonlySet<string>;
  pressed: ReadonlySet<string>;
  values: { readonly handBrake: number };
  /** −1 (left) to 1 (right). */
  steer: number;
}

/**
 * The frame's actions in the original's terms: each action is held or pressed as
 * `0x0042cf40` tests it. The roll action reads the steering, as the PS2 map binds both to the left
 * stick's X; there is no button for the alternative hand brake.
 */
export function playerActions(frame: ActionFrame): PlayerActions {
  const { held, pressed, values } = frame;
  return {
    accelerate: held.has("accelerate"),
    brake: held.has("brake"),
    steer: frame.steer,
    strafeLeft: held.has("strafeLeft"),
    strafeRight: held.has("strafeRight"),
    shuntLeft: pressed.has("shuntLeft"),
    shuntRight: pressed.has("shuntRight"),
    spinHeld: held.has("spin"),
    spinPressed: pressed.has("spin"),
    handBrake: values.handBrake,
    handBrakeAlt: false,
    boost: pressed.has("boost"),
    jackForward: held.has("jackForward"),
    jackBack: held.has("jackBack"),
    jackLeft: held.has("jackLeft"),
    jackRight: held.has("jackRight"),
    jumpJack: pressed.has("jumpJack"),
    lifeSupport: pressed.has("lifeSupport"),
    roll: frame.steer !== 0,
  };
}

export const NO_ACTIONS: Readonly<PlayerActions> = {
  accelerate: false,
  brake: false,
  steer: 0,
  strafeLeft: false,
  strafeRight: false,
  shuntLeft: false,
  shuntRight: false,
  spinHeld: false,
  spinPressed: false,
  handBrake: 0,
  handBrakeAlt: false,
  boost: false,
  jackForward: false,
  jackBack: false,
  jackLeft: false,
  jackRight: false,
  jumpJack: false,
  lifeSupport: false,
  roll: false,
};

/** The driver's state, as far as `0x0042cf40` cares. */
export interface HumanDriverContext {
  /**
   * The driver's controls bit (`+0x4b0` bit `0x80`), set in driver states 1 (held before the
   * start) and 2 (racing) by `0x004b9630`. Without it every input is 0 but the roll bit.
   */
  enabled: boolean;
  /** Driver state 1, held before the start: no boost request. */
  beforeStart?: boolean;
  /** The mirror flag (a global, `0x005ed460` → `+0x30` → `+0x148`): mirrored tracks. */
  mirror?: boolean;
  /** The driver object's own `+0x1c` (not traced who sets it): full throttle, no hand brake. */
  forceThrottle?: boolean;
  /**
   * Driver state 4, destroyed (out of health, about to be wrecked): life support is read even
   * without the controls bit.
   */
  stateFour?: boolean;
}

/**
 * The jack-jump command (`+0x450`), as the AI's debug strings name its values
 * (docs/executable/ai.md#controls).
 */
export const JACK = { none: 0, front: 1, back: 2, left: 3, right: 4, all: 5 } as const;

/** The driver's inputs from the human driver (`car+0x750`, written by `0x0042cf40`). */
export interface HumanDriverInputs {
  /** `+0x440`: 1, −1 or 0. */
  throttle: number;
  /** `+0x444`: −1..1, positive turns left. */
  steering: number;
  /** `+0x448`: −1..1, positive pushes left; read only while sliding. */
  strafe: number;
  /** `+0x44c`: 0..1 (no reader found). */
  handBrake: number;
  /** `+0x450`: a `JACK` value. */
  jack: number;
  /** `+0x49c`: shunt (side bash), 1 left, −1 right, on the press only. */
  shunt: number;
  /** `+0x4a4`: 180 spin, on the press only; ±1 towards the steering's side (right when centred). */
  spin: number;
  /** `+0x4a8`: the same direction while the spin button is held. */
  spinHeld: number;
  /** `+0x4b1` bit `0x08`: a boost is asked for on this tick. */
  boost: boolean;
  /** `+0x4b1` bit `0x40`: the boost press again, which starts a torpedo in the air. */
  torpedo: boolean;
  /** `+0x4b1` bit `0x10`: life support pressed. */
  lifeSupport: boolean;
  /** `+0x4b1` bit `0x20`: roll held (stronger self-righting, `0x004dd3e0`). */
  roll: boolean;
}

/**
 * One tick of `0x0042cf40`. The right stick's jack directions are tested in the original's order
 * (forward, back, right, left, then the jump-jack press), and while one is active the throttle,
 * the steering and the d-pad strafe stay 0 on that tick.
 */
export function humanDriverInputs(a: PlayerActions, ctx: HumanDriverContext): HumanDriverInputs {
  const out: HumanDriverInputs = {
    throttle: 0,
    steering: 0,
    strafe: 0,
    handBrake: 0,
    jack: JACK.none,
    shunt: 0,
    spin: 0,
    spinHeld: 0,
    boost: false,
    torpedo: false,
    lifeSupport: false,
    roll: a.roll,
  };
  if (ctx.enabled) {
    const mirror = ctx.mirror ?? false;
    let jack: number = JACK.none;
    if (a.jackForward) jack = JACK.back;
    else if (a.jackBack) jack = JACK.front;
    else if (a.jackRight) jack = mirror ? JACK.right : JACK.left;
    else if (a.jackLeft) jack = mirror ? JACK.left : JACK.right;
    else if (a.jumpJack) jack = JACK.all;
    out.jack = jack;

    let strafe = 0;
    if (jack === JACK.none) {
      out.throttle = a.accelerate ? 1 : a.brake ? -1 : 0;
      out.steering = clamp1(-a.steer);
      if (a.strafeLeft) strafe = 1;
      if (a.strafeRight) strafe -= 1;
    }
    // The code also adds the jack directions' held tests to the strafe (+1 left, −1 right); the
    // test ignores the sign, and on the PS2 both read the right stick's X, so they cancel.
    out.strafe = strafe;

    let shunt = 0;
    if (a.shuntLeft) shunt = 1;
    if (a.shuntRight) shunt = -1;
    out.shunt = shunt;

    out.handBrake = ctx.forceThrottle ? 0 : a.handBrakeAlt ? 1 : clamp01(a.handBrake);
    if (ctx.forceThrottle) out.throttle = 1;

    const side = a.steer >= 0 ? -1 : 1;
    out.spin = a.spinPressed ? side : 0;
    out.spinHeld = a.spinHeld ? side : 0;

    out.torpedo = a.boost;
    out.boost = a.boost && !(ctx.beforeStart ?? false);

    if (mirror) {
      // −0 + 0 keeps the fields at a plain 0 when they're 0.
      out.steering = -out.steering + 0;
      out.strafe = -out.strafe + 0;
      out.shunt = -out.shunt + 0;
      out.spin = -out.spin + 0;
      out.spinHeld = -out.spinHeld + 0;
    }
  }
  if (ctx.enabled || ctx.stateFour) out.lifeSupport = a.lifeSupport;
  return out;
}

/** The handling's share of the inputs, in the AI's format. */
export function humanDriverControls(i: HumanDriverInputs): DriverControls {
  return {
    driver: true,
    throttle: i.throttle,
    steering: i.steering,
    strafe: i.strafe,
    boost: i.boost,
    // The human driver never sets the forced-slide bit (`0x80`); only the AI does.
    slide: false,
    // The 360 spin and the hyperspin are never asked for: the player's hyperspin is a spin with
    // a boost press (`0x004d7f20`). The hand brake has no reader.
    carfu: {
      jack: i.jack,
      shunt: i.shunt,
      spin: i.spin,
      spinHeld: i.spinHeld,
      torpedo: i.torpedo,
      lifeSupport: i.lifeSupport,
      roll: i.roll,
    },
  };
}

/**
 * Bridges rendered frames and physics ticks: the frame's actions are given once per frame, and
 * each tick reads them. A press is seen by the first tick after it and by no other, as the
 * original's once-per-tick edge test would see it; a press in a frame without a tick waits for
 * the next tick.
 */
export class HumanDriver {
  private actions: PlayerActions = { ...NO_ACTIONS };
  private presses = noPresses();
  /** The latest tick's inputs, for the HUD and debugging. */
  inputs: HumanDriverInputs | null = null;

  /** This frame's actions. Presses add to the ones no tick has read yet. */
  setActions(a: PlayerActions): void {
    this.actions = { ...a, ...noPresses() };
    for (const k of PRESS_KEYS) this.presses[k] ||= a[k];
  }

  /** One tick: the held actions with the pending presses, which are then used up. */
  tick(ctx: HumanDriverContext): HumanDriverInputs {
    const a: PlayerActions = { ...this.actions, ...this.presses };
    this.presses = noPresses();
    this.inputs = humanDriverInputs(a, ctx);
    return this.inputs;
  }
}

/** The actions that are presses, not held states. */
const PRESS_KEYS = [
  "shuntLeft",
  "shuntRight",
  "spinPressed",
  "boost",
  "jumpJack",
  "lifeSupport",
] as const;
type Presses = Record<(typeof PRESS_KEYS)[number], boolean>;

function noPresses(): Presses {
  return Object.fromEntries(PRESS_KEYS.map((k) => [k, false])) as Presses;
}

function clamp1(v: number): number {
  return Math.max(-1, Math.min(1, v));
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}
