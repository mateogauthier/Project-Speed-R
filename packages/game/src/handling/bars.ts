// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The driver's bars (the bar object at `driver+0x1a4`, docs/executable/boost-and-car-fu.md): the
 * boost bar's fill, the boosts in hand and the health. The original keeps them in their own
 * object with an operation table (`0x004e4a50`); here they live in the handling's state and these
 * functions are its operations. The `cheat_*` overrides aren't modelled.
 */

import type { Handling } from "./handling.ts";

/** Below this much health the low-health flag is set (`0x005ebf6c`). */
export const HEALTH_LOW = 0.301;
/** Health below this share of the maximum wrecks the driver with a short countdown (`0x005eca6c`). */
export const HEALTH_CRUSHED = -0.3;
/** Health below this is empty: a racing driver is wrecked (`0x005ebf1c`). */
export const HEALTH_EMPTY = 0.001;
/** After a crushing hit the driver's wrecks last this long (s), instead of 1.8 (`driver+0x470`). */
export const HEALTH_CRUSHED_WRECK_SECONDS = 0.5;
/** Health a racing driver regains per second (`0x005ebfb4`, in `0x004da120`). */
export const HEALTH_REGAIN = 0.005;
/** Life support works below the maximum by more than this (`0x005ebea8`). */
const LIFE_SUPPORT_MARGIN = 0.01;
/** Life support takes the bar's fill if it holds more than this, else a boost (`0x005ebe3c`). */
const LIFE_SUPPORT_MIN_FILL = 0.1;

/**
 * Adds to the boost bar (`0x004e4e50`): the fill is kept between 0 and `boostbar_max_level`, and
 * a fill of 1 becomes one more boost, while fewer than `boostbar_max_boosts` are in hand.
 */
export function fillBoostBar(h: Handling, amount: number): void {
  const { settings: s, state: st } = h;
  st.boostFill = Math.max(0, Math.min(s.boostbarMaxLevel, st.boostFill + amount));
  if (st.boostFill >= 1 && st.boosts < s.boostbarMaxBoosts) {
    st.boosts++;
    st.boostFill = 0;
    st.boostFull = true;
    st.sounds.boostFull = true;
  }
}

/** Spends one boost (operation 5); false when none is in hand. */
export function spendBoost(h: Handling): boolean {
  if (h.state.boosts <= 0) return false;
  h.state.boosts--;
  return true;
}

/**
 * Sets the health (`0x004e4f10`): kept between 0 and `healthbar_max_level`. Below −0.3 of the
 * maximum the driver is destroyed and its wrecks get a short countdown; at (nearly) 0 a racing
 * driver is destroyed; health left in a destroyed driver (state 4) puts it back to racing.
 */
export function setHealth(h: Handling, value: number): void {
  const { settings: s, state: st } = h;
  st.lowHealth = value < HEALTH_LOW;
  if (value / s.healthbarMaxLevel < HEALTH_CRUSHED) {
    st.health = 0;
    st.healthWreck = "crushed";
    return;
  }
  st.health = Math.max(0, Math.min(s.healthbarMaxLevel, value));
  if (st.health < HEALTH_EMPTY) {
    if (h.racing && st.healthWreck === "none") st.healthWreck = "empty";
  } else if (h.destroyed) st.healthRevived = true;
}

/**
 * Changes the health by `amount` (`0x004e4df0`): a loss is multiplied by the car's
 * `strength_damage_multiply`. (Driver states 10 and 11, which take none, aren't modelled.)
 */
export function changeHealth(h: Handling, amount: number): void {
  const loss = amount < 0 ? amount * h.settings.strengthDamageMultiply : amount;
  setHealth(h, h.state.health + loss);
}

/**
 * Life support (operation 9, on the driver's life-support press, `0x004da120`): below the maximum
 * health, the bar's fill (if above 0.1, or when no boost is in hand) or else one boost is turned
 * into health at `healthbar_boost_to_health` per full bar, and spent.
 */
export function lifeSupport(h: Handling): void {
  const { settings: s, state: st } = h;
  // The press's sound is decided first, on its own test (`0x004da120`).
  st.sounds.healthRefill =
    st.health < HEALTH_REFILL_BELOW && (st.boosts > 0 || st.boostFill > HEALTH_REFILL_MIN_FILL);
  if (!(st.health < s.healthbarMaxLevel - LIFE_SUPPORT_MARGIN)) return;
  if (st.boostFill > LIFE_SUPPORT_MIN_FILL || st.boosts <= 0) {
    changeHealth(h, s.healthbarBoostToHealth * st.boostFill);
    st.boostFill = 0;
  } else {
    changeHealth(h, s.healthbarBoostToHealth);
    st.boosts--;
  }
}

/** `Game/HealthRefill` plays on a life-support press below this health (`0x005ebfa4`)… */
export const HEALTH_REFILL_BELOW = 0.99;
/** …with a boost in hand or more fill than this (`gp−0x7ec8`). */
export const HEALTH_REFILL_MIN_FILL = 0.01;

/** Back to the starting health (operation 10), for a car put back after a wreck (`0x004bdd00`). */
export function resetHealth(h: Handling): void {
  const st = h.state;
  st.health = h.settings.healthbarStartLevel;
  st.lowHealth = false;
  st.healthWreck = "none";
  st.healthRevived = false;
}
