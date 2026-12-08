// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The AI driver (`SRAIDriver`; constructor `0x003c8820`, update `0x003c8350`;
 * docs/executable/ai.md#construction): its behaviours in the original's order, each filling its
 * records every tick, then the weighted-average arbitrator turning them into the driver's inputs.
 */

import { Alliance } from "./alliance.ts";
import { arbitrate, driverInputs, type AiInputs, type ThrottleContext } from "./arbitrator.ts";
import { Avoidance } from "./avoidance.ts";
import type { AiContext, AiTimers } from "./context.ts";
import { DriveForwards } from "./drive-forwards.ts";
import { FollowSpline } from "./follow-spline.ts";
import { seededRandom, type Random } from "./random.ts";
import type { AiSettings } from "./settings.ts";

export interface AiDriverOptions {
  /** The form (`+0x4c`, 1.0 from the constructor; the season sets it, `season.ts`). */
  form?: number;
  /** The `rand()` stand-in. Defaults to a generator seeded with `seed`. */
  random?: Random;
  seed?: number;
}

/** The constructor's throttle multiplier (`+0x18`, 1.0; no writer found). */
export const AI_THROTTLE_MULTIPLIER = 1;

export class AiDriver {
  readonly driveForwards: DriveForwards;
  readonly followSpline: FollowSpline;
  readonly avoidance: Avoidance;
  readonly alliance: Alliance;
  /** The track position's shared timers (`+0xf0`, `+0xf4`), kept per driver. */
  readonly timers: AiTimers = { slideExit: 0, fishTail: 0 };
  readonly random: Random;
  form: number;
  multiplier = AI_THROTTLE_MULTIPLIER;
  /** The latest inputs, for debugging. */
  inputs: AiInputs | null = null;

  constructor(
    readonly settings: AiSettings,
    options: AiDriverOptions = {},
  ) {
    this.random = options.random ?? seededRandom(options.seed ?? 1);
    this.form = options.form ?? 1;
    const g = settings.globals;
    this.driveForwards = new DriveForwards(settings.driveForwards, g, this.random);
    this.followSpline = new FollowSpline(settings.followSpline, g, this.random);
    this.avoidance = new Avoidance(settings.avoidance, g);
    this.alliance = new Alliance(settings.alliance, g, this.random);
  }

  /** The behaviours in the original's order (the config string at `0x005ae6ce`). */
  get behaviours() {
    return [this.driveForwards, this.followSpline, this.avoidance, this.alliance] as const;
  }

  /**
   * One tick: every behaviour, then the arbitrator (`0x003c8350` with both run flags set, ours:
   * every tick). `ctx.timers` should be this driver's `timers`.
   */
  update(dt: number, ctx: AiContext): AiInputs {
    for (const b of this.behaviours) b.update(dt, ctx);
    const slots = arbitrate(this.behaviours.map((b) => b.list.records));
    const throttle: ThrottleContext = {
      laps: ctx.race.laps,
      lapLength: ctx.race.lapLength,
      racing: ctx.race.racing,
      clock: ctx.race.clock,
      form: this.form,
      multiplier: this.multiplier,
    };
    this.inputs = driverInputs(slots, this.settings.arbitrator, this.settings.globals, throttle);
    return this.inputs;
  }
}
