// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { CollisionMesh } from "@speed-r/game";

/**
 * World-space triangle meshes of every triangle-list mesh under `root` (call
 * `root.updateMatrixWorld()` first), merged into one, for use as a static collider, with the
 * texture U of each vertex (the road's position across it, `CollisionMesh.textureU`).
 */
export function meshesFromScene(root: THREE.Object3D): CollisionMesh[] {
  const positions: number[] = [];
  const indices: number[] = [];
  const textureU: number[] = [];
  const v = new THREE.Vector3();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || (mesh as unknown as THREE.Line).isLine) return;
    const geometry = mesh.geometry as THREE.BufferGeometry;
    const pos = geometry.getAttribute("position");
    if (!pos) return;
    const uv = geometry.getAttribute("uv");
    const base = positions.length / 3;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mesh.matrixWorld);
      positions.push(v.x, v.y, v.z);
      textureU.push(uv ? uv.getX(i) : NaN);
    }
    const index = geometry.getIndex();
    if (index) for (let i = 0; i < index.count; i++) indices.push(base + index.getX(i));
    else for (let i = 0; i < pos.count; i++) indices.push(base + i);
  });
  return [
    {
      positions: Float32Array.from(positions),
      indices: Uint32Array.from(indices),
      ...(textureU.some(Number.isFinite) && { textureU: Float32Array.from(textureU) }),
    },
  ];
}
