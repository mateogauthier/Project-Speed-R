// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import type RAPIER from "@dimforge/rapier3d-compat";
import * as THREE from "three";
import {
  heightfieldPoint,
  rotationMatrix,
  type PhysicsObject,
  type PhysicsShape,
  type Vec3,
} from "@speed-r/formats";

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
}

/** Collision groups: the road surface, everything else in the environment, and cars. */
export const GROUP_ROAD = 0x0001;
export const GROUP_ENVIRONMENT = 0x0002;
export const GROUP_CAR = 0x0004;

/** Packs Rapier interaction groups (membership in the high 16 bits, filter in the low 16). */
export const groups = (member: number, filter: number) => ((member << 16) | filter) >>> 0;

/**
 * Creates a physics world with no global gravity (cars apply their own, along the road's up
 * vector) and adds the track's static colliders.
 */
export function createTrackWorld(
  rapier: Rapier,
  road: readonly CollisionMesh[],
  environment: readonly PhysicsObject[] = [],
): RAPIER.World {
  const world = new rapier.World({ x: 0, y: 0, z: 0 });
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
  for (const object of environment) {
    for (const shape of object.shapes) {
      const desc = shapeCollider(rapier, shape);
      if (desc) {
        world.createCollider(
          desc.setFriction(0.2).setCollisionGroups(groups(GROUP_ENVIRONMENT, 0xffff)),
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
