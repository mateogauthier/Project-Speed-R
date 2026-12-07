// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The position across the road, `u`, of a point on the baked road mesh. The original gets it from
 * the road's cross-section profile through its collision geom (`SRTrackSplineGeom`, see
 * docs/executable/road-edges.md): 0 to 2 around the closed profile, 1 in the middle of the
 * driving surface. The profiles aren't decoded, but the road mesh keeps each vertex's texture U,
 * which runs 0 to 2 around the same profile (docs/formats/trk.md, "UV mapping"). Checked on every
 * layout: U is 1.00 on the driving line and 0.19 / 1.81 just inside the measured edges.
 *
 * Rapier 0.12 reports no triangle with a ray hit (its `featureId` is always 0 on a triangle
 * mesh), so the triangle under a point is found here, in a grid of the road's triangles.
 */

import * as THREE from "three";

/** One road mesh with its texture U per vertex, as exported (`CollisionMesh.textureU`). */
export interface TexturedMesh {
  positions: Float32Array;
  indices: Uint32Array;
  textureU?: Float32Array;
}

/**
 * The extractor writes the road's texture U multiplied by this (`ROAD_U_SCALE` in
 * packages/extractor/src/track-materials.ts), so the texture's centre lands on the centre line.
 */
const EXPORTED_U_SCALE = 0.5;

/**
 * The profile's `u` from an exported texture U. The texture runs the other way round the profile
 * from the original's `u` (ours, deduced): on a piece driven forwards the texture's U is below 1
 * on the left of the driving direction, while the original's edge catch, edge impact, edge lock
 * and exit push only agree with each other if `u` is below 1 on the right (the side of profile
 * vertex 1, along the track frame's first axis, `forward × up`). One mirror here keeps all four
 * consistent; docs/executable/road-edges.md, "In the prototype".
 */
export const profileU = (exportedU: number): number => 2 - exportedU / EXPORTED_U_SCALE;

/** Size (m) of the grid's cells (ours): about two road triangles across. */
const CELL = 4;
/** A point further than this (m) from every road triangle in its cell has no `u` (ours). */
const MAX_DISTANCE = 0.05;
/** For body contacts, whose points lie on the car's shape, not on the road: a wider search (m, ours). */
export const CONTACT_MAX_DISTANCE = 0.5;

const cellKey = (x: number, y: number, z: number) => `${x},${y},${z}`;

/** Finds the road triangle at a point and interpolates the profile's `u` there. */
export class RoadSurface {
  private readonly cells = new Map<string, number[]>();
  private readonly meshes: { positions: Float32Array; indices: Uint32Array; u: Float32Array }[] =
    [];
  private readonly a = new THREE.Vector3();
  private readonly b = new THREE.Vector3();
  private readonly c = new THREE.Vector3();
  private readonly triangle = new THREE.Triangle();
  private readonly closest = new THREE.Vector3();
  private readonly barycentric = new THREE.Vector3();

  /** Null when no mesh carries texture U. */
  static fromMeshes(meshes: readonly TexturedMesh[]): RoadSurface | null {
    const textured = meshes.filter((m) => m.textureU && m.indices.length >= 3);
    return textured.length ? new RoadSurface(textured) : null;
  }

  private constructor(meshes: readonly TexturedMesh[]) {
    for (const mesh of meshes) {
      const m = this.meshes.length;
      const u = Float32Array.from(mesh.textureU!, profileU);
      this.meshes.push({ positions: mesh.positions, indices: mesh.indices, u });
      const lo = new THREE.Vector3();
      const hi = new THREE.Vector3();
      for (let t = 0; t < mesh.indices.length / 3; t++) {
        this.vertices(m, t);
        lo.copy(this.a).min(this.b).min(this.c).divideScalar(CELL).floor();
        hi.copy(this.a).max(this.b).max(this.c).divideScalar(CELL).floor();
        // Triangles and meshes are numbered together: mesh in the low byte.
        const id = t * 256 + m;
        for (let x = lo.x; x <= hi.x; x++) {
          for (let y = lo.y; y <= hi.y; y++) {
            for (let z = lo.z; z <= hi.z; z++) {
              const key = cellKey(x, y, z);
              const list = this.cells.get(key);
              if (list) list.push(id);
              else this.cells.set(key, [id]);
            }
          }
        }
      }
    }
  }

  /** Loads triangle `t` of mesh `m` into a, b, c. */
  private vertices(m: number, t: number): [number, number, number] {
    const { positions: p, indices } = this.meshes[m]!;
    const i = indices[3 * t]!;
    const j = indices[3 * t + 1]!;
    const k = indices[3 * t + 2]!;
    this.a.set(p[3 * i]!, p[3 * i + 1]!, p[3 * i + 2]!);
    this.b.set(p[3 * j]!, p[3 * j + 1]!, p[3 * j + 2]!);
    this.c.set(p[3 * k]!, p[3 * k + 1]!, p[3 * k + 2]!);
    return [i, j, k];
  }

  /**
   * The profile's `u` (0 to 2, unfolded) of the road triangle nearest to `point`, if one lies
   * within `maxDistance`; else null.
   */
  at(point: THREE.Vector3, maxDistance = MAX_DISTANCE): number | null {
    const x = Math.floor(point.x / CELL);
    const y = Math.floor(point.y / CELL);
    const z = Math.floor(point.z / CELL);
    let best = maxDistance;
    let u: number | null = null;
    const search = (key: string) => {
      for (const id of this.cells.get(key) ?? []) {
        const m = id & 255;
        const [i, j, k] = this.vertices(m, id >>> 8);
        this.triangle.set(this.a, this.b, this.c);
        this.triangle.closestPointToPoint(point, this.closest);
        const d = this.closest.distanceTo(point);
        if (d > best) continue;
        if (!this.triangle.getBarycoord(this.closest, this.barycentric)) continue;
        const w = this.meshes[m]!.u;
        const value =
          this.barycentric.x * w[i]! + this.barycentric.y * w[j]! + this.barycentric.z * w[k]!;
        if (!Number.isFinite(value)) continue;
        best = d;
        u = value;
      }
    };
    search(cellKey(x, y, z));
    // A point near a cell's side can be closest to a triangle that only reaches the next cell.
    if (u === null && maxDistance > 0) {
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dz = -1; dz <= 1; dz++) {
            if (dx || dy || dz) search(cellKey(x + dx, y + dy, z + dz));
          }
        }
      }
    }
    return u;
  }
}
