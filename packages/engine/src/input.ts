// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Input layer: keyboard and gamepads (W3C Gamepad API, "standard" mapping) mapped to game actions,
 * with controller-family detection for button prompts and rebindable, serializable bindings.
 *
 * The actions and the gamepad defaults follow the original's PS2 action map and pad layer
 * (docs/executable/player-input.md): the same buttons, a dead zone of a quarter of the travel on
 * the left stick and half on the right, and no rescaling past the dead zone. The keyboard
 * defaults are ours (the PS2 game has no keyboard).
 */

export const ACTIONS = [
  "accelerate",
  "brake",
  "steerLeft",
  "steerRight",
  "strafeLeft",
  "strafeRight",
  "boost",
  "shuntLeft",
  "shuntRight",
  "spin",
  "handBrake",
  "jackForward",
  "jackBack",
  "jackLeft",
  "jackRight",
  "jumpJack",
  "lifeSupport",
  "camera",
  "reset",
  "pause",
] as const;
export type Action = (typeof ACTIONS)[number];

/** Which kind of device the player is using; decides the button glyphs. */
export type ControllerFamily = "keyboard" | "xbox" | "playstation" | "switch" | "generic";

export type Binding =
  | { device: "key"; code: string }
  | { device: "button"; index: number }
  /** `deadZone` defaults to `axisDeadZone(index)`. */
  | { device: "axis"; index: number; direction: 1 | -1; deadZone?: number };

export interface Bindings {
  keyboard: Record<Action, Binding[]>;
  gamepad: Record<Action, Binding[]>;
}

const key = (code: string): Binding => ({ device: "key", code });
const button = (index: number): Binding => ({ device: "button", index });
const axis = (index: number, direction: 1 | -1): Binding => ({ device: "axis", index, direction });

/** Standard-mapping button numbers, by their PlayStation names. */
export const PAD = {
  cross: 0,
  circle: 1,
  square: 2,
  triangle: 3,
  l1: 4,
  r1: 5,
  l2: 6,
  r2: 7,
  select: 8,
  start: 9,
  l3: 10,
  r3: 11,
  up: 12,
  down: 13,
  left: 14,
  right: 15,
} as const;

/** Standard-mapping axes: left stick X/Y, right stick X/Y (−1 is left or up). */
export const AXIS = { leftX: 0, leftY: 1, rightX: 2, rightY: 3 } as const;

/**
 * The original's stick dead zones, as fractions of full travel. Its pad layer (`0x00157340`)
 * scales each stick axis to ±4000 and zeroes a value smaller in size than the input's threshold:
 * 1000 by default and 2000 for the right stick's two axes (both set in `0x003d61d0`).
 */
export const LEFT_STICK_DEAD_ZONE = 1000 / 4000;
export const RIGHT_STICK_DEAD_ZONE = 2000 / 4000;
/**
 * An action counts as held above this value (ours). The original's threshold for buttons is 1 on
 * its 0–4000 scale (`0x003d61d0`), but its buttons read 0 or 4000 unless pressure mode is on
 * (not traced), while a browser's analog triggers can rest or drift a little above 0. A tenth of
 * the travel keeps that drift from holding the throttle or pressing boost; sticks are 0 below
 * their dead zones anyway, and keys are 0 or 1.
 */
export const HELD_THRESHOLD = 0.1;

/**
 * Whether a binding is used on a pad. On a pad without the standard mapping (a steering wheel, an
 * unmapped pad) the axis numbers mean something else, and axes past the first are often pedals or
 * triggers resting at ±1: the default bindings on those axes would hold the jack jumps on every
 * frame, which zeroes the throttle and the steering. So there only the default axis bindings on
 * axis 0 (steering, the wheel's or the stick's) are used, unless the player rebound the action
 * (ours). A rebinding identical to the default counts as the default.
 */
export function bindingApplies(
  pad: GamepadSnapshot,
  action: Action,
  b: Binding,
  bindings: Bindings["gamepad"],
): boolean {
  if (pad.mapping === "standard" || b.device !== "axis" || b.index === 0) return true;
  return !sameBindings(bindings[action], defaultBindings().gamepad[action]);
}

function sameBindings(a: readonly Binding[], b: readonly Binding[]): boolean {
  return a.length === b.length && a.every((x, i) => JSON.stringify(x) === JSON.stringify(b[i]));
}

/** The original's dead zone for a standard-mapping axis (the left stick's for other axes). */
export function axisDeadZone(index: number): number {
  return index === AXIS.rightX || index === AXIS.rightY
    ? RIGHT_STICK_DEAD_ZONE
    : LEFT_STICK_DEAD_ZONE;
}

/**
 * Default bindings. The gamepad's are the original's PS2 action map
 * (`resourcesets/sr_default_action_map_ps2.xds`) on the standard mapping, plus reset on the
 * d-pad's down (ours: the original has no reset button, and the d-pad's up and down do nothing in
 * a race). The keyboard's are ours; the car-fu actions get no key until the handling has car-fu.
 */
export function defaultBindings(): Bindings {
  return {
    // Ours (the original has no keyboard map), laid out like the pad: the left hand drives on
    // W A S D as the left stick does, and the right hand's arrows are the jack jumps, as the right
    // stick is. No Ctrl: Ctrl+W, with W held, closes the browser's tab.
    keyboard: {
      accelerate: [key("KeyW")],
      brake: [key("KeyS")],
      steerLeft: [key("KeyA")],
      steerRight: [key("KeyD")],
      strafeLeft: [key("KeyQ")],
      strafeRight: [key("KeyE")],
      boost: [key("Space")],
      shuntLeft: [key("KeyZ")],
      shuntRight: [key("KeyX")],
      spin: [key("KeyF")],
      handBrake: [key("Slash")],
      jackForward: [key("ArrowUp")],
      jackBack: [key("ArrowDown")],
      jackLeft: [key("ArrowLeft")],
      jackRight: [key("ArrowRight")],
      jumpJack: [key("ShiftRight")],
      lifeSupport: [key("ShiftLeft")],
      camera: [key("KeyC")],
      reset: [key("KeyR")],
      pause: [key("Escape")],
    },
    gamepad: {
      accelerate: [button(PAD.r2)],
      brake: [button(PAD.r1)],
      steerLeft: [axis(AXIS.leftX, -1)],
      steerRight: [axis(AXIS.leftX, 1)],
      strafeLeft: [button(PAD.left)],
      strafeRight: [button(PAD.right)],
      boost: [button(PAD.l2)],
      shuntLeft: [button(PAD.square)],
      shuntRight: [button(PAD.circle)],
      spin: [button(PAD.cross)],
      handBrake: [button(PAD.triangle)],
      jackForward: [axis(AXIS.rightY, -1)],
      jackBack: [axis(AXIS.rightY, 1)],
      jackLeft: [axis(AXIS.rightX, -1)],
      jackRight: [axis(AXIS.rightX, 1)],
      jumpJack: [button(PAD.r3)],
      lifeSupport: [button(PAD.l1)],
      camera: [button(PAD.select)],
      reset: [button(PAD.down)],
      pause: [button(PAD.start)],
    },
  };
}

/**
 * Saved bindings laid over the defaults action by action, so actions added since they were saved
 * get their defaults. Anything that isn't a list is ignored.
 */
export function mergeBindings(saved: unknown): Bindings {
  const out = defaultBindings();
  if (!saved || typeof saved !== "object") return out;
  for (const device of ["keyboard", "gamepad"] as const) {
    const d: unknown = (saved as Record<string, unknown>)[device];
    if (!d || typeof d !== "object") continue;
    for (const a of ACTIONS) {
      const list: unknown = (d as Record<string, unknown>)[a];
      if (Array.isArray(list)) out[device][a] = list as Binding[];
    }
  }
  return out;
}

/**
 * Keyboard bindings saved before every action had a default key: each action left with none
 * gets its default keys that no other action uses there. For loading older saves only; in newer
 * ones an empty action is the player's choice.
 */
export function fillUnboundKeys(bindings: Bindings): Bindings {
  const defaults = defaultBindings().keyboard;
  const keyboard = { ...bindings.keyboard };
  const used = new Set(
    ACTIONS.flatMap((a) => keyboard[a]).flatMap((b) => (b.device === "key" ? [b.code] : [])),
  );
  for (const a of ACTIONS) {
    if (keyboard[a].length) continue;
    keyboard[a] = defaults[a].filter((b) => b.device !== "key" || !used.has(b.code));
    for (const b of keyboard[a]) if (b.device === "key") used.add(b.code);
  }
  return { ...bindings, keyboard };
}

/** Guesses the controller family from a `Gamepad.id` string (vendor ID or product name). */
export function detectFamily(id: string): ControllerFamily {
  const s = id.toLowerCase();
  if (/045e|xbox|xinput|microsoft/.test(s)) return "xbox";
  if (/054c|playstation|dualshock|dualsense|sony|wireless controller/.test(s)) return "playstation";
  if (/057e|nintendo|pro controller|joy-con|switch/.test(s)) return "switch";
  return "generic";
}

/** Minimal view of a gamepad, so the mapping logic is testable without a browser. */
export interface GamepadSnapshot {
  id: string;
  mapping: string;
  buttons: readonly { value: number; pressed: boolean }[];
  axes: readonly number[];
}

/**
 * Value (0..1) of one binding on a gamepad. A stick's value below its dead zone is 0, and above
 * it is the stick's own value, not rescaled (the original's pad layer, `0x00157340`): the
 * steering jumps from 0 to a quarter at the dead zone's edge.
 */
export function gamepadValue(pad: GamepadSnapshot, b: Binding): number {
  if (b.device === "button") {
    const btn = pad.buttons[b.index];
    return btn ? Math.max(btn.value, btn.pressed ? 1 : 0) : 0;
  }
  if (b.device === "axis") {
    const v = Math.min(1, (pad.axes[b.index] ?? 0) * b.direction);
    return v < (b.deadZone ?? axisDeadZone(b.index)) ? 0 : v;
  }
  return 0;
}

export interface InputFrame {
  /** Current value of every action, 0..1. */
  values: Record<Action, number>;
  /** Actions held this frame (value above `HELD_THRESHOLD`). */
  held: Set<Action>;
  /** Actions that went from released to held this frame. */
  pressed: Set<Action>;
  /** Steering in −1 (left) .. 1 (right): the stick's value past its dead zone, or ±1 from keys. */
  steer: number;
  /** The device family that most recently produced input. */
  family: ControllerFamily;
  /** `Gamepad.id` of the active pad, if any. */
  padId: string | undefined;
}

/** An axis this far from where it rested counts as the player using that pad (ours). */
const PAD_USE_TRAVEL = 0.5;
/** A pad input above this switches the prompts to that pad (ours). */
const PAD_ACTIVE_THRESHOLD = 0.2;

function emptyValues(): Record<Action, number> {
  return Object.fromEntries(ACTIONS.map((a) => [a, 0])) as Record<Action, number>;
}

/** Whether the key went to a text field (an input, a text area or editable text). */
function typing(e: KeyboardEvent): boolean {
  const target = e.target as { tagName?: string; isContentEditable?: boolean } | null;
  return (
    target?.tagName === "INPUT" ||
    target?.tagName === "TEXTAREA" ||
    target?.isContentEditable === true
  );
}

/** Event source for keyboard input (a `Window` in the browser). */
export interface KeyEventTarget {
  addEventListener(type: "keydown" | "keyup" | "blur", fn: (e: KeyboardEvent) => void): void;
  removeEventListener(type: "keydown" | "keyup" | "blur", fn: (e: KeyboardEvent) => void): void;
}

/**
 * Polls keyboard and gamepads once per frame. Construct it with `window` and
 * `() => navigator.getGamepads()` in the browser.
 */
export class InputManager {
  bindings: Bindings;
  private readonly held = new Set<string>();
  private previous = emptyValues();
  private family: ControllerFamily = "keyboard";
  private padId: string | undefined;
  private capture: { resolve: (b: Binding) => void; device: "keyboard" | "gamepad" } | undefined;
  private captureBaseline: GamepadSnapshot | undefined;
  /** Each pad's axes when first seen, and the pad used last (`activePad`). */
  private readonly padRest: Record<string, number[]> = {};
  private lastPadId: string | undefined;

  constructor(
    private readonly target: KeyEventTarget,
    private readonly gamepads: () => readonly (GamepadSnapshot | null)[] = () => [],
    bindings: Bindings = defaultBindings(),
  ) {
    this.bindings = bindings;
    target.addEventListener("keydown", this.onKeyDown);
    target.addEventListener("keyup", this.onKeyUp);
    target.addEventListener("blur", this.onBlur);
  }

  dispose(): void {
    this.target.removeEventListener("keydown", this.onKeyDown);
    this.target.removeEventListener("keyup", this.onKeyUp);
    this.target.removeEventListener("blur", this.onBlur);
  }

  private readonly onKeyDown = (e: KeyboardEvent) => {
    if (this.capture?.device === "keyboard") {
      e.preventDefault();
      this.finishCapture(key(e.code));
      return;
    }
    // A key typed into a text field is the field's, not the car's (ours).
    if (typing(e)) return;
    if (this.isBound(e.code)) e.preventDefault();
    this.held.add(e.code);
    this.family = "keyboard";
  };
  private readonly onKeyUp = (e: KeyboardEvent) => this.held.delete(e.code);
  private readonly onBlur = () => this.held.clear();

  private isBound(code: string): boolean {
    return ACTIONS.some((a) =>
      this.bindings.keyboard[a].some((b) => b.device === "key" && b.code === code),
    );
  }

  /**
   * The pad the player last used (a button pressed or an axis moved from where it first rested),
   * else the first with the standard mapping, else the first (ours). Other devices can register
   * as gamepads (LED controllers, wheels' pedal units); they never move, so they never take over.
   */
  private activePad(): GamepadSnapshot | undefined {
    const pads = this.gamepads().filter((p): p is GamepadSnapshot => p !== null);
    for (const p of pads) {
      const rest = (this.padRest[p.id] ??= [...p.axes]);
      const used =
        p.buttons.some((b) => b.pressed) ||
        p.axes.some((v, i) => Math.abs(v - (rest[i] ?? 0)) > PAD_USE_TRAVEL);
      if (used) this.lastPadId = p.id;
    }
    return (
      pads.find((p) => p.id === this.lastPadId) ??
      pads.find((p) => p.mapping === "standard") ??
      pads[0]
    );
  }

  /** Reads all devices; call once per rendered frame. */
  poll(): InputFrame {
    const pad = this.activePad();
    if (this.capture?.device === "gamepad" && pad) this.pollCapture(pad);

    const values = emptyValues();
    let padActive = false;
    for (const a of ACTIONS) {
      let v = 0;
      for (const b of this.bindings.keyboard[a]) {
        if (b.device === "key" && this.held.has(b.code)) v = 1;
      }
      if (pad) {
        for (const b of this.bindings.gamepad[a]) {
          if (!bindingApplies(pad, a, b, this.bindings.gamepad)) continue;
          const pv = gamepadValue(pad, b);
          if (pv > PAD_ACTIVE_THRESHOLD) padActive = true;
          v = Math.max(v, pv);
        }
      }
      values[a] = v;
    }
    if (pad && padActive) {
      this.family = detectFamily(pad.id);
      this.padId = pad.id;
    }
    if (this.capture) values.pause = 0; // don't toggle menus while rebinding
    const held = new Set<Action>(ACTIONS.filter((a) => values[a] > HELD_THRESHOLD));
    const pressed = new Set<Action>([...held].filter((a) => this.previous[a] <= HELD_THRESHOLD));
    this.previous = values;
    return {
      values,
      held,
      pressed,
      steer: values.steerRight - values.steerLeft,
      family: this.family,
      padId: this.padId,
    };
  }

  /**
   * Waits for the next key (device `keyboard`) or gamepad button/stick movement (`gamepad`) and
   * binds it to `action`, replacing that action's bindings on the device.
   */
  rebind(action: Action, device: "keyboard" | "gamepad"): Promise<Binding> {
    this.capture?.resolve({ device: "key", code: "" });
    this.captureBaseline = undefined;
    return new Promise<Binding>((resolve) => {
      this.capture = {
        device,
        resolve: (b) => {
          if (b.device !== "key" || b.code !== "") this.bindings[device][action] = [b];
          resolve(b);
        },
      };
    });
  }

  /** Cancels a pending `rebind`. */
  cancelRebind(): void {
    if (this.capture) this.finishCapture({ device: "key", code: "" });
  }

  get rebinding(): boolean {
    return this.capture !== undefined;
  }

  private finishCapture(b: Binding): void {
    const c = this.capture;
    this.capture = undefined;
    this.captureBaseline = undefined;
    c?.resolve(b);
  }

  private pollCapture(pad: GamepadSnapshot): void {
    // Compare against the state when capture started, so a held button doesn't bind instantly.
    const base = (this.captureBaseline ??= {
      id: pad.id,
      mapping: pad.mapping,
      buttons: pad.buttons.map((b) => ({ value: b.value, pressed: b.pressed })),
      axes: [...pad.axes],
    });
    for (let i = 0; i < pad.buttons.length; i++) {
      if (pad.buttons[i]!.pressed && !base.buttons[i]?.pressed)
        return this.finishCapture(button(i));
    }
    for (let i = 0; i < pad.axes.length; i++) {
      const v = pad.axes[i]!;
      if (Math.abs(v) > 0.6 && Math.abs(base.axes[i] ?? 0) < 0.3) {
        return this.finishCapture(axis(i, v > 0 ? 1 : -1));
      }
    }
  }
}
