// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The drivers' spoken lines. Each line's text (`ui/language/speech_strings_*`, `SP_OTSPLAY_03`) and
 * its recording in the speech bank (`sounds/speech.json`, `SPOTsPlay3.wav`) share a name: the
 * driver's code, the event and the line's number, with the text's underscores and zero padding
 * and the sample's capitals left out. The original plays them through one event,
 * `Speech/Speech`, whose sound the game picks when it plays it (docs/executable/audio.md).
 */

/** The event the lines play through. */
export const SPEECH_EVENT = "Speech/Speech";

/** A line's or a sample's name reduced to what both share: `spotsplay3`. */
export function speechKey(name: string): string {
  const base = name.replace(/\.[a-z0-9]+$/i, "").replace(/_/g, "");
  const match = /^(.*?)(\d+)$/.exec(base);
  const key = match ? `${match[1]}${Number(match[2])}` : base;
  return key.toLowerCase();
}

/** The speech bank's samples by `speechKey`: their extracted asset paths. */
export function speechSamples(
  samples: readonly { name: string; path: string }[],
): Map<string, string> {
  return new Map(samples.map((s) => [speechKey(s.name), s.path]));
}
