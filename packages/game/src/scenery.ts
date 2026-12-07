// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The track's scenery as the original treats it. Its environment physics loader (`0x003fb6c0`)
 * gives each shape a collision category from the file's resource name in physics_resources.xml,
 * and the contact callback (`0x0043ae70`) acts on that category when a car touches the shape
 * (docs/executable/vehicle-handling.md#contacts-0x0043ae70, docs/formats/physics.md).
 */

import { physicsFileKey, type PhysicsObject, type PhysicsResource } from "@speed-r/formats";

/**
 * - `water` (`WATER`, category `0x10000000`): not solid; it only marks the car as splashing.
 * - `concrete` (`CONCRETE`, `0x20000000`): solid, no friction, bounce 0.5.
 * - `nohurt` (`NOHURT`, `0x80000000`): solid, no friction, a soft contact.
 * - `wreck` (any other name, `0x40000000`): solid, no friction, bounce 0.5, and touching it
 *   wrecks the car. Plain props and the terrain heightfields are this kind.
 */
export type SceneryKind = "water" | "concrete" | "nohurt" | "wreck";

/** One environment physics file of a track, with how the original treats it. */
export interface Scenery {
  physics: PhysicsObject;
  kind: SceneryKind;
}

/**
 * The kind of scenery a resource name gives (`0x003fb6c0`): the name's start, case and all, is
 * tested against `WATER`, then `CONCRETE`, then `NOHURT`.
 */
export function sceneryKind(resourceName: string): SceneryKind {
  if (resourceName.startsWith("WATER")) return "water";
  if (resourceName.startsWith("CONCRETE")) return "concrete";
  if (resourceName.startsWith("NOHURT")) return "nohurt";
  return "wreck";
}

/**
 * The scenery of a track: the files its resource list names, found in `files` by
 * `physicsFileKey` (a file the list doesn't name isn't loaded, as in the original).
 */
export function sceneryFromResources(
  resources: readonly PhysicsResource[],
  files: ReadonlyMap<string, PhysicsObject>,
): Scenery[] {
  const scenery: Scenery[] = [];
  for (const r of resources) {
    const physics = files.get(physicsFileKey(r.path));
    if (physics) scenery.push({ physics, kind: sceneryKind(r.name) });
  }
  return scenery;
}
