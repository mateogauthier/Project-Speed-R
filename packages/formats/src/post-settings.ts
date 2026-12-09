// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A track's screen-filter settings (`tracks/tNN/post_settings.xml`, an `SRPostSettingsProxy`):
 * one `values` element holding flat settings. The original registers them, with their types and
 * defaults, in `0x0043dac0` and loads the file in `0x00500380`; colours are three or four whole
 * numbers over 255. See docs/executable/post-effects.md for what each one does.
 */

import { parseXml, type XmlElement } from "./settings-xml.ts";

/** An RGBA colour; 1 is 255 in the file, and values may go past 1. */
export type PostColour = readonly [number, number, number, number];

export interface PostSettings {
  grading: boolean;
  brightness: PostColour;
  contrast: PostColour;
  midpoint: PostColour;
  /** Row of the track's grading texture the palette is made from. */
  gradientRow: number;
  gradientAlpha: number;
  trackMaskFade: number;
  vehicleMaskFade: number;
  blur: boolean;
  blurSize: number;
  blurAlpha: number;
  bloom: boolean;
  bloomBlackPoint: number;
  bloomAlpha: number;
  bloomPreCaptureAlpha: number;
  bloomBurnIn: number;
  persistence: boolean;
  persistenceBlackPoint: number;
  persistenceAccumulate: number;
  persistenceAlpha: number;
  unsharpMask: boolean;
  usmBrightness: number;
  usmContrast: number;
  usmMidpoint: number;
}

/**
 * The original's defaults (`0x0043dac0`). The colours' default is a constant set at start-up
 * that the file doesn't hold; ours: 1, which the midpoint's default (half of it) suggests.
 */
export const DEFAULT_POST_SETTINGS: Readonly<PostSettings> = {
  grading: true,
  brightness: [1, 1, 1, 1],
  contrast: [1, 1, 1, 1],
  midpoint: [0.5, 0.5, 0.5, 0.5],
  gradientRow: 0,
  gradientAlpha: 0,
  trackMaskFade: 0,
  vehicleMaskFade: 0,
  blur: true,
  blurSize: 1,
  blurAlpha: 0,
  bloom: true,
  bloomBlackPoint: 0.75,
  bloomAlpha: 0,
  bloomPreCaptureAlpha: 0.5,
  bloomBurnIn: 2,
  persistence: true,
  persistenceBlackPoint: 0.25,
  persistenceAccumulate: 0.25,
  persistenceAlpha: 0,
  unsharpMask: true,
  usmBrightness: 0,
  usmContrast: 1,
  usmMidpoint: 0.5,
};

type Kind = "bool" | "int" | "float" | "colour";

/** Each setting's name in the file and its type (`0x0043dac0`). */
const FIELDS: Readonly<Record<keyof PostSettings, readonly [string, Kind]>> = {
  grading: ["grading", "bool"],
  brightness: ["brightness", "colour"],
  contrast: ["contrast", "colour"],
  midpoint: ["midpoint", "colour"],
  gradientRow: ["gradient_row", "int"],
  gradientAlpha: ["gradient_alpha", "float"],
  trackMaskFade: ["track_mask_fade", "float"],
  vehicleMaskFade: ["vehicle_mask_fade", "float"],
  blur: ["blur", "bool"],
  blurSize: ["blur_size", "float"],
  blurAlpha: ["blur_alpha", "float"],
  bloom: ["bloom", "bool"],
  bloomBlackPoint: ["bloom_black_point", "float"],
  bloomAlpha: ["bloom_alpha", "float"],
  bloomPreCaptureAlpha: ["bloom_pre_capture_alpha", "float"],
  bloomBurnIn: ["bloom_burn_in", "int"],
  persistence: ["persistence", "bool"],
  persistenceBlackPoint: ["persistence_black_point", "float"],
  persistenceAccumulate: ["persistence_accumulate", "float"],
  persistenceAlpha: ["persistence_alpha", "float"],
  unsharpMask: ["unsharp_mask", "bool"],
  usmBrightness: ["usm_brightness", "float"],
  usmContrast: ["usm_contrast", "float"],
  usmMidpoint: ["usm_midpoint", "float"],
};

/**
 * Parses `post_settings.xml`. Settings the file leaves out, or holds in a form that doesn't
 * parse, keep the original's defaults; a colour with three numbers keeps the default's alpha.
 */
export function parsePostSettings(xml: string): PostSettings {
  const root = parseXml(xml);
  const values = find(root, "values");
  const text = new Map<string, string>();
  for (const child of values?.children ?? []) text.set(child.name, child.text);
  const out: Record<string, unknown> = { ...DEFAULT_POST_SETTINGS };
  for (const [key, [name, kind]] of Object.entries(FIELDS)) {
    const raw = text.get(name);
    if (raw === undefined) continue;
    const value = parseValue(raw, kind, out[key]);
    if (value !== undefined) out[key] = value;
  }
  return out as unknown as PostSettings;
}

function parseValue(raw: string, kind: Kind, fallback: unknown): unknown {
  if (kind === "colour") {
    const parts = raw.split(",").map((s) => Number(s.trim()));
    if ((parts.length !== 3 && parts.length !== 4) || parts.some((n) => !Number.isFinite(n))) {
      return undefined;
    }
    const old = fallback as PostColour;
    return [parts[0]! / 255, parts[1]! / 255, parts[2]! / 255, (parts[3] ?? old[3] * 255) / 255];
  }
  const n = Number(raw.trim());
  if (!Number.isFinite(n)) return undefined;
  if (kind === "bool") return n !== 0;
  if (kind === "int") return Math.trunc(n);
  return n;
}

function find(element: XmlElement, name: string): XmlElement | undefined {
  for (const child of element.children) {
    if (child.name === name) return child;
    const deeper = find(child, name);
    if (deeper) return deeper;
  }
  return undefined;
}
