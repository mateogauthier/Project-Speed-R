// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import * as THREE from "three";
import type { CollisionMesh } from "./physics-world.ts";

interface Gltf {
  scenes: { nodes: number[] }[];
  nodes: {
    mesh?: number;
    children?: number[];
    matrix?: number[];
    translation?: number[];
    rotation?: number[];
    scale?: number[];
  }[];
  meshes: {
    primitives: {
      attributes: { POSITION: number; TEXCOORD_0?: number };
      indices?: number;
      mode?: number;
      material?: number;
    }[];
  }[];
  materials?: { name?: string }[];
  accessors: { bufferView: number; byteOffset?: number; componentType: number; count: number }[];
  bufferViews: { byteOffset?: number; byteLength: number }[];
}

/**
 * World-space triangles of a GLB (triangle-list primitives only), without three's loader (the
 * server and the tests build the road's collision from it), with the texture U of each vertex
 * where the GLB has texture coordinates. `material` keeps only primitives whose material name
 * passes.
 */
export function glbTriangles(glb: Uint8Array, material?: (name: string) => boolean): CollisionMesh {
  const view = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  const jsonLength = view.getUint32(12, true);
  const json = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLength))) as Gltf;
  const binStart = 20 + jsonLength + 8;
  const read = (index: number, components = 3): Float32Array | Uint32Array => {
    const a = json.accessors[index]!;
    const bv = json.bufferViews[a.bufferView]!;
    const offset = glb.byteOffset + binStart + (bv.byteOffset ?? 0) + (a.byteOffset ?? 0);
    const buf = glb.buffer.slice(offset, offset + bv.byteLength);
    if (a.componentType === 5126) return new Float32Array(buf, 0, a.count * components);
    if (a.componentType === 5125) return new Uint32Array(buf, 0, a.count);
    if (a.componentType === 5123) return Uint32Array.from(new Uint16Array(buf, 0, a.count));
    throw new Error(`unsupported component type ${a.componentType}`);
  };
  const positions: number[] = [];
  const indices: number[] = [];
  const textureU: number[] = [];
  const v = new THREE.Vector3();
  const visit = (n: number, parent: THREE.Matrix4) => {
    const node = json.nodes[n]!;
    const local = new THREE.Matrix4();
    if (node.matrix) local.fromArray(node.matrix);
    else
      local.compose(
        new THREE.Vector3(...(node.translation ?? [0, 0, 0])),
        new THREE.Quaternion(...(node.rotation ?? [0, 0, 0, 1])),
        new THREE.Vector3(...(node.scale ?? [1, 1, 1])),
      );
    const world = parent.clone().multiply(local);
    for (const p of node.mesh === undefined ? [] : json.meshes[node.mesh]!.primitives) {
      if ((p.mode ?? 4) !== 4) continue;
      if (material && !material(json.materials?.[p.material ?? -1]?.name ?? "")) continue;
      const pos = read(p.attributes.POSITION);
      const uv = p.attributes.TEXCOORD_0 === undefined ? null : read(p.attributes.TEXCOORD_0, 2);
      const base = positions.length / 3;
      for (let i = 0; i < pos.length; i += 3) {
        v.set(pos[i]!, pos[i + 1]!, pos[i + 2]!).applyMatrix4(world);
        positions.push(v.x, v.y, v.z);
        textureU.push(uv ? uv[(2 * i) / 3]! : NaN);
      }
      const idx =
        p.indices === undefined
          ? Array.from({ length: pos.length / 3 }, (_, i) => i)
          : read(p.indices);
      for (const i of idx) indices.push(base + i);
    }
    for (const c of node.children ?? []) visit(c, world);
  };
  for (const n of json.scenes[0]!.nodes) visit(n, new THREE.Matrix4());
  return {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    ...(textureU.some(Number.isFinite) && { textureU: Float32Array.from(textureU) }),
  };
}
