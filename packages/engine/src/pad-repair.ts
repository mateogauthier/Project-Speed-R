// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Repairs for pads a browser reports as "standard" with the controls in the wrong places (ours).
 *
 * Firefox on Linux, Xbox Series controller over Bluetooth (`045e-0b13-…`, 20 buttons, 8 axes):
 * the right stick comes through as buttons 6 and 7 (0 to 1, resting at 0.5), where the standard
 * mapping has the triggers, and the triggers as axes 6 (RT) and 7 (LT), resting at −1 but reading
 * 0 until first touched. Logged from a real pad; the repair moves the stick back to axes 2 and 3
 * and the triggers to buttons 6 and 7.
 */

import type { GamepadSnapshot } from "./input.ts";

/** A repaired trigger counts as pressed above this (ours; `pressed` feeds rebinding and menus). */
const TRIGGER_PRESSED = 0.3;

type Button = { value: number; pressed: boolean };

/** Firefox's id: vendor and product in hex, then the name. */
const FIREFOX_XBOX_SERIES_BT = /^045e-0b13-/i;

function isFirefoxXboxSeriesBt(pad: GamepadSnapshot): boolean {
  return pad.mapping === "standard" && FIREFOX_XBOX_SERIES_BT.test(pad.id) && pad.axes.length >= 8;
}

/**
 * Applies the known repairs to each pad. It keeps a little state per pad (whether a trigger has
 * moved yet), so make one and use it for every read.
 */
export class PadRepair {
  /** Pads and axes seen away from 0: before that, a trigger axis reads 0, not its rest. */
  private readonly live = new Set<string>();

  repair<T extends GamepadSnapshot>(pad: T): GamepadSnapshot | T {
    if (!isFirefoxXboxSeriesBt(pad)) return pad;
    const stick = (b: Button | undefined) => (b ? b.value * 2 - 1 : 0);
    const trigger = (axis: number): Button => {
      const v = pad.axes[axis] ?? 0;
      const key = `${pad.id}#${axis}`;
      if (v !== 0) this.live.add(key);
      const value = this.live.has(key) ? Math.min(1, Math.max(0, (v + 1) / 2)) : 0;
      return { value, pressed: value > TRIGGER_PRESSED };
    };
    const buttons: Button[] = pad.buttons.map((b) => ({ value: b.value, pressed: b.pressed }));
    // Untouched, the stick's buttons can read 0 (full left and up): centre them until they move.
    const rx = pad.buttons[6];
    const ry = pad.buttons[7];
    const idle = (rx?.value ?? 0) === 0 && (ry?.value ?? 0) === 0;
    buttons[6] = trigger(7);
    buttons[7] = trigger(6);
    return {
      id: pad.id,
      mapping: pad.mapping,
      buttons,
      axes: [pad.axes[0] ?? 0, pad.axes[1] ?? 0, idle ? 0 : stick(rx), idle ? 0 : stick(ry)],
    };
  }
}
