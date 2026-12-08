// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import {
  buildTrackProfile,
  decodeProfileSplines,
  parseGameSettings,
  parseXds,
  type TrackProfile,
} from "@speed-r/formats";

/** The road-builder setting with the finest profile LOD's tolerance (degrees). */
const LOD0_TOLERANCE = "profile_tangent_variance_deg_lod0";

/**
 * `game/profiles.json`: every profile of `game/profile_dictionary.xds` at its finest level of
 * detail, with its nine special points (docs/formats/track-profiles.md). The tolerance comes from
 * `game/roadbuilder_settings.xml`; without it every control point is kept.
 */
export function trackProfilesJson(
  dictionary: Uint8Array,
  roadbuilderSettings?: string,
): Record<string, TrackProfile> {
  const settings = roadbuilderSettings ? parseGameSettings(roadbuilderSettings) : {};
  const tolerance = Number(settings[LOD0_TOLERANCE] ?? 0);
  const out: Record<string, TrackProfile> = {};
  for (const [name, spline] of decodeProfileSplines(parseXds(dictionary))) {
    out[name] = buildTrackProfile(spline, Number.isFinite(tolerance) ? tolerance : 0);
  }
  return out;
}
