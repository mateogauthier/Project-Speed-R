// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/** Minimal glTF 2.0 builder that writes binary `.glb` files. */

export const GL = {
  FLOAT: 5126,
  UNSIGNED_SHORT: 5123,
  UNSIGNED_INT: 5125,
  ARRAY_BUFFER: 34962,
  ELEMENT_ARRAY_BUFFER: 34963,
  REPEAT: 10497,
  CLAMP_TO_EDGE: 33071,
  NEAREST: 9728,
  LINEAR: 9729,
  LINEAR_MIPMAP_LINEAR: 9987,
} as const;

export interface GltfNode {
  name?: string;
  matrix?: number[];
  rotation?: number[];
  mesh?: number;
  children?: number[];
  extras?: Record<string, unknown>;
}

export interface GltfPrimitive {
  attributes: Record<string, number>;
  indices?: number;
  material?: number;
  mode?: number;
}

export interface GltfMaterial {
  name?: string;
  pbrMetallicRoughness: {
    baseColorFactor?: number[];
    baseColorTexture?: { index: number; texCoord?: number };
    metallicFactor: number;
    roughnessFactor: number;
  };
  emissiveTexture?: { index: number; texCoord?: number };
  emissiveFactor?: number[];
  alphaMode?: "OPAQUE" | "MASK" | "BLEND";
  alphaCutoff?: number;
  doubleSided?: boolean;
  extensions?: Record<string, unknown>;
  /** Application data; loaders such as three.js expose it (as `material.userData`). */
  extras?: Record<string, unknown>;
}

export class GltfBuilder {
  readonly nodes: GltfNode[] = [];
  readonly meshes: { name?: string; primitives: GltfPrimitive[] }[] = [];
  readonly materials: GltfMaterial[] = [];
  readonly textures: { source: number; sampler: number }[] = [];
  readonly images: { bufferView: number; mimeType: string; name?: string }[] = [];
  readonly samplers: { magFilter: number; minFilter: number; wrapS: number; wrapT: number }[] = [];
  private readonly accessors: any[] = [];
  private readonly bufferViews: any[] = [];
  private readonly chunks: Uint8Array[] = [];
  private byteLength = 0;
  private readonly extensionsUsed = new Set<string>();

  useExtension(name: string): void {
    this.extensionsUsed.add(name);
  }

  private addBufferView(data: Uint8Array, target?: number): number {
    const padding = (4 - (this.byteLength % 4)) % 4;
    if (padding) {
      this.chunks.push(new Uint8Array(padding));
      this.byteLength += padding;
    }
    const view: any = { buffer: 0, byteOffset: this.byteLength, byteLength: data.byteLength };
    if (target !== undefined) view.target = target;
    this.chunks.push(data);
    this.byteLength += data.byteLength;
    this.bufferViews.push(view);
    return this.bufferViews.length - 1;
  }

  /** Adds a float vertex attribute (VEC2/VEC3/VEC4). Positions get the required min/max. */
  addFloatAccessor(data: Float32Array, components: 2 | 3 | 4, withBounds = false): number {
    const count = data.length / components;
    const accessor: any = {
      bufferView: this.addBufferView(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        GL.ARRAY_BUFFER,
      ),
      componentType: GL.FLOAT,
      count,
      type: `VEC${components}`,
    };
    if (withBounds) {
      const min = new Array(components).fill(Infinity);
      const max = new Array(components).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < components; c++) {
          const v = data[i * components + c]!;
          if (v < min[c]) min[c] = v;
          if (v > max[c]) max[c] = v;
        }
      }
      accessor.min = min;
      accessor.max = max;
    }
    this.accessors.push(accessor);
    return this.accessors.length - 1;
  }

  addIndexAccessor(indices: Uint32Array, maxIndex: number): number {
    const data = maxIndex < 0xffff ? Uint16Array.from(indices) : indices;
    this.accessors.push({
      bufferView: this.addBufferView(
        new Uint8Array(data.buffer, data.byteOffset, data.byteLength),
        GL.ELEMENT_ARRAY_BUFFER,
      ),
      componentType: data instanceof Uint16Array ? GL.UNSIGNED_SHORT : GL.UNSIGNED_INT,
      count: data.length,
      type: "SCALAR",
    });
    return this.accessors.length - 1;
  }

  addImage(png: Uint8Array, name?: string): number {
    const image: { bufferView: number; mimeType: string; name?: string } = {
      bufferView: this.addBufferView(png),
      mimeType: "image/png",
    };
    if (name) image.name = name;
    this.images.push(image);
    return this.images.length - 1;
  }

  addSampler(sampler: GltfBuilder["samplers"][number]): number {
    const key = JSON.stringify(sampler);
    const existing = this.samplers.findIndex((s) => JSON.stringify(s) === key);
    if (existing >= 0) return existing;
    this.samplers.push(sampler);
    return this.samplers.length - 1;
  }

  addNode(node: GltfNode): number {
    this.nodes.push(node);
    return this.nodes.length - 1;
  }

  /** Serializes to a `.glb` container with the given scene root nodes. */
  toGlb(rootNodes: number[], extras?: Record<string, unknown>): Uint8Array {
    const json: any = {
      asset: { version: "2.0", generator: "Project Speed-R extractor" },
      scene: 0,
      scenes: [{ nodes: rootNodes }],
      nodes: this.nodes,
    };
    if (extras) json.asset.extras = extras;
    if (this.meshes.length) json.meshes = this.meshes;
    if (this.materials.length) json.materials = this.materials;
    if (this.textures.length) json.textures = this.textures;
    if (this.images.length) json.images = this.images;
    if (this.samplers.length) json.samplers = this.samplers;
    if (this.accessors.length) json.accessors = this.accessors;
    if (this.bufferViews.length) json.bufferViews = this.bufferViews;
    if (this.byteLength) json.buffers = [{ byteLength: this.byteLength }];
    if (this.extensionsUsed.size) json.extensionsUsed = [...this.extensionsUsed];

    const jsonBytes = pad(new TextEncoder().encode(JSON.stringify(json)), 0x20);
    const bin = new Uint8Array(this.byteLength);
    let o = 0;
    for (const c of this.chunks) {
      bin.set(c, o);
      o += c.byteLength;
    }
    const binBytes = pad(bin, 0);
    const total = 12 + 8 + jsonBytes.length + (binBytes.length ? 8 + binBytes.length : 0);
    const out = new Uint8Array(total);
    const v = new DataView(out.buffer);
    v.setUint32(0, 0x46546c67, true); // "glTF"
    v.setUint32(4, 2, true);
    v.setUint32(8, total, true);
    v.setUint32(12, jsonBytes.length, true);
    v.setUint32(16, 0x4e4f534a, true); // "JSON"
    out.set(jsonBytes, 20);
    if (binBytes.length) {
      const b = 20 + jsonBytes.length;
      v.setUint32(b, binBytes.length, true);
      v.setUint32(b + 4, 0x004e4942, true); // "BIN\0"
      out.set(binBytes, b + 8);
    }
    return out;
  }
}

function pad(data: Uint8Array, fill: number): Uint8Array {
  const padded = Math.ceil(data.length / 4) * 4;
  if (padded === data.length) return data;
  const out = new Uint8Array(padded).fill(fill);
  out.set(data);
  return out;
}
