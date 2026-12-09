// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * A car model's engine trail outlets: the `ENGINETRAIL_LOCATORS` node (read by `0x004c6c90`)
 * holds one child per outlet (`OUTLET_1`, …), each with locator nodes in a ring around the
 * exhaust. The extractor writes them as `<model>.trail.json` (model space, metres, Y-up, the car
 * facing −Z), from the PS2 model even when the Wii one replaces it, since the Wii models leave the
 * locators out.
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

/** The outlets of a parsed NIF, or none. */
export function engineTrailOutlets(file: ReturnType<typeof nif.parseNif>): TrailOutlet[] {
  const blocks = file.blocks as unknown as Node[];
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
