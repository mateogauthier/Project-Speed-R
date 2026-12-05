// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Input layer: keyboard and gamepads (W3C Gamepad API, "standard" mapping) mapped to game actions,
 * with controller-family detection for button prompts and rebindable, serializable bindings.
 */

export const ACTIONS = [
  "accelerate",
  "brake",
  "steerLeft",
  "steerRight",
  "boost",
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
  | { device: "axis"; index: number; direction: 1 | -1 };

export interface Bindings {
  keyboard: Record<Action, Binding[]>;
  gamepad: Record<Action, Binding[]>;
}

const key = (code: string): Binding => ({ device: "key", code });
const button = (index: number): Binding => ({ device: "button", index });
const axis = (index: number, direction: 1 | -1): Binding => ({ device: "axis", index, direction });

/** Default bindings. Gamepad indices follow the standard mapping (0 = bottom face button). */
export function defaultBindings(): Bindings {
  return {
    keyboard: {
      accelerate: [key("KeyW"), key("ArrowUp")],
      brake: [key("KeyS"), key("ArrowDown")],
      steerLeft: [key("KeyA"), key("ArrowLeft")],
      steerRight: [key("KeyD"), key("ArrowRight")],
      boost: [key("Space")],
      camera: [key("KeyC")],
      reset: [key("KeyR")],
      pause: [key("Escape")],
    },
    gamepad: {
      accelerate: [button(7), button(0)],
      brake: [button(6), button(2)],
      steerLeft: [axis(0, -1), button(14)],
      steerRight: [axis(0, 1), button(15)],
      boost: [button(5), button(1)],
      camera: [button(3)],
      reset: [button(8)],
      pause: [button(9)],
    },
  };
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

export const STICK_DEADZONE = 0.18;

/** Value (0..1) of one binding on a gamepad. */
export function gamepadValue(pad: GamepadSnapshot, b: Binding): number {
  if (b.device === "button") {
    const btn = pad.buttons[b.index];
    return btn ? Math.max(btn.value, btn.pressed ? 1 : 0) : 0;
  }
  if (b.device === "axis") {
    const v = (pad.axes[b.index] ?? 0) * b.direction;
    return v <= STICK_DEADZONE ? 0 : (v - STICK_DEADZONE) / (1 - STICK_DEADZONE);
  }
  return 0;
}

export interface InputFrame {
  /** Current value of every action, 0..1. */
  values: Record<Action, number>;
  /** Actions that went from released to pressed this frame. */
  pressed: Set<Action>;
  /** Steering in −1 (left) .. 1 (right). */
  steer: number;
  /** The device family that most recently produced input. */
  family: ControllerFamily;
  /** `Gamepad.id` of the active pad, if any. */
  padId: string | undefined;
}

const PRESS_THRESHOLD = 0.5;

function emptyValues(): Record<Action, number> {
  return Object.fromEntries(ACTIONS.map((a) => [a, 0])) as Record<Action, number>;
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

  /** The first connected pad with the standard mapping (or any pad, failing that). */
  private activePad(): GamepadSnapshot | undefined {
    const pads = this.gamepads().filter((p): p is GamepadSnapshot => p !== null);
    return pads.find((p) => p.mapping === "standard") ?? pads[0];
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
          const pv = gamepadValue(pad, b);
          if (pv > 0.2) padActive = true;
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
    const pressed = new Set<Action>(
      ACTIONS.filter((a) => values[a] >= PRESS_THRESHOLD && this.previous[a] < PRESS_THRESHOLD),
    );
    this.previous = values;
    return {
      values,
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
