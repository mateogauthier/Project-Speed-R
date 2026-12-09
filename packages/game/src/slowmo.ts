// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The car-fu hits' slow motion (`0x004d8d40`/`0x004d8d90` start it, `0x004d89c0` runs it): a hit on
 * the player's car sets a countdown of `slowmo_duration` (2.5 s on the Mach 6), and while it runs
 * the game's time scale (`0x00142bb0`) follows the curve below; at 0 it is back to 1. Read. The
 * ramps reach 0.75 while the middle is 0.25, as read; the ramp-in lasts 0.15 s, so the slow motion
 * sets in at once.
 */

/** The ramp-in's length (seconds; gp-relative `0x005ebf74`). */
export const SLOWMO_RAMP_IN = 0.15;
/** The time scale in the middle of the slow motion. */
export const SLOWMO_SCALE = 0.25;

/**
 * The time scale with `remaining` seconds left of a slow motion that lasts `duration`: 1 − r · 0.25
 * in the last second, 1 − ((duration − r) / ramp-in) · 0.25 just after the start, 0.25 between.
 */
export function slowmoScale(remaining: number, duration: number): number {
  if (!(remaining > 0)) return 1;
  if (remaining < 1) return 1 - remaining * 0.25;
  if (remaining > duration - SLOWMO_RAMP_IN) {
    return 1 - ((duration - remaining) / SLOWMO_RAMP_IN) * 0.25;
  }
  return SLOWMO_SCALE;
}
