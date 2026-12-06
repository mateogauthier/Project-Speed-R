// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import * as THREE from "three";
import { decodePhysics, decodeTrackLayout, parseXds, type PhysicsShape } from "@speed-r/formats";
import { loadRapier, shapeCollider, TrackGuide } from "../src/index.ts";

/** A world holding only the given shapes. */
async function worldWith(shapes: PhysicsShape[]) {
  const rapier = await loadRapier();
  const world = new rapier.World({ x: 0, y: 0, z: 0 });
  for (const s of shapes) {
    const desc = shapeCollider(rapier, s);
    if (desc) world.createCollider(desc);
  }
  world.step(); // builds the query structures
  return { rapier, world };
}

const solidAt = (world: Awaited<ReturnType<typeof worldWith>>["world"], p: number[]) => {
  let hit = false;
  world.intersectionsWithPoint({ x: p[0]!, y: p[1]!, z: p[2]! }, () => {
    hit = true;
    return false;
  });
  return hit;
};

describe("shapeCollider", () => {
  it("builds boxes from their full size", async () => {
    const { world } = await worldWith([
      { type: "BOX", material: "", size: [2, 4, 6], rotation: [0, 0, 0], position: [0, 0, 0] },
    ]);
    expect(solidAt(world, [0.9, 1.9, 2.9])).toBe(true);
    expect(solidAt(world, [1.1, 0, 0])).toBe(false);
    expect(solidAt(world, [0, 0, 3.1])).toBe(false);
  });

  it("lays capsules along local Z", async () => {
    const { world } = await worldWith([
      {
        type: "CAPSULE",
        material: "",
        radius: 1,
        height: 4,
        rotation: [0, 0, 0],
        position: [0, 0, 0],
      },
    ]);
    expect(solidAt(world, [0, 0, 2.9])).toBe(true);
    expect(solidAt(world, [0, 2.9, 0])).toBe(false);
  });
});

const PS2 = resolve(import.meta.dirname, "../../../extracted/ps2-raw/zip/ps2_ps2");

describe.skipIf(!existsSync(PS2))(
  "environment physics against the driving lines (PS2 data)",
  () => {
    const TRACKS = ["t01", "t02", "t03", "t04", "t05", "t06"];
    const shapesOf = (track: string) => {
      const dir = resolve(PS2, "tracks", track, "physics");
      return readdirSync(dir).flatMap(
        (f) => decodePhysics(parseXds(readFileSync(resolve(dir, f)))).shapes,
      );
    };
    /** Each layout's driving-line samples as [position, up, side] vectors. */
    const lines = (track: string) => {
      const layout = decodeTrackLayout(
        parseXds(readFileSync(resolve(PS2, `tracks/${track}/${track}.xds`))),
      );
      return ["short", "medium", "long"].map((variant) => ({
        variant,
        samples: TrackGuide.fromLayout(layout, variant).samples.map((s) => {
          const up = new THREE.Vector3(...s.up);
          const side = new THREE.Vector3().crossVectors(new THREE.Vector3(...s.forward), up);
          return { position: new THREE.Vector3(...s.position), up, side };
        }),
      }));
    };

    it("leaves car height above every driving line clear of boxes and capsules", async () => {
      for (const track of TRACKS) {
        const { world } = await worldWith(
          shapesOf(track).filter((s) => s.type === "BOX" || s.type === "CAPSULE"),
        );
        for (const { variant, samples } of lines(track)) {
          let blocked = 0;
          for (const { position, up, side } of samples) {
            for (const offset of [-3, 0, 3]) {
              const at = (h: number) =>
                position.clone().addScaledVector(up, h).addScaledVector(side, offset).toArray();
              if (solidAt(world, at(2)) && solidAt(world, at(3.5))) blocked++;
            }
          }
          expect(blocked, `${track} ${variant}`).toBe(0);
        }
        world.free();
      }
    });

    it("keeps the terrain below the road", async () => {
      let blocked = 0;
      for (const track of TRACKS) {
        const { rapier, world } = await worldWith(
          shapesOf(track).filter((s) => s.type === "HEIGHTFIELD"),
        );
        for (const { samples } of lines(track)) {
          for (const { position } of samples) {
            const ray = new rapier.Ray(
              { x: position.x, y: position.y + 0.5, z: position.z },
              { x: 0, y: 1, z: 0 },
            );
            // Terrain within a car's height above the road would block it.
            if (world.castRay(ray, 3.5, true)) blocked++;
          }
        }
        world.free();
      }
      // A few samples at tunnel mouths, out of tens of thousands.
      expect(blocked).toBeLessThan(15);
    });
  },
);
