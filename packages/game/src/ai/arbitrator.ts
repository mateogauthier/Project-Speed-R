// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The weighted-average arbitrator (`SRAIArbitrateWeightedAverage`): it turns the behaviours'
 * records into the driver's inputs (`0x004f1f20`, `0x004f1c10`; docs/executable/ai.md#arbitration).
 */

import { Channel, CHANNELS, type AiRecord } from "./records.ts";
import type { AiGlobals, ArbitratorSettings } from "./settings.ts";

/** One channel's slot: the channel-9 priority, the sum (or the winner's value), and the lock. */
export interface Slot {
  priority: number;
  result: number;
  lock: boolean;
}

/**
 * The slots for the behaviours' record lists, in behaviour order (`0x004f1f20`). Channels 0–8: an
 * unlocked record adds weight · value; a locking one replaces the sum with weight · value. Channel
 * 9 is a priority pick: a record whose weight is at least the slot's priority, or that locks,
 * becomes the slot's value (ties go to the later record). Either way the slot's lock becomes the
 * record's, and a locked slot ignores the records after it. It is a sum: nothing divides by the
 * weights.
 */
export function arbitrate(lists: readonly (readonly AiRecord[])[]): Slot[] {
  const slots: Slot[] = Array.from({ length: CHANNELS }, () => ({
    priority: 0,
    result: 0,
    lock: false,
  }));
  for (const records of lists) {
    for (const r of records) {
      const slot = slots[r.channel];
      if (!slot || slot.lock) continue;
      if (r.channel === Channel.JackJump) {
        if (r.weight >= slot.priority || r.lock) {
          slot.priority = r.weight;
          slot.result = r.value;
        }
      } else {
        slot.result = r.lock ? r.weight * r.value : slot.result + r.weight * r.value;
      }
      slot.lock = r.lock;
    }
  }
  return slots;
}

/** The driver's inputs as the arbitrator writes them (`0x004f1c10`). */
export interface AiInputs {
  /** `+0x440`: at least −1, no upper limit (a positive value is scaled, `throttleScale`). */
  throttle: number;
  /** `+0x444`: −1..1, positive left. */
  steering: number;
  /** `+0x4b1` bit `0x08`: a boost request. */
  boost: boolean;
  /** `+0x4b1` bit `0x80`: a forced slide. */
  slide: boolean;
  /** `+0x49c`: shunt direction, −1, 0 or 1. */
  shunt: number;
  /** `+0x4b1` bit `0x40`: the torpedo request (`0x004d8000`). */
  torpedo: boolean;
  /** `+0x4a0`, `+0x4a4`, `+0x4ac`: hyper spin, 180 spin, 360 spin. */
  hyperSpin: number;
  spin180: number;
  spin360: number;
  /** `+0x450`: jack jump, 1 front, 2 back, 3 left, 4 right, 5 all; 0 none. */
  jackJump: number;
}

/** What the throttle's scale needs besides the settings. */
export interface ThrottleContext {
  /** The race's laps (`race+0x98`). */
  laps: number;
  /** The lap's length (deduced: the last entry of the track's distance array). */
  lapLength: number;
  /** The driver is racing (state 2), and the race clock. */
  racing: boolean;
  clock: number;
  /** The AI's form (`+0x4c`) and its throttle multiplier (`+0x18`). */
  form: number;
  multiplier: number;
}

/** Lap lengths from this (`0x005bfc10`)… */
export const TRACK_LENGTH_MIN = 4000;
/** …over this range (`0x005bfc18`) give the track-length factor 0 to 1. */
export const TRACK_LENGTH_RANGE = 24000;
/** Below this, a slot counts as zero for the boost and the shunt (`0x005ebdf4`). */
const EPSILON = 1e-6;

/**
 * What a positive throttle is multiplied by (`0x004f1c10`): with p the track-length factor,
 * s = 1 + `laps_speed_scale`·(laps − 1) + p·(`race_distance_speed_scale` − 1). While racing, s is
 * 1 for the first `race_start_control_timer` seconds and blends to its value over as many again.
 * Then × `speed_scale` × the form (divided by `spread` below 1, multiplied by it from 1) × the
 * multiplier.
 */
export function throttleScale(a: ArbitratorSettings, g: AiGlobals, ctx: ThrottleContext): number {
  const p = Math.max(0, Math.min(1, (ctx.lapLength - TRACK_LENGTH_MIN) / TRACK_LENGTH_RANGE));
  let s = a.lapsSpeedScale * (ctx.laps - 1) + p * (a.raceDistanceSpeedScale - 1) + 1;
  if (ctx.racing) {
    const timer = g.raceStartControlTimer;
    if (ctx.clock < timer) s = 1;
    else if (ctx.clock < 2 * timer) s = ((ctx.clock - timer) / timer) * (s - 1) + 1;
  }
  const form = ctx.form < 1 ? ctx.form / a.spread : a.spread * ctx.form;
  return s * a.speedScale * form * ctx.multiplier;
}

/** The slots written to the driver's inputs (`0x004f1c10`). */
export function driverInputs(
  slots: readonly Slot[],
  a: ArbitratorSettings,
  g: AiGlobals,
  ctx: ThrottleContext,
): AiInputs {
  const value = (c: Channel) => slots[c]!.result;
  let throttle = Math.max(-1, value(Channel.Throttle));
  if (throttle > 0) throttle *= throttleScale(a, g, ctx);
  const shunt = value(Channel.Shunt);
  return {
    throttle,
    steering: Math.max(-1, Math.min(1, value(Channel.Steering))),
    boost: value(Channel.Boost) > EPSILON,
    slide: value(Channel.Slide) > 0.5,
    shunt: Math.abs(shunt) > EPSILON ? Math.sign(shunt) : 0,
    torpedo: value(Channel.Torpedo) !== 0,
    hyperSpin: value(Channel.HyperSpin),
    spin180: value(Channel.Spin180),
    spin360: value(Channel.Spin360),
    jackJump: slots[Channel.JackJump]!.priority !== 0 ? value(Channel.JackJump) : 0,
  };
}
