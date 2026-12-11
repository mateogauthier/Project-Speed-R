// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * When the original draws its tyre trails and with which picture (read, `0x004e89b0` and
 * `0x004e92f0`; docs/executable/car-effects.md#tyre-trails). Each wheel leaves a short ribbon
 * that rises and fades behind it. It's drawn under every wheel on the ground while the car slides
 * (outside the zone), boosts (levels 1 to 4) or has a speed-up running, and otherwise only under
 * wheels in water. The texture `tyre_trail_textures` has three rows: water, flames and dust.
 */

import type { HandlingState } from "./handling/index.ts";

/** The rows of `tyre_trail_textures`, from the top. */
export const TrailRow = { WATER: 0, FLAMES: 1, DUST: 2 } as const;
export type TrailRow = (typeof TrailRow)[keyof typeof TrailRow];

/** The zone's boost level (`+0x41c`). */
const ZONE = 4;

/**
 * Whether every grounded wheel trails this frame, and the row the new point uses. Ours: a running
 * speed-up push stands for the original's count of active speed-ups (`+0x4e4`), and there's no
 * water flag per wheel, so the water row is never chosen.
 */
export function tyreTrail(
  s: Pick<HandlingState, "sliding" | "boostLevel" | "speedupTime"> & {
    carfu: Pick<HandlingState["carfu"], "hyperspin">;
  },
): { show: boolean; row: TrailRow } {
  const boosting = s.boostLevel > 0 && s.boostLevel < ZONE;
  const speedup = s.speedupTime > 0;
  const show = boosting || speedup || s.boostLevel === ZONE || (s.sliding && s.boostLevel !== ZONE);
  const flames = boosting || speedup || s.carfu.hyperspin || s.boostLevel === ZONE;
  return { show, row: flames ? TrailRow.FLAMES : TrailRow.DUST };
}

/** A trail keeps this many points, one every `TRAIL_INTERVAL` seconds (`0x004eae10`). */
export const TRAIL_POINTS = 8;
export const TRAIL_INTERVAL = 0.01;
/** The texture's U per metre the car moves (`0x004eae10`, `+0x54`). */
export const TRAIL_U_PER_METRE = 0.3;
/** The U rate's floor: it's scaled by 1 − 2 · speed / `max_speed`, kept in [0.6, 1] (`0x004e92f0`). */
export const TRAIL_U_SCALE_MIN = 0.6;
/** How far a ribbon's top edge sits to the side of its wheel (left wheels −, right +). */
export const TRAIL_SIDE = 0.35;
/** How high the oldest point's top edge rises: front wheels 2, rear 3 (`0x004e89b0`). */
export const TRAIL_RISE = [2, 2, 3, 3] as const;
/**
 * The front wheels' ribbons reach full height and fade out sooner: their age share is over
 * n − 1 − 0.3 n points rather than n − 1 (`0x004e89b0`).
 */
export const TRAIL_FRONT_SHORTEN = 0.3;
/** Each row's texture V span (`0x004e89b0`): from 0.34 · row to 0.3333 · (row + 1). */
export const TRAIL_V_TOP = 0.34;
export const TRAIL_V_BOTTOM = 0.3333;
