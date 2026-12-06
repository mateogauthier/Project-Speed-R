// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * Environment physics files (`tracks/tNN/physics/*.xds`): collision shapes for the track
 * surroundings (props, walls, terrain). See docs/formats/physics.md.
 */

import type { XdsFile, XdsMember, XdsObject } from "./xds.ts";
import type { Vec3 } from "./xds-track.ts";

interface ShapeBase {
  /** Second string of the shape; empty in all PS2 data (probably a material name). */
  material: string;
}

export interface BoxShape extends ShapeBase {
  type: "BOX";
  /** Full edge lengths along the box's local axes (not half extents). */
  size: Vec3;
  /** Euler angles in radians (see `rotationMatrix` for the order). */
  rotation: Vec3;
  position: Vec3;
}

export interface CapsuleShape extends ShapeBase {
  type: "CAPSULE";
  radius: number;
  /** Length of the cylindrical part, along the local Z axis. */
  height: number;
  rotation: Vec3;
  position: Vec3;
}

export interface SphereShape extends ShapeBase {
  type: "SPHERE";
  radius: number;
  position: Vec3;
}

export interface ConvexShape extends ShapeBase {
  type: "CONVEX";
  /** World-space vertices. */
  vertices: Vec3[];
  /** Vertex indices, three per triangle. */
  triangles: [number, number, number][];
}

export interface HeightfieldShape extends ShapeBase {
  type: "HEIGHTFIELD";
  /** Samples along X and Z. */
  columns: number;
  rows: number;
  /**
   * Signed 16-bit height samples, row-major (`rows × columns`); height is
   * `position.y + sample × heightScale` (before rotation). Signed like PhysX heightfield samples:
   * reading them unsigned makes the terrain far rougher.
   */
  samples: Int16Array;
  /** World size along X and Z. */
  sizeX: number;
  sizeZ: number;
  /** World height per sample unit. */
  heightScale: number;
  rotation: Vec3;
  /** Corner of the grid (sample [0, 0] at height 0). */
  position: Vec3;
}

export type PhysicsShape = BoxShape | CapsuleShape | SphereShape | ConvexShape | HeightfieldShape;

export interface PhysicsObject {
  name: string;
  shapes: PhysicsShape[];
  /** Shape types this decoder doesn't know (kept by name for reporting). */
  unknownShapes: string[];
}

const SHAPE_SIZE = 100;

function arrays(o: XdsObject): Extract<XdsMember, { kind: "array" }>[] {
  return o.members.filter((m): m is Extract<XdsMember, { kind: "array" }> => m.kind === "array");
}

function strings(o: XdsObject): string[] {
  return o.members.flatMap((m) => (m.kind === "string" ? [m.value] : []));
}

/** Decodes an environment physics file. */
export function decodePhysics(file: XdsFile): PhysicsObject {
  const le = file.header.littleEndian;
  const root = file.sections[0]?.objects[0];
  if (!root || root.raw.length !== 52) throw new Error("physics: unexpected root object");
  const [name = ""] = strings(root);
  const shapeList = arrays(root)[1];
  const shapes: PhysicsShape[] = [];
  const unknownShapes: string[] = [];

  for (const s of shapeList?.elements ?? []) {
    if (s.raw.length !== SHAPE_SIZE) throw new Error(`physics shape is ${s.raw.length} bytes`);
    const v = new DataView(s.raw.buffer, s.raw.byteOffset, s.raw.byteLength);
    const f = (o: number) => v.getFloat32(o, le);
    const vec = (o: number): Vec3 => [f(o), f(o + 4), f(o + 8)];
    const [type = "", material = ""] = strings(s);
    const lists = arrays(s);
    switch (type) {
      case "BOX":
        shapes.push({ type, material, size: vec(64), rotation: vec(76), position: vec(88) });
        break;
      case "CAPSULE":
        shapes.push({
          type,
          material,
          radius: f(56),
          height: f(60),
          rotation: vec(76),
          position: vec(88),
        });
        break;
      case "SPHERE":
        shapes.push({ type, material, radius: f(56), position: vec(88) });
        break;
      case "CONVEX": {
        const [triangleList, vertexList] = lists;
        const triangles = (triangleList?.elements ?? []).map((t) => {
          const tv = new DataView(t.raw.buffer, t.raw.byteOffset, t.raw.byteLength);
          return [tv.getUint16(0, le), tv.getUint16(2, le), tv.getUint16(4, le)] as [
            number,
            number,
            number,
          ];
        });
        const vertices = (vertexList?.elements ?? []).map((p) => {
          const pv = new DataView(p.raw.buffer, p.raw.byteOffset, p.raw.byteLength);
          return [pv.getFloat32(0, le), pv.getFloat32(4, le), pv.getFloat32(8, le)] as Vec3;
        });
        shapes.push({ type, material, vertices, triangles });
        break;
      }
      case "HEIGHTFIELD": {
        const columns = v.getUint32(24, le);
        const rows = v.getUint32(28, le);
        const sampleList = lists[3]?.elements ?? [];
        if (sampleList.length !== rows * columns) {
          throw new Error(`heightfield: ${sampleList.length} samples for ${columns}×${rows}`);
        }
        const samples = Int16Array.from(sampleList, (e) =>
          new DataView(e.raw.buffer, e.raw.byteOffset, 2).getInt16(0, le),
        );
        shapes.push({
          type,
          material,
          columns,
          rows,
          samples,
          sizeX: f(64),
          heightScale: f(68),
          sizeZ: f(72),
          rotation: vec(76),
          position: vec(88),
        });
        break;
      }
      default:
        unknownShapes.push(type);
    }
  }
  return { name, shapes, unknownShapes };
}

/**
 * Rotation matrix (row-major 3×3) for a shape's Euler angles, applied as X, then Y, then Z
 * (R = Rz · Ry · Rx on column vectors).
 */
export function rotationMatrix([x, y, z]: Vec3): number[] {
  const [cx, sx, cy, sy, cz, sz] = [
    Math.cos(x),
    Math.sin(x),
    Math.cos(y),
    Math.sin(y),
    Math.cos(z),
    Math.sin(z),
  ];
  return [
    cy * cz,
    sx * sy * cz - cx * sz,
    cx * sy * cz + sx * sz,
    cy * sz,
    sx * sy * sz + cx * cz,
    cx * sy * sz - sx * cz,
    -sy,
    sx * cy,
    cx * cy,
  ];
}

/** World position of heightfield sample (column `c`, row `r`). */
export function heightfieldPoint(hf: HeightfieldShape, c: number, r: number): Vec3 {
  // The position is the grid corner before rotation, and the rotation turns the whole field
  // (position included) about the world origin; see docs/formats/physics.md.
  const h = hf.samples[r * hf.columns + c]! * hf.heightScale;
  const p: Vec3 = [
    hf.position[0] + (c / (hf.columns - 1)) * hf.sizeX,
    hf.position[1] + h,
    hf.position[2] + (r / (hf.rows - 1)) * hf.sizeZ,
  ];
  const m = rotationMatrix(hf.rotation);
  return [
    m[0]! * p[0] + m[1]! * p[1] + m[2]! * p[2],
    m[3]! * p[0] + m[4]! * p[1] + m[5]! * p[2],
    m[6]! * p[0] + m[7]! * p[1] + m[8]! * p[2],
  ];
}
