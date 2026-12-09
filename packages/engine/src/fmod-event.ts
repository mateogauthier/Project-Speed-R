// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type {
  FevCategory,
  FevEnvelope,
  FevEnvelopePoint,
  FevEvent,
  FevSoundInstance,
} from "@speed-r/formats";

/**
 * How a complex FMOD Designer event sounds at a parameter value: each layer's volume envelope,
 * each sound's region on the parameter with its crossfades, and its autopitch. Pure math, so it's
 * testable without WebAudio; `audio.ts` applies it. See docs/executable/audio.md#playing-an-event.
 */

/** An event as `sounds/sraudio.json` holds it (the parsed event without its raw header). */
export type SoundEvent = Omit<FevEvent, "header">;

/** Envelope kind of a layer's volume curve. */
export const ENVELOPE_VOLUME = 12;

/**
 * An envelope's value at x (0–1 of its parameter's range). Points are joined by straight lines
 * (ours: the stored curve kinds aren't decoded), and the ends hold.
 */
export function envelopeAt(points: readonly FevEnvelopePoint[], x: number): number {
  if (points.length === 0) return 1;
  const first = points[0]!;
  if (x <= first.x) return first.value;
  for (let i = 1; i < points.length; i++) {
    const b = points[i]!;
    if (x <= b.x) {
      const a = points[i - 1]!;
      const span = b.x - a.x;
      return span > 0 ? a.value + ((x - a.x) / span) * (b.value - a.value) : b.value;
    }
  }
  return points[points.length - 1]!.value;
}

/** A layer's volume at x: the product of its volume envelopes (1 without any). */
export function layerVolume(envelopes: readonly FevEnvelope[], x: number): number {
  let v = 1;
  for (const e of envelopes) if (e.kind === ENVELOPE_VOLUME) v *= envelopeAt(e.points, x);
  return v;
}

/**
 * A sound's gain at x: 0 outside its region, its volume inside, ramped linearly over its
 * crossfade widths at the two ends (ours: the crossfade's curve isn't known).
 */
export function soundGain(s: FevSoundInstance, x: number): number {
  const end = s.start + s.length;
  if (x < s.start || x > end) return 0;
  let g = s.volume;
  if (s.fadeIn > 0 && x < s.start + s.fadeIn) g *= (x - s.start) / s.fadeIn;
  if (s.fadeOut > 0 && x > end - s.fadeOut) g *= (end - x) / s.fadeOut;
  return g;
}

/**
 * A sound's playback rate at x. With autopitch the rate grows linearly along the parameter from
 * `autopitchAtMin` at its minimum to 1 at `autopitchReference` (FMOD Designer's meaning of the
 * two fields); without it, 1.
 */
export function soundRate(s: FevSoundInstance, x: number): number {
  if (!s.autopitch || s.autopitchReference <= 0) return 1;
  return s.autopitchAtMin + ((1 - s.autopitchAtMin) * x) / s.autopitchReference;
}

/** A parameter value as 0–1 of its range. */
export function normalizedParameter(range: { min: number; max: number }, value: number): number {
  const span = range.max - range.min;
  if (span <= 0) return 0;
  return Math.min(1, Math.max(0, (value - range.min) / span));
}

/**
 * The event's category volume: the product of the volumes from the root down its path, each
 * category's own or its override (by path below the root, `effects/game`).
 */
export function categoryVolume(
  root: FevCategory,
  path: string,
  overrides: ReadonlyMap<string, number> = new Map(),
): number {
  let node = root;
  let v = node.volume;
  let at = "";
  for (const name of path.split("/").filter(Boolean)) {
    const next = node.children.find((c) => c.name.toLowerCase() === name.toLowerCase());
    if (!next) break;
    node = next;
    at = at ? `${at}/${node.name}` : node.name;
    v *= overrides.get(at) ?? node.volume;
  }
  return v;
}

/**
 * An event's layers: a complex event's own, or for a simple event one layer playing its sound
 * definition over the whole (unused) parameter, looping.
 */
export function eventLayers(event: SoundEvent): SoundEvent["layers"] {
  if (event.kind === "complex" || event.soundDef === undefined) return event.layers;
  const sound: FevSoundInstance = {
    soundDef: event.soundDef,
    start: 0,
    length: 1,
    loopCount: -1,
    autopitch: false,
    autopitchReference: 0,
    autopitchAtMin: 0,
    volume: 1,
    fadeIn: -1,
    fadeOut: -1,
    raw: [],
  };
  return [{ flags: 0, priority: -1, parameter: -1, sounds: [sound], envelopes: [] }];
}

/**
 * Which of a sound definition's `count` waves plays next, by its template's play mode: 0 and 3
 * in order, 1 at random, 2 and 4 at random but not the last one again (ours for 4, shuffle),
 * 5 (the code picks) the first. Waves are equally likely (ours: the disc's weights are equal).
 */
export function nextWave(
  count: number,
  playMode: number,
  last: number,
  random: () => number = Math.random,
): number {
  if (count <= 1) return 0;
  switch (playMode) {
    case 0:
    case 3:
      return (last + 1) % count;
    case 1:
      return Math.floor(random() * count);
    case 2:
    case 4: {
      const pick = Math.floor(random() * (last >= 0 && last < count ? count - 1 : count));
      return last >= 0 && pick >= last ? pick + 1 : pick;
    }
    default:
      return 0;
  }
}

/** The group the game's event paths are relative to (`sraudio/SR/Sounds` in the code). */
export const SOUNDS_ROOT = "SR/Sounds";

/**
 * An event by its full path (`SR/Sounds/Game/Impact`), by the path the game's code uses,
 * relative to `SR/Sounds` (`Game/Impact`), or by its name (`Car_Engine_002`).
 */
export function findEvent(events: readonly SoundEvent[], name: string): SoundEvent | undefined {
  return (
    events.find((e) => e.path === name) ??
    events.find((e) => e.path === `${SOUNDS_ROOT}/${name}`) ??
    events.find((e) => e.name === name)
  );
}
