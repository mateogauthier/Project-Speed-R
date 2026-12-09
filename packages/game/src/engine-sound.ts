// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * The original's engine sound: which FMOD event a car plays, how loud, and the value it writes
 * to the event's `rpm` parameter (`0x004bd820` sets it up, `0x004bd420` updates it). See
 * docs/executable/audio.md#engine-sound. No audio here: `packages/engine/src/audio.ts` plays it.
 */

/** A human driver's car plays the `b` event, the AI's the plain one. */
export const ENGINE_EVENTS = { human: "Game/Car_Engine_002b", ai: "Game/Car_Engine_002" } as const;

/** The AI's engine event plays at this share of its designed volume. */
export const AI_ENGINE_VOLUME = 0.7;

/** `rpm` = this × the parameter's maximum × engine rpm / `engine_max_rpm`… */
export const ENGINE_SOUND_RPM_SCALE = 0.8;
/** …at least 0 and at most this. */
export const ENGINE_SOUND_RPM_LIMIT = 0.95;

/** The AI's `rpm` is written on one tick in this many. */
export const AI_ENGINE_SOUND_TICKS = 4;

/** The value the original writes to the engine event's `rpm` parameter. */
export function engineSoundRpm(rpm: number, maxRpm: number, parameterMax = 1): number {
  if (!(maxRpm > 0)) return 0;
  const v = ENGINE_SOUND_RPM_SCALE * parameterMax * (rpm / maxRpm);
  return Math.min(ENGINE_SOUND_RPM_LIMIT, Math.max(0, v));
}

/**
 * One car's engine sound state, stepped with the simulation. `load` is set once to its maximum
 * when the event starts and never again; only `rpm` changes.
 */
export class EngineSound {
  readonly event: string;
  readonly volume: number;
  /** The latest value written to `rpm`. */
  rpm = 0;
  private ticks = 0;

  constructor(readonly human: boolean) {
    this.event = human ? ENGINE_EVENTS.human : ENGINE_EVENTS.ai;
    this.volume = human ? 1 : AI_ENGINE_VOLUME;
  }

  /**
   * One simulation tick. A human's car writes `rpm` every tick; an AI car on one tick in four
   * (the original also needs a per-car flag for it, `+0x4b2` bit 0, which ours takes as set).
   */
  tick(rpm: number, maxRpm: number): void {
    const due = this.human || this.ticks % AI_ENGINE_SOUND_TICKS === 0;
    this.ticks++;
    if (due) this.rpm = engineSoundRpm(rpm, maxRpm);
  }
}
