// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import {
  heightfieldPoint,
  rotationMatrix,
  type PhysicsObject,
  type PhysicsShape,
  type Vec3,
} from "@speed-r/formats";
import { GltfBuilder } from "./gltf.ts";

type Color = [number, number, number];

/**
 * Wireframe debug geometry for an environment physics file, for checking the collision shapes
 * against the visible scenery in the viewer.
 */
export function physicsDebugGlb(physics: PhysicsObject, color: Color): Uint8Array {
  const positions: number[] = [];
  const segment = (a: Vec3, b: Vec3) => positions.push(...a, ...b);
  for (const shape of physics.shapes) addShape(shape, segment);

  const gltf = new GltfBuilder();
  gltf.useExtension("KHR_materials_unlit");
  gltf.materials.push({
    name: physics.name,
    pbrMetallicRoughness: { baseColorFactor: [...color, 1], metallicFactor: 0, roughnessFactor: 1 },
    extensions: { KHR_materials_unlit: {} },
  });
  if (positions.length) {
    gltf.meshes.push({
      name: physics.name,
      primitives: [
        {
          attributes: { POSITION: gltf.addFloatAccessor(Float32Array.from(positions), 3, true) },
          material: 0,
          mode: 1, // LINES
        },
      ],
    });
  }
  const node = gltf.addNode(
    positions.length ? { name: physics.name, mesh: 0 } : { name: physics.name },
  );
  return gltf.toGlb([node]);
}

function transform(position: Vec3, rotation: Vec3): (p: Vec3) => Vec3 {
  const m = rotationMatrix(rotation);
  return ([x, y, z]) => [
    position[0] + m[0]! * x + m[1]! * y + m[2]! * z,
    position[1] + m[3]! * x + m[4]! * y + m[5]! * z,
    position[2] + m[6]! * x + m[7]! * y + m[8]! * z,
  ];
}

/** Circle of `radius` in the plane spanned by local axes `u` and `v`, centred at `center`. */
function circle(center: Vec3, radius: number, axisU: number, axisV: number): Vec3[] {
  return Array.from({ length: 25 }, (_, i) => {
    const a = (i / 24) * Math.PI * 2;
    const p: Vec3 = [...center];
    p[axisU] = center[axisU]! + Math.cos(a) * radius;
    p[axisV] = center[axisV]! + Math.sin(a) * radius;
    return p;
  });
}

function addShape(shape: PhysicsShape, segment: (a: Vec3, b: Vec3) => void): void {
  const polyline = (points: Vec3[], to: (p: Vec3) => Vec3) => {
    for (let i = 1; i < points.length; i++) segment(to(points[i - 1]!), to(points[i]!));
  };
  switch (shape.type) {
    case "BOX": {
      const to = transform(shape.position, shape.rotation);
      const [hx, hy, hz] = shape.size.map((s) => s / 2) as Vec3;
      const c = (i: number): Vec3 => [i & 1 ? hx : -hx, i & 2 ? hy : -hy, i & 4 ? hz : -hz];
      for (const [a, b] of [
        [0, 1],
        [2, 3],
        [4, 5],
        [6, 7],
        [0, 2],
        [1, 3],
        [4, 6],
        [5, 7],
        [0, 4],
        [1, 5],
        [2, 6],
        [3, 7],
      ] as const) {
        segment(to(c(a)), to(c(b)));
      }
      break;
    }
    case "CAPSULE": {
      const to = transform(shape.position, shape.rotation);
      const h = shape.height / 2;
      const r = shape.radius;
      // The capsule's axis is local Z.
      polyline(circle([0, 0, h], r, 0, 1), to);
      polyline(circle([0, 0, -h], r, 0, 1), to);
      polyline(
        circle([0, 0, 0], r, 0, 2).map(([x, y, z]) => [x, y, z + Math.sign(z) * h] as Vec3),
        to,
      );
      polyline(
        circle([0, 0, 0], r, 1, 2).map(([x, y, z]) => [x, y, z + Math.sign(z) * h] as Vec3),
        to,
      );
      break;
    }
    case "SPHERE": {
      const to = transform(shape.position, [0, 0, 0]);
      for (const [u, v] of [
        [0, 1],
        [0, 2],
        [1, 2],
      ] as const)
        polyline(circle([0, 0, 0], shape.radius, u, v), to);
      break;
    }
    case "CONVEX":
      for (const [a, b, c] of shape.triangles) {
        const [pa, pb, pc] = [shape.vertices[a], shape.vertices[b], shape.vertices[c]];
        if (!pa || !pb || !pc) continue;
        segment(pa, pb);
        segment(pb, pc);
        segment(pc, pa);
      }
      break;
    case "HEIGHTFIELD":
      for (let r = 0; r < shape.rows; r++) {
        for (let c = 0; c < shape.columns; c++) {
          const p = heightfieldPoint(shape, c, r);
          if (c + 1 < shape.columns) segment(p, heightfieldPoint(shape, c + 1, r));
          if (r + 1 < shape.rows) segment(p, heightfieldPoint(shape, c, r + 1));
        }
      }
      break;
  }
}
