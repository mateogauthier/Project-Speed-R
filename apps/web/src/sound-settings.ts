// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The sound settings: the original's three volume options (its profile's `Music_Volume`,
 * `Sound_Volume` and `Speech_Volume`), each 0–1. Saved in localStorage (ours; the original keeps
 * them in the player's profile) and applied as they change.
 */

import { MUSIC_VOLUME_SCALE } from "@speed-r/game";
import type { GameAudio } from "@speed-r/engine";

export interface SoundSettings {
  music: number;
  /** The sound effects: cars, impacts, boosts, the race's cues. */
  sound: number;
  /** The rivals' spoken lines. */
  speech: number;
}

export const SOUND_DEFAULTS: SoundSettings = { music: 1, sound: 1, speech: 1 };

/** The sliders' steps (ours): 0 to 1 in tenths. */
export const VOLUME_STEPS = 10;

const KEY = "speed-r.sound";

export function loadSound(): SoundSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<SoundSettings>;
    const pick = (v: unknown, fallback: number) =>
      typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, 0), 1) : fallback;
    return {
      music: pick(saved.music, SOUND_DEFAULTS.music),
      sound: pick(saved.sound, SOUND_DEFAULTS.sound),
      speech: pick(saved.speech, SOUND_DEFAULTS.speech),
    };
  } catch {
    return { ...SOUND_DEFAULTS };
  }
}

export function saveSound(settings: SoundSettings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

/**
 * Sets the game's sound categories from the settings: the music category at half the music
 * option (the original's `0x00436fc0`), the effects and speech categories at the sound and speech
 * options (ours: which categories those two options set isn't read).
 */
export function applySound(audio: GameAudio, settings: SoundSettings): void {
  audio.setCategoryVolume("music", MUSIC_VOLUME_SCALE * settings.music);
  audio.setCategoryVolume("effects", settings.sound);
  audio.setCategoryVolume("speech", settings.speech);
}
