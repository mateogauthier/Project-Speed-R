// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Gamebryo 20.3.0.9 animation blocks: the time controllers that a scene object's `controller`
 * field chains, the interpolators they evaluate and the key data those read. Layouts follow the
 * community nif.xml (niftools) for this version. See docs/formats/nif.md#animation.
 */

import type { NifReader, Ref } from "./blocks.ts";

/** How a key group interpolates between its keys (nif.xml `KeyType`). */
export const KeyType = {
  LINEAR: 1,
  QUADRATIC: 2,
  TBC: 3,
  XYZ_ROTATION: 4,
  CONST: 5,
} as const;

/**
 * One key: its time and value, with the tangents of a quadratic key or the TBC of a TBC key. A
 * quadratic key stores two tangents, which nif.xml calls forward and backward; on the PS2 data the
 * first belongs to the interval ending at the key and the second to the one starting there, each
 * scaled to its own interval (on 1,249 of 1,286 smooth keys, first / second = the incoming
 * interval / the outgoing one), so they're named in and out here.
 */
export interface Key<T> {
  time: number;
  value: T;
  inTangent?: T;
  outTangent?: T;
  /** Tension, bias, continuity. */
  tbc?: [number, number, number];
}

/** A key group: the interpolation and the keys. */
export interface KeyGroup<T> {
  interpolation: number;
  keys: Key<T>[];
}

function readKeyGroup<T>(r: NifReader, value: () => T): KeyGroup<T> {
  const count = r.u32();
  const interpolation = count ? r.u32() : 0;
  const keys = r.array(count, () => {
    const key: Key<T> = { time: r.f32(), value: value() };
    if (interpolation === KeyType.QUADRATIC) {
      key.inTangent = value();
      key.outTangent = value();
    } else if (interpolation === KeyType.TBC) {
      key.tbc = [r.f32(), r.f32(), r.f32()];
    }
    return key;
  });
  return { interpolation, keys };
}

/** A quaternion as stored: w, x, y, z. */
export type Quat = [number, number, number, number];

const quat = (r: NifReader): Quat => [r.f32(), r.f32(), r.f32(), r.f32()];

// ---------------------------------------------------------------------------------------------
// Controllers

/** `NiTimeController` flag bits: the cycle type (bits 1–2) and active (bit 3). */
export const CONTROLLER_CYCLE_SHIFT = 1;
export const CONTROLLER_CYCLE_MASK = 0x6;
export const CONTROLLER_ACTIVE = 0x8;
/** The cycle types: loop, reverse (ping-pong) and clamp. */
export const CycleType = { LOOP: 0, REVERSE: 1, CLAMP: 2 } as const;

export interface NiTimeController {
  next: Ref;
  flags: number;
  frequency: number;
  phase: number;
  startTime: number;
  stopTime: number;
  /** The object the controller animates (a pointer, as a block index). */
  target: Ref;
}

function readTimeController(r: NifReader): NiTimeController {
  return {
    next: r.ref(),
    flags: r.u16(),
    frequency: r.f32(),
    phase: r.f32(),
    startTime: r.f32(),
    stopTime: r.f32(),
    target: r.ref(),
  };
}

/** A controller with one interpolator: transform, visibility and float-extra-data ones. */
export interface NiSingleInterpController extends NiTimeController {
  type: "NiTransformController" | "NiVisController" | "NiFloatExtraDataController";
  interpolator: Ref;
  /** `NiFloatExtraDataController`: the name of the extra data it drives. */
  extraDataName?: string | null;
}

export function readSingleInterpController(
  r: NifReader,
  type: NiSingleInterpController["type"],
): NiSingleInterpController {
  const c: NiSingleInterpController = { type, ...readTimeController(r), interpolator: r.ref() };
  if (type === "NiFloatExtraDataController") c.extraDataName = r.str();
  return c;
}

/** What a texture transform controller animates (nif.xml `TransformMember`). */
export const TextureTransformMember = {
  TRANSLATE_U: 0,
  TRANSLATE_V: 1,
  ROTATE: 2,
  SCALE_U: 3,
  SCALE_V: 4,
} as const;

export interface NiTextureTransformController extends NiTimeController {
  type: "NiTextureTransformController";
  interpolator: Ref;
  shaderMap: boolean;
  /** The texturing property's slot (nif.xml `TexType`: 0 is the base map). */
  textureSlot: number;
  operation: number;
}

export function readTextureTransformController(r: NifReader): NiTextureTransformController {
  return {
    type: "NiTextureTransformController",
    ...readTimeController(r),
    interpolator: r.ref(),
    shaderMap: r.bool(),
    textureSlot: r.u32(),
    operation: r.u32(),
  };
}

// ---------------------------------------------------------------------------------------------
// Interpolators

/**
 * A component of an interpolator's pose that is "unset" (−FLT_MAX in the file): the target's own
 * value stands.
 */
export const INVALID_FLOAT = -3.4028234663852886e38;
export const isInvalid = (v: number): boolean => v <= INVALID_FLOAT;

export interface NiTransformInterpolator {
  type: "NiTransformInterpolator";
  translation: [number, number, number];
  rotation: Quat;
  scale: number;
  data: Ref;
}

export function readTransformInterpolator(r: NifReader): NiTransformInterpolator {
  return {
    type: "NiTransformInterpolator",
    translation: r.vec3(),
    rotation: quat(r),
    scale: r.f32(),
    data: r.ref(),
  };
}

export interface NiBoolInterpolator {
  type: "NiBoolInterpolator";
  value: boolean;
  data: Ref;
}

export function readBoolInterpolator(r: NifReader): NiBoolInterpolator {
  return { type: "NiBoolInterpolator", value: r.bool(), data: r.ref() };
}

export interface NiFloatInterpolator {
  type: "NiFloatInterpolator";
  value: number;
  data: Ref;
}

export function readFloatInterpolator(r: NifReader): NiFloatInterpolator {
  return { type: "NiFloatInterpolator", value: r.f32(), data: r.ref() };
}

// ---------------------------------------------------------------------------------------------
// Key data

export interface NiTransformData {
  type: "NiTransformData";
  /** The rotation keys' interpolation (`XYZ_ROTATION` keeps them as three float groups). */
  rotationType: number;
  rotations: Key<Quat>[];
  xyzRotations: KeyGroup<number>[] | null;
  translations: KeyGroup<[number, number, number]>;
  scales: KeyGroup<number>;
}

export function readTransformData(r: NifReader): NiTransformData {
  const count = r.u32();
  const rotationType = count ? r.u32() : 0;
  let rotations: Key<Quat>[] = [];
  let xyzRotations: KeyGroup<number>[] | null = null;
  if (rotationType === KeyType.XYZ_ROTATION) {
    xyzRotations = [0, 1, 2].map(() => readKeyGroup(r, () => r.f32()));
  } else {
    // Quaternion keys carry no tangents, only a TBC on TBC keys.
    rotations = r.array(count, () => {
      const key: Key<Quat> = { time: r.f32(), value: quat(r) };
      if (rotationType === KeyType.TBC) key.tbc = [r.f32(), r.f32(), r.f32()];
      return key;
    });
  }
  return {
    type: "NiTransformData",
    rotationType,
    rotations,
    xyzRotations,
    translations: readKeyGroup(r, () => r.vec3()),
    scales: readKeyGroup(r, () => r.f32()),
  };
}

export interface NiBoolData {
  type: "NiBoolData";
  keys: KeyGroup<boolean>;
}

export function readBoolData(r: NifReader): NiBoolData {
  return { type: "NiBoolData", keys: readKeyGroup(r, () => r.u8() !== 0) };
}

export interface NiFloatData {
  type: "NiFloatData";
  keys: KeyGroup<number>;
}

export function readFloatData(r: NifReader): NiFloatData {
  return { type: "NiFloatData", keys: readKeyGroup(r, () => r.f32()) };
}

export type AnimationBlock =
  | NiSingleInterpController
  | NiTextureTransformController
  | NiTransformInterpolator
  | NiBoolInterpolator
  | NiFloatInterpolator
  | NiTransformData
  | NiBoolData
  | NiFloatData;
