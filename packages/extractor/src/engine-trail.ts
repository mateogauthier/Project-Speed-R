// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A car model's locators. The engine trail outlets: the `ENGINETRAIL_LOCATORS` node (read by `0x004c6c90`)
 * holds one child per outlet (`OUTLET_1`, …), each with locator nodes in a ring around the
 * exhaust. The extractor writes them as `<model>.trail.json` (model space, metres, Y-up, the car
 * facing −Z), from the PS2 model even when the Wii one replaces it, since the Wii models leave the
 * locators out. And the wheels (`WHEEL_LOCATORS`), which the tyre trails start from, written as
 * `<model>.wheels.json`.
 */

import type { nif } from "@speed-r/formats";

export interface TrailOutlet {
  name: string;
  /** The ring's locators, in model space. */
  points: [number, number, number][];
  /** Their centre. */
  centre: [number, number, number];
}

type Node = {
  type: string;
  name?: string;
  translation?: number[];
  rotation?: number[];
  scale?: number;
  children?: number[];
};

/** A point in a node's space, in the model's, for the blocks of a parsed NIF. */
function modelSpace(blocks: Node[]) {
  const parent = new Map<number, number>();
  blocks.forEach((b, i) => b.children?.forEach((c) => c >= 0 && parent.set(c, i)));
  // A point in a node's space, in the model's: each node turns, scales and moves it (the
  // rotation stored row by row for column vectors, as nif-to-gltf.ts reads it).
  const toModel = (index: number, p: [number, number, number]): [number, number, number] => {
    let v = p;
    for (let i: number | undefined = index; i !== undefined; i = parent.get(i)) {
      const n = blocks[i]!;
      const r = n.rotation ?? [1, 0, 0, 0, 1, 0, 0, 0, 1];
      const s = n.scale ?? 1;
      const t = n.translation ?? [0, 0, 0];
      v = [
        s * (r[0]! * v[0] + r[1]! * v[1] + r[2]! * v[2]) + t[0]!,
        s * (r[3]! * v[0] + r[4]! * v[1] + r[5]! * v[2]) + t[1]!,
        s * (r[6]! * v[0] + r[7]! * v[1] + r[8]! * v[2]) + t[2]!,
      ];
    }
    return v;
  };
  return toModel;
}

/** The outlets of a parsed NIF, or none. */
export function engineTrailOutlets(file: ReturnType<typeof nif.parseNif>): TrailOutlet[] {
  const blocks = file.blocks as unknown as Node[];
  const toModel = modelSpace(blocks);
  const group = blocks.findIndex((b) => b.name === "ENGINETRAIL_LOCATORS");
  if (group < 0) return [];
  const outlets: TrailOutlet[] = [];
  for (const o of blocks[group]!.children ?? []) {
    const outlet = blocks[o];
    if (!outlet) continue;
    const points = (outlet.children ?? [])
      .filter((c) => c >= 0 && blocks[c])
      .map((c) => toModel(c, [0, 0, 0]));
    if (!points.length) continue;
    const centre = [0, 1, 2].map(
      (k) => points.reduce((sum, p) => sum + p[k]!, 0) / points.length,
    ) as [number, number, number];
    outlets.push({ name: outlet.name ?? `OUTLET_${outlets.length + 1}`, points, centre });
  }
  return outlets;
}

/** The wheels' places in model space, from `WHEEL_LOCATORS` (read by `0x004e9910`). */
export interface WheelLocators {
  front_left: [number, number, number];
  front_right: [number, number, number];
  back_left: [number, number, number];
  back_right: [number, number, number];
}

/** The order the tyre trails use (`0x00577f30`). */
export const WHEEL_LOCATOR_NAMES = [
  "front_left",
  "front_right",
  "back_left",
  "back_right",
] as const;

/**
 * The four wheel locators of a parsed NIF, or null when the model hasn't all four (the original
 * then draws no tyre trails).
 */
export function wheelLocators(file: ReturnType<typeof nif.parseNif>): WheelLocators | null {
  const blocks = file.blocks as unknown as Node[];
  const group = blocks.find((b) => b.name === "WHEEL_LOCATORS");
  if (!group) return null;
  const toModel = modelSpace(blocks);
  const out: Partial<WheelLocators> = {};
  for (const c of group.children ?? []) {
    const name = blocks[c]?.name as keyof WheelLocators | undefined;
    if (c >= 0 && name && WHEEL_LOCATOR_NAMES.includes(name)) out[name] = toModel(c, [0, 0, 0]);
  }
  return WHEEL_LOCATOR_NAMES.every((n) => out[n]) ? (out as WheelLocators) : null;
}
