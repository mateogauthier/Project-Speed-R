// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import {
  heightfieldPoint,
  rotationMatrix,
  type PhysicsObject,
  type PhysicsShape,
  type Vec3,
} from "@speed-r/formats";
import { RoadSurface } from "./road-u.ts";
import type { Scenery } from "./scenery.ts";

export type Rapier = typeof RAPIER;

let ready: Promise<Rapier> | undefined;

/**
 * Loads the Rapier WASM module once. Imported dynamically so bundlers put the (large) physics
 * module in its own chunk.
 */
export function loadRapier(): Promise<Rapier> {
  return (ready ??= import("@dimforge/rapier3d-compat").then(async ({ default: rapier }) => {
    await rapier.init();
    return rapier;
  }));
}

/** Triangle mesh in world space. */
export interface CollisionMesh {
  positions: Float32Array;
  indices: Uint32Array;
  /**
   * The road's texture U per vertex, as exported (glTF `TEXCOORD_0`). It gives the position
   * across the road that the original's edge code reads (road-u.ts); NaN where a vertex has none.
   */
  textureU?: Float32Array;
}

/** The road surfaces of the worlds made by `createTrackWorld`, for `roadSurface`. */
const surfaces = new WeakMap<RAPIER.World, RoadSurface>();

/**
 * The road's surface with its cross-section coordinate `u` (road-u.ts), when the road meshes
 * given to `createTrackWorld` carried texture U; else undefined.
 */
export const roadSurface = (world: RAPIER.World): RoadSurface | undefined => surfaces.get(world);

/**
 * Collision groups: the road surface, the scenery other than terrain, cars' capsules, the two
 * spheres with which a car touches the scenery, and the terrain heightfields. Scenery that
 * wrecks a car on contact is also in `GROUP_WRECKS`. As in the original (`0x0043a3d0`), a car's
 * capsules touch only the road and other cars, and only its scenery spheres touch the scenery.
 */
export const GROUP_ROAD = 0x0001;
export const GROUP_ENVIRONMENT = 0x0002;
export const GROUP_CAR = 0x0004;
export const GROUP_WRECKS = 0x0008;
export const GROUP_CAR_SCENERY = 0x0010;
export const GROUP_TERRAIN = 0x0020;
/** Scenery of the concrete kind (`0x20000000`), whose contacts the car's impacts read. */
export const GROUP_CONCRETE = 0x0040;
/** The track's obstacles (`0x20000`): their contacts with the cars' capsules are decided per hit. */
export const GROUP_OBSTACLE = 0x0080;

/** Restitution of the original's scenery contacts that bounce (`0x0043ae70`). */
const SCENERY_BOUNCE = 0.5;

/** Packs Rapier interaction groups (membership in the high 16 bits, filter in the low 16). */
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

/**
 * Creates a physics world with no global gravity (cars apply their own, along the road's up
 * vector) and adds the track's static colliders: the road, and the scenery as the original's
 * contact callback treats each kind (`Scenery`). None of them has friction there; Rapier has no
 * per-contact softness, so `nohurt` scenery is an ordinary hard contact here.
 */
export function createTrackWorld(
  rapier: Rapier,
  road: readonly CollisionMesh[],
  scenery: readonly Scenery[] = [],
): RAPIER.World {
  const world = new rapier.World({ x: 0, y: 0, z: 0 });
  const roadU = RoadSurface.fromMeshes(road);
  if (roadU) surfaces.set(world, roadU);
  const ground = world.createRigidBody(rapier.RigidBodyDesc.fixed());
  for (const mesh of road) {
    if (mesh.indices.length < 3) continue;
    world.createCollider(
      // Fixing internal edges stops boxes sliding over the mesh from snagging on triangle seams.
      rapier.ColliderDesc.trimesh(
        mesh.positions,
        mesh.indices,
        rapier.TriMeshFlags.FIX_INTERNAL_EDGES_TWO_SIDED,
      )
        .setFriction(0.3)
        .setCollisionGroups(groups(GROUP_ROAD, 0xffff)),
      ground,
    );
  }
  for (const { physics, kind } of scenery) {
    const bounce = kind === "wreck" || kind === "concrete" ? SCENERY_BOUNCE : 0;
    for (const shape of physics.shapes) {
      const surface = shape.type === "HEIGHTFIELD" ? GROUP_TERRAIN : GROUP_ENVIRONMENT;
      const member =
        kind === "wreck"
          ? surface | GROUP_WRECKS
          : kind === "concrete"
            ? surface | GROUP_CONCRETE
            : surface;
      const desc = shapeCollider(rapier, shape);
      if (desc) {
        world.createCollider(
          desc
            .setSensor(kind === "water")
            .setFriction(0)
            .setFrictionCombineRule(rapier.CoefficientCombineRule.Min)
            .setRestitution(bounce)
            .setRestitutionCombineRule(rapier.CoefficientCombineRule.Max)
            .setCollisionGroups(groups(member, 0xffff)),
          ground,
        );
      }
    }
  }
  return world;
}

const matrix = new THREE.Matrix4();
const quaternion = new THREE.Quaternion();

/** Turns local Y onto local Z (a quarter turn about X). */
const CAPSULE_TO_Z = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(1, 0, 0),
  Math.PI / 2,
);

/** The shape's rotation as a quaternion, optionally after a local rotation `pre`. */
function rotation(r: Vec3, pre?: THREE.Quaternion): RAPIER.Rotation {
  const m = rotationMatrix(r);
  matrix.set(m[0]!, m[1]!, m[2]!, 0, m[3]!, m[4]!, m[5]!, 0, m[6]!, m[7]!, m[8]!, 0, 0, 0, 0, 1);
  quaternion.setFromRotationMatrix(matrix);
  if (pre) quaternion.multiply(pre);
  return { x: quaternion.x, y: quaternion.y, z: quaternion.z, w: quaternion.w };
}

/** Collider for one environment physics shape (see docs/formats/physics.md). */
export function shapeCollider(rapier: Rapier, shape: PhysicsShape): RAPIER.ColliderDesc | null {
  switch (shape.type) {
    case "BOX": {
      const [x, y, z] = shape.size.map((s) => Math.max(Math.abs(s) / 2, 0.01));
      return rapier.ColliderDesc.cuboid(x!, y!, z!)
        .setTranslation(...shape.position)
        .setRotation(rotation(shape.rotation));
    }
    case "CAPSULE":
      // Rapier's capsules lie along Y; the game's lie along local Z.
      return rapier.ColliderDesc.capsule(Math.max(shape.height / 2, 0), shape.radius)
        .setTranslation(...shape.position)
        .setRotation(rotation(shape.rotation, CAPSULE_TO_Z));
    case "SPHERE":
      return rapier.ColliderDesc.ball(shape.radius).setTranslation(...shape.position);
    case "CONVEX":
      return rapier.ColliderDesc.convexHull(Float32Array.from(shape.vertices.flat()));
    case "HEIGHTFIELD": {
      // Built as a triangle mesh so the decoded grid convention (corner origin, rotation) applies
      // exactly as in the debug overlays.
      const { columns, rows } = shape;
      const positions = new Float32Array(columns * rows * 3);
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < columns; c++)
          positions.set(heightfieldPoint(shape, c, r), (r * columns + c) * 3);
      }
      const indices = new Uint32Array((columns - 1) * (rows - 1) * 6);
      let k = 0;
      for (let r = 0; r < rows - 1; r++) {
        for (let c = 0; c < columns - 1; c++) {
          const i = r * columns + c;
          indices.set([i, i + columns, i + 1, i + 1, i + columns, i + columns + 1], k);
          k += 6;
        }
      }
      return rapier.ColliderDesc.trimesh(positions, indices);
    }
  }
}

/** Restores typed arrays in physics data loaded from JSON (`samples` is a plain array there). */
export function physicsFromJson(json: PhysicsObject): PhysicsObject {
  return {
    ...json,
    shapes: json.shapes.map((s) =>
      s.type === "HEIGHTFIELD" ? { ...s, samples: Int16Array.from(s.samples) } : s,
    ),
  };
}
