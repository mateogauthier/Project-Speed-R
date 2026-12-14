// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Button prompts that match the player's device. Labels are plain text for now; icon images (from
 * a CC0 pack, never from the game discs) can replace them later without changing callers.
 */

import type { Binding, ControllerFamily } from "./input.ts";

/** Standard-mapping button labels per family, indexed by button number. */
const BUTTONS: Record<Exclude<ControllerFamily, "keyboard">, readonly string[]> = {
  xbox: ["A", "B", "X", "Y", "LB", "RB", "LT", "RT", "View", "Menu", "LS", "RS"],
  playstation: ["✕", "○", "□", "△", "L1", "R1", "L2", "R2", "Create", "Options", "L3", "R3"],
  // Nintendo layout: the bottom face button is B and the right one is A.
  switch: ["B", "A", "Y", "X", "L", "R", "ZL", "ZR", "−", "+", "LS", "RS"],
  generic: [
    "Bottom",
    "Right",
    "Left",
    "Top",
    "L1",
    "R1",
    "L2",
    "R2",
    "Select",
    "Start",
    "L3",
    "R3",
  ],
};

const DPAD = ["D-pad ↑", "D-pad ↓", "D-pad ←", "D-pad →"];

const AXES = ["Left stick ←", "Left stick →", "Left stick ↑", "Left stick ↓"];
const RIGHT_AXES = ["Right stick ←", "Right stick →", "Right stick ↑", "Right stick ↓"];

const KEYS: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Space: "Space",
  Escape: "Esc",
  Enter: "Enter",
  Backspace: "Backspace",
  Tab: "Tab",
  Slash: "/",
  Backslash: "\\",
  Period: ".",
  Comma: ",",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
};

/** Text label for a binding, using the conventions of the given controller family. */
export function glyphLabel(binding: Binding, family: ControllerFamily): string {
  switch (binding.device) {
    case "key": {
      const c = binding.code;
      if (KEYS[c]) return KEYS[c];
      if (/^Key[A-Z]$/.test(c)) return c.slice(3);
      if (/^Digit\d$/.test(c)) return c.slice(5);
      // Which of the pair: both Shifts can be bound (life support and the jump jack).
      const modifier = /^(Shift|Control|Alt|Meta)(Left|Right)$/.exec(c);
      if (modifier) return `${modifier[2]} ${modifier[1] === "Control" ? "Ctrl" : modifier[1]}`;
      return c;
    }
    case "button": {
      const names = BUTTONS[family === "keyboard" ? "generic" : family];
      if (binding.index < names.length) return names[binding.index]!;
      if (binding.index >= 12 && binding.index <= 15) return DPAD[binding.index - 12]!;
      if (binding.index === 16) return family === "playstation" ? "PS" : "Home";
      return `Button ${binding.index}`;
    }
    case "axis": {
      const slot = (binding.index % 2) * 2 + (binding.direction > 0 ? 1 : 0);
      if (binding.index < 2) return AXES[slot]!;
      if (binding.index < 4) return RIGHT_AXES[slot]!;
      return `Axis ${binding.index}${binding.direction > 0 ? "+" : "−"}`;
    }
  }
}

/**
 * One label for a pair of opposite bindings (left/right, forward/back), for a prompt: the whole
 * stick ("Left stick") or d-pad when both sides are on it, otherwise both labels.
 */
export function pairLabel(
  negative: Binding | undefined,
  positive: Binding | undefined,
  family: ControllerFamily,
): string[] {
  if (!negative || !positive) {
    return [negative, positive].flatMap((b) => (b ? [glyphLabel(b, family)] : []));
  }
  if (
    negative.device === "axis" &&
    positive.device === "axis" &&
    negative.index === positive.index &&
    negative.index < 4
  ) {
    return [negative.index < 2 ? "Left stick" : "Right stick"];
  }
  const dpad = (b: Binding) => b.device === "button" && b.index >= 12 && b.index <= 15;
  if (dpad(negative) && dpad(positive)) return ["D-pad"];
  return [glyphLabel(negative, family), glyphLabel(positive, family)];
}

/** Human-readable name for a controller family. */
export function familyName(family: ControllerFamily): string {
  return {
    keyboard: "Keyboard",
    xbox: "Xbox controller",
    playstation: "PlayStation controller",
    switch: "Switch controller",
    generic: "Gamepad",
  }[family];
}
