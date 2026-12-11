// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A model's animation as plain data (for glTF extras) and its evaluation, as Gamebryo plays its
 * time controllers: the controller's time from the scene's (frequency, phase, then the cycle over
 * start..stop), then its interpolator's value at that time from the key data. See
 * docs/formats/nif.md#animation.
 */

import type { NifBlock, NiAVObject, NiTexturingProperty, Ref } from "./blocks.ts";
import {
  CONTROLLER_CYCLE_MASK,
  CONTROLLER_CYCLE_SHIFT,
  CycleType,
  isInvalid,
  KeyType,
  TextureTransformMember,
  type Key,
  type KeyGroup,
  type NiBoolData,
  type NiBoolInterpolator,
  type NiFloatData,
  type NiFloatInterpolator,
  type NiSingleInterpController,
  type NiTextureTransformController,
  type NiTimeController,
  type NiTransformData,
  type NiTransformInterpolator,
  type Quat,
} from "./animation.ts";

type Vec3 = [number, number, number];

/** When a track plays: the controller's timing fields. */
export interface AnimationTiming {
  cycle: number;
  frequency: number;
  phase: number;
  start: number;
  stop: number;
}

/** A transform track: each part is keyed, fixed by the interpolator's pose, or (null) left be. */
export interface TransformTrack {
  kind: "transform";
  timing: AnimationTiming;
  translation: KeyGroup<Vec3> | Vec3 | null;
  /** Quaternion keys (x, y, z, w after conversion), Euler keys per axis, or a fixed quaternion. */
  rotation:
    | { quaternions: KeyGroup<Quat> }
    | { euler: [KeyGroup<number>, KeyGroup<number>, KeyGroup<number>] }
    | { fixed: Quat }
    | null;
  scale: KeyGroup<number> | number | null;
}

/** A visibility track (`NiVisController`): keyed, or a fixed value. */
export interface VisibilityTrack {
  kind: "visibility";
  timing: AnimationTiming;
  keys: KeyGroup<boolean> | boolean;
}

/** A texture transform track (`NiTextureTransformController`) on a texturing property's slot. */
export interface UvTrack {
  kind: "uv";
  timing: AnimationTiming;
  /** The texturing property's slot (0: the base map) and what it changes (`TextureTransformMember`). */
  slot: number;
  operation: number;
  keys: KeyGroup<number> | number;
}

export type AnimationTrack = TransformTrack | VisibilityTrack | UvTrack;

type Blocks = readonly (NifBlock | { type: string; unknown: true })[];

function timing(c: NiTimeController): AnimationTiming {
  return {
    cycle: (c.flags & CONTROLLER_CYCLE_MASK) >> CONTROLLER_CYCLE_SHIFT,
    frequency: c.frequency,
    phase: c.phase,
    start: c.startTime,
    stop: c.stopTime,
  };
}

const known = <T extends { type: string }>(blocks: Blocks, ref: Ref, type: string): T | null => {
  const b = ref >= 0 ? blocks[ref] : undefined;
  return b && b.type === type && !("unknown" in b) ? (b as unknown as T) : null;
};

/** Quaternion keys in three.js order (x, y, z, w); the file stores w first. */
const xyzw = (q: Quat): Quat => [q[1], q[2], q[3], q[0]];

function transformTrack(blocks: Blocks, c: NiSingleInterpController): TransformTrack | null {
  const interp = known<NiTransformInterpolator>(blocks, c.interpolator, "NiTransformInterpolator");
  if (!interp) return null;
  const data = known<NiTransformData>(blocks, interp.data, "NiTransformData");
  const pose = (v: number[]) => !v.some(isInvalid);
  let translation: TransformTrack["translation"] = pose(interp.translation)
    ? interp.translation
    : null;
  let rotation: TransformTrack["rotation"] = pose(interp.rotation)
    ? { fixed: xyzw(interp.rotation) }
    : null;
  let scale: TransformTrack["scale"] = pose([interp.scale]) ? interp.scale : null;
  if (data) {
    if (data.translations.keys.length) translation = data.translations;
    if (data.xyzRotations && data.xyzRotations.some((g) => g.keys.length)) {
      rotation = {
        euler: data.xyzRotations as [KeyGroup<number>, KeyGroup<number>, KeyGroup<number>],
      };
    } else if (data.rotations.length) {
      const keys = data.rotations.map((k) => ({ ...k, value: xyzw(k.value) }));
      rotation = { quaternions: { interpolation: data.rotationType, keys } };
    }
    if (data.scales.keys.length) scale = data.scales;
  }
  if (!translation && !rotation && scale === null) return null;
  return { kind: "transform", timing: timing(c), translation, rotation, scale };
}

/**
 * The transform and visibility tracks of an object's controller chain (its `controller`, then each
 * controller's `next`). Other controllers are skipped.
 */
export function objectTracks(
  blocks: Blocks,
  object: Pick<NiAVObject, "controller">,
): AnimationTrack[] {
  const out: AnimationTrack[] = [];
  const seen = new Set<Ref>();
  for (let ref = object.controller; ref >= 0 && !seen.has(ref);) {
    seen.add(ref);
    const c = blocks[ref];
    if (!c || "unknown" in c) break;
    if (c.type === "NiTransformController") {
      const track = transformTrack(blocks, c as NiSingleInterpController);
      if (track) out.push(track);
    } else if (c.type === "NiVisController") {
      const vc = c as NiSingleInterpController;
      const interp = known<NiBoolInterpolator>(blocks, vc.interpolator, "NiBoolInterpolator");
      if (interp) {
        const data = known<NiBoolData>(blocks, interp.data, "NiBoolData");
        const keys = data && data.keys.keys.length ? data.keys : interp.value;
        out.push({ kind: "visibility", timing: timing(vc), keys });
      }
    }
    ref = "next" in c ? (c as NiTimeController).next : -1;
  }
  return out;
}

/** The texture transform tracks of a texturing property's controller chain. */
export function propertyTracks(blocks: Blocks, property: { controller: Ref }): UvTrack[] {
  const out: UvTrack[] = [];
  const seen = new Set<Ref>();
  for (let ref = property.controller; ref >= 0 && !seen.has(ref);) {
    seen.add(ref);
    const c = blocks[ref];
    if (!c || "unknown" in c) break;
    if (c.type === "NiTextureTransformController") {
      const tc = c as NiTextureTransformController;
      const interp = known<NiFloatInterpolator>(blocks, tc.interpolator, "NiFloatInterpolator");
      if (interp) {
        const data = known<NiFloatData>(blocks, interp.data, "NiFloatData");
        const keys = data && data.keys.keys.length ? data.keys : interp.value;
        out.push({
          kind: "uv",
          timing: timing(tc),
          slot: tc.textureSlot,
          operation: tc.operation,
          keys,
        });
      }
    }
    ref = "next" in c ? (c as NiTimeController).next : -1;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Evaluation

/**
 * The controller's time for scene time `time`: time · frequency + phase, then looped, bounced or
 * clamped over start..stop by the cycle type. A span of zero holds the start.
 */
export function controllerTime(t: AnimationTiming, time: number): number {
  const scaled = time * t.frequency + t.phase;
  const span = t.stop - t.start;
  if (span <= 0) return t.start;
  switch (t.cycle) {
    case CycleType.LOOP: {
      const u = (scaled - t.start) % span;
      return t.start + (u < 0 ? u + span : u);
    }
    case CycleType.REVERSE: {
      const u = (scaled - t.start) % (2 * span);
      const w = u < 0 ? u + 2 * span : u;
      return t.start + (w <= span ? w : 2 * span - w);
    }
    default:
      return Math.min(Math.max(scaled, t.start), t.stop);
  }
}

/** The keys around `time` and the place between them, or a single key outside the range. */
function bracket<T>(keys: readonly Key<T>[], time: number): [Key<T>, Key<T>, number] {
  const first = keys[0]!;
  if (time <= first.time || keys.length === 1) return [first, first, 0];
  const last = keys[keys.length - 1]!;
  if (time >= last.time) return [last, last, 0];
  let i = 1;
  while (keys[i]!.time < time) i++;
  const a = keys[i - 1]!;
  const b = keys[i]!;
  return [a, b, (time - a.time) / (b.time - a.time)];
}

/**
 * A float group's value: constant keys step, quadratic keys follow the Hermite curve with the
 * interval-scaled tangents, linear (and TBC, which the PS2 data doesn't use) lerp.
 */
export function sampleFloat(group: KeyGroup<number>, time: number): number {
  if (!group.keys.length) return 0;
  const [a, b, u] = bracket(group.keys, time);
  if (a === b || group.interpolation === KeyType.CONST) return a.value;
  if (group.interpolation === KeyType.QUADRATIC) {
    const u2 = u * u;
    const u3 = u2 * u;
    return (
      (2 * u3 - 3 * u2 + 1) * a.value +
      (-2 * u3 + 3 * u2) * b.value +
      (u3 - 2 * u2 + u) * (a.outTangent ?? 0) +
      (u3 - u2) * (b.inTangent ?? 0)
    );
  }
  return a.value + (b.value - a.value) * u;
}

/** A vector group's value, component by component as `sampleFloat`. */
export function sampleVec3(group: KeyGroup<Vec3>, time: number): Vec3 {
  return [0, 1, 2].map((i) =>
    sampleFloat(
      {
        interpolation: group.interpolation,
        keys: group.keys.map((k) => ({
          time: k.time,
          value: k.value[i]!,
          ...(k.inTangent ? { inTangent: k.inTangent[i]! } : {}),
          ...(k.outTangent ? { outTangent: k.outTangent[i]! } : {}),
        })),
      },
      time,
    ),
  ) as Vec3;
}

/** A boolean group's value: the last key at or before `time`. */
export function sampleBool(group: KeyGroup<boolean>, time: number): boolean {
  if (!group.keys.length) return true;
  let value = group.keys[0]!.value;
  for (const k of group.keys) {
    if (k.time > time) break;
    value = k.value;
  }
  return value;
}

/** Quaternion keys (x, y, z, w): the nearer key's value for constant keys, else a slerp. */
export function sampleQuat(group: KeyGroup<Quat>, time: number): Quat {
  const [a, b, u] = bracket(group.keys, time);
  if (a === b || group.interpolation === KeyType.CONST) return a.value;
  let [bx, by, bz, bw] = b.value;
  const [ax, ay, az, aw] = a.value;
  let dot = ax * bx + ay * by + az * bz + aw * bw;
  if (dot < 0) [bx, by, bz, bw, dot] = [-bx, -by, -bz, -bw, -dot];
  let wa = 1 - u;
  let wb = u;
  if (dot < 0.9995) {
    const angle = Math.acos(dot);
    const sin = Math.sin(angle);
    wa = Math.sin((1 - u) * angle) / sin;
    wb = Math.sin(u * angle) / sin;
  }
  const q: Quat = [wa * ax + wb * bx, wa * ay + wb * by, wa * az + wb * bz, wa * aw + wb * bw];
  const n = Math.hypot(...q) || 1;
  return q.map((v) => v / n) as Quat;
}

/**
 * Euler angles applied X first, then Y, then Z (a column-vector rotation Rz · Ry · Rx; checked on
 * the data: the first keys match the nodes' rest rotations on 455 of 481), as a quaternion (x, y,
 * z, w).
 */
export function eulerQuat(x: number, y: number, z: number): Quat {
  const [cx, sx] = [Math.cos(x / 2), Math.sin(x / 2)];
  const [cy, sy] = [Math.cos(y / 2), Math.sin(y / 2)];
  const [cz, sz] = [Math.cos(z / 2), Math.sin(z / 2)];
  return [
    sx * cy * cz - cx * sy * sz,
    cx * sy * cz + sx * cy * sz,
    cx * cy * sz - sx * sy * cz,
    cx * cy * cz + sx * sy * sz,
  ];
}

/** A transform track's pose at scene time `time`; null parts are left as they are. */
export function sampleTransform(
  track: TransformTrack,
  time: number,
): { translation: Vec3 | null; rotation: Quat | null; scale: number | null } {
  const t = controllerTime(track.timing, time);
  const tr = track.translation;
  const translation = tr === null ? null : Array.isArray(tr) ? tr : sampleVec3(tr, t);
  const r = track.rotation;
  const rotation =
    r === null
      ? null
      : "fixed" in r
        ? r.fixed
        : "euler" in r
          ? eulerQuat(...(r.euler.map((g) => sampleFloat(g, t)) as Vec3))
          : sampleQuat(r.quaternions, t);
  const s = track.scale;
  const scale = s === null ? null : typeof s === "number" ? s : sampleFloat(s, t);
  return { translation, rotation, scale };
}

/** A visibility track's value at scene time `time`. */
export function sampleVisibility(track: VisibilityTrack, time: number): boolean {
  return typeof track.keys === "boolean"
    ? track.keys
    : sampleBool(track.keys, controllerTime(track.timing, time));
}

/** A texture transform track's value at scene time `time`. */
export function sampleUv(track: UvTrack, time: number): number {
  return typeof track.keys === "number"
    ? track.keys
    : sampleFloat(track.keys, controllerTime(track.timing, time));
}

// ---------------------------------------------------------------------------------------------
// Texture transforms

/** A texture slot's transform (`TexDesc` with a transform), which UV tracks change part by part. */
export interface TextureTransform {
  /** The texturing property's slot: 0 base, 1 dark, 2 detail, 3 gloss, 4 glow, 5 bump. */
  slot: number;
  translation: [number, number];
  scale: [number, number];
  rotation: number;
  center: [number, number];
}

const SLOT_NAMES = ["base", "dark", "detail", "gloss", "glow", "bump"] as const;

/** The transforms of a texturing property's slots in `slots` (identity where none is stored). */
export function textureTransforms(
  property: Pick<NiTexturingProperty, (typeof SLOT_NAMES)[number]>,
  slots: Iterable<number>,
): TextureTransform[] {
  return [...new Set(slots)].map((slot) => {
    const t = SLOT_NAMES[slot] ? property[SLOT_NAMES[slot]]?.transform : null;
    return {
      slot,
      translation: t ? [...t.translation] : [0, 0],
      scale: t ? [...t.scale] : [1, 1],
      rotation: t?.rotation ?? 0,
      center: t ? [...t.center] : [0.5, 0.5],
    };
  });
}

/** A transform with the UV tracks' values at scene time `time` written over its parts. */
export function sampleTextureTransform(
  rest: TextureTransform,
  tracks: readonly UvTrack[],
  time: number,
): TextureTransform {
  const out: TextureTransform = {
    ...rest,
    translation: [...rest.translation],
    scale: [...rest.scale],
  };
  for (const track of tracks) {
    if (track.slot !== rest.slot) continue;
    const v = sampleUv(track, time);
    switch (track.operation) {
      case TextureTransformMember.TRANSLATE_U:
        out.translation[0] = v;
        break;
      case TextureTransformMember.TRANSLATE_V:
        out.translation[1] = v;
        break;
      case TextureTransformMember.ROTATE:
        out.rotation = v;
        break;
      case TextureTransformMember.SCALE_U:
        out.scale[0] = v;
        break;
      case TextureTransformMember.SCALE_V:
        out.scale[1] = v;
        break;
    }
  }
  return out;
}

/**
 * The UV matrix of a texture transform, as the "Maya" method composes it (the only method in the
 * PS2 data): uv' = C · R · C⁻¹ · T · S · uv, with C the centre. Returned as the 3×3 matrix's rows
 * [a, b, c, d, e, f] for u' = a·u + b·v + c, v' = d·u + e·v + f. The rotation's direction isn't
 * confirmed (see docs/formats/nif.md#animation).
 */
export function textureMatrix(
  t: TextureTransform,
): [number, number, number, number, number, number] {
  const cos = Math.cos(t.rotation);
  const sin = Math.sin(t.rotation);
  const [su, sv] = t.scale;
  const [cu, cv] = t.center;
  // R applied to (S·uv + T − C), then + C.
  const ou = t.translation[0] - cu;
  const ov = t.translation[1] - cv;
  return [
    cos * su,
    -sin * sv,
    cos * ou - sin * ov + cu,
    sin * su,
    cos * sv,
    sin * ou + cos * ov + cv,
  ];
}
