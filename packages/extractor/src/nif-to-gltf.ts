// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { encodePng, nif } from "@speed-r/formats";
import { GL, GltfBuilder, type GltfMaterial, type GltfPrimitive } from "./gltf.ts";

export interface NifToGltfOptions {
  /** For NiLODNode, export only the most detailed child (default true). */
  highestLodOnly?: boolean;
  /** Include nodes flagged as hidden (default false). */
  includeHidden?: boolean;
}

export interface NifToGltfResult {
  glb: Uint8Array;
  stats: { nodes: number; meshes: number; triangles: number; textures: number };
  warnings: string[];
}

type Block = nif.NifFile["blocks"][number];

/** Gamebryo is Z-up; glTF is Y-up. Rotating −90° about X maps one to the other. */
const Z_UP_TO_Y_UP = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];

/** Converts a parsed NIF scene graph into a binary glTF file. */
export async function nifToGltf(
  file: nif.NifFile,
  options: NifToGltfOptions = {},
): Promise<NifToGltfResult> {
  const highestLodOnly = options.highestLodOnly ?? true;
  const gltf = new GltfBuilder();
  const warnings = [...file.warnings];
  const textureCache = new Map<number, number | null>();
  const materialCache = new Map<string, number>();
  let triangles = 0;

  const block = (ref: nif.Ref): Block | undefined => (ref >= 0 ? file.blocks[ref] : undefined);

  async function texture(sourceRef: nif.Ref, flags: number): Promise<number | null> {
    const cacheKey = sourceRef * 0x10000 + (flags >>> 12);
    if (textureCache.has(cacheKey)) return textureCache.get(cacheKey)!;
    let result: number | null = null;
    const source = block(sourceRef);
    if (source?.type === "NiSourceTexture" && !nif.isUnknown(source)) {
      const src = source as nif.NiSourceTexture;
      const pixels = block(src.pixelData);
      if (pixels && !nif.isUnknown(pixels) && pixels.type === "NiPixelData") {
        const pd = pixels as nif.NiPixelData;
        try {
          const palette = block(pd.palette) as nif.NiPalette | undefined;
          const png = await encodePng(nif.decodePixelData(pd, palette));
          const image = gltf.addImage(png, src.fileName ?? undefined);
          const clamp = (flags >>> 12) & 0xf; // 0: clamp/clamp, 1: clamp S, 2: clamp T, 3: wrap
          const sampler = gltf.addSampler({
            magFilter: GL.LINEAR,
            minFilter: GL.LINEAR_MIPMAP_LINEAR,
            wrapS: clamp >= 2 ? GL.REPEAT : GL.CLAMP_TO_EDGE,
            wrapT: clamp === 1 || clamp === 3 ? GL.REPEAT : GL.CLAMP_TO_EDGE,
          });
          gltf.textures.push({ source: image, sampler });
          result = gltf.textures.length - 1;
        } catch (err) {
          warnings.push(`texture ${src.fileName ?? sourceRef}: ${(err as Error).message}`);
        }
      } else if (src.useExternal) {
        warnings.push(`external texture not resolved: ${src.fileName}`);
      }
    }
    textureCache.set(cacheKey, result);
    return result;
  }

  async function material(
    props: Map<string, Block>,
    hasNormals: boolean,
    hasUv: boolean,
  ): Promise<number> {
    const texturing = props.get("NiTexturingProperty") as nif.NiTexturingProperty | undefined;
    const mat = props.get("NiMaterialProperty") as nif.NiMaterialProperty | undefined;
    const alpha = props.get("NiAlphaProperty") as nif.NiAlphaProperty | undefined;
    const stencil = props.get("NiStencilProperty") as nif.NiStencilProperty | undefined;
    const base = texturing?.base ?? null;
    const key = JSON.stringify([
      base?.source,
      base?.flags,
      mat?.name,
      mat?.diffuse,
      mat?.alpha,
      alpha?.flags,
      alpha?.threshold,
      stencil?.flags,
      hasNormals,
      hasUv,
    ]);
    const cached = materialCache.get(key);
    if (cached !== undefined) return cached;

    const out: GltfMaterial = {
      pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 },
    };
    if (mat?.name) out.name = mat.name;
    if (mat) out.pbrMetallicRoughness.baseColorFactor = [...mat.diffuse, mat.alpha];
    if (base && hasUv) {
      const tex = await texture(base.source, base.flags);
      if (tex !== null) out.pbrMetallicRoughness.baseColorTexture = { index: tex };
    }
    if (alpha) {
      if (alpha.flags & 0x1) out.alphaMode = "BLEND";
      else if (alpha.flags & 0x200) {
        out.alphaMode = "MASK";
        out.alphaCutoff = alpha.threshold / 255;
      }
    }
    // Stencil draw mode (bits 10-11): 3 = draw both faces.
    if (stencil && ((stencil.flags >>> 10) & 3) === 3) out.doubleSided = true;
    if (!hasNormals) {
      // Vertex-lit geometry: lighting is baked into vertex colours.
      out.extensions = { KHR_materials_unlit: {} };
      gltf.useExtension("KHR_materials_unlit");
    }
    gltf.materials.push(out);
    const index = gltf.materials.length - 1;
    materialCache.set(key, index);
    return index;
  }

  async function geometry(
    geom: nif.NiGeometry,
    props: Map<string, Block>,
  ): Promise<number | undefined> {
    const data = block(geom.data);
    if (!data || nif.isUnknown(data)) return undefined;
    if (data.type !== "NiTriStripsData" && data.type !== "NiTriShapeData") return undefined;
    const d = data as nif.NiTriStripsData | nif.NiTriShapeData;
    if (!d.vertices || d.numVertices === 0) return undefined;

    const indices =
      d.type === "NiTriStripsData" ? stripsToTriangles(d.strips) : Uint32Array.from(d.triangles);
    if (indices.length === 0) return undefined;
    triangles += indices.length / 3;

    const attributes: Record<string, number> = {
      POSITION: gltf.addFloatAccessor(d.vertices, 3, true),
    };
    if (d.normals) attributes.NORMAL = gltf.addFloatAccessor(normalized(d.normals), 3);
    const vertexColor = props.get("NiVertexColorProperty") as nif.NiFlagsProperty | undefined;
    const ignoreColors = vertexColor !== undefined && ((vertexColor.flags >>> 4) & 3) === 0;
    if (d.colors && !ignoreColors) attributes.COLOR_0 = gltf.addFloatAccessor(d.colors, 4);
    if (d.uvSets[0]) attributes.TEXCOORD_0 = gltf.addFloatAccessor(d.uvSets[0], 2);

    const primitive: GltfPrimitive = {
      attributes,
      indices: gltf.addIndexAccessor(indices, d.numVertices - 1),
      material: await material(props, d.normals !== null, d.uvSets.length > 0),
    };
    gltf.meshes.push({ ...(geom.name ? { name: geom.name } : {}), primitives: [primitive] });
    return gltf.meshes.length - 1;
  }

  async function visit(ref: nif.Ref, inherited: Map<string, Block>): Promise<number | undefined> {
    const b = block(ref);
    if (!b || nif.isUnknown(b)) return undefined;
    if (!("translation" in b)) return undefined; // not an NiAVObject
    const av = b as nif.NiAVObject & { type: string };
    if (!options.includeHidden && av.flags & nif.AV_FLAG_HIDDEN) return undefined;

    // Properties apply to the object and everything below it; nearer ones override.
    const props = new Map(inherited);
    for (const p of av.properties) {
      const prop = block(p);
      if (prop) props.set(prop.type, prop);
    }

    const r = av.rotation;
    const s = av.scale;
    // NIF matrices are applied to row vectors, so the file order is already glTF's column-major
    // order for the equivalent column-vector matrix.
    const node: Parameters<GltfBuilder["addNode"]>[0] = {
      matrix: [
        r[0]! * s,
        r[1]! * s,
        r[2]! * s,
        0,
        r[3]! * s,
        r[4]! * s,
        r[5]! * s,
        0,
        r[6]! * s,
        r[7]! * s,
        r[8]! * s,
        0,
        av.translation[0],
        av.translation[1],
        av.translation[2],
        1,
      ],
    };
    if (av.name) node.name = av.name;
    if (isIdentity(node.matrix!)) delete node.matrix;

    if (av.type === "NiTriStrips" || av.type === "NiTriShape") {
      const mesh = await geometry(av as nif.NiGeometry, props);
      if (mesh !== undefined) node.mesh = mesh;
    } else if ("children" in av) {
      const n = av as nif.NiNode;
      let children = n.children;
      if (n.type === "NiLODNode" && highestLodOnly) children = children.slice(0, 1);
      if (n.type === "NiSwitchNode")
        children = children.slice(n.switchIndex ?? 0, (n.switchIndex ?? 0) + 1);
      const childIndices: number[] = [];
      for (const c of children) {
        const ci = await visit(c, props);
        if (ci !== undefined) childIndices.push(ci);
      }
      if (childIndices.length) node.children = childIndices;
    }
    if (node.mesh === undefined && !node.children) return undefined; // prune empty branches
    return gltf.addNode(node);
  }

  const roots: number[] = [];
  for (const root of file.roots) {
    const index = await visit(root, new Map());
    if (index !== undefined) roots.push(index);
  }
  const top = gltf.addNode({ name: "Z-up to Y-up", rotation: Z_UP_TO_Y_UP, children: roots });

  return {
    glb: gltf.toGlb([top]),
    stats: {
      nodes: gltf.nodes.length,
      meshes: gltf.meshes.length,
      triangles,
      textures: gltf.textures.length,
    },
    warnings,
  };
}

/** Converts triangle strips to a triangle list, alternating winding and dropping degenerates. */
export function stripsToTriangles(strips: readonly Uint16Array[]): Uint32Array {
  const out: number[] = [];
  for (const strip of strips) {
    for (let i = 2; i < strip.length; i++) {
      const a = strip[i - 2]!;
      const b = strip[i - 1]!;
      const c = strip[i]!;
      if (a === b || b === c || a === c) continue;
      if (i % 2 === 0) out.push(a, b, c);
      else out.push(a, c, b);
    }
  }
  return Uint32Array.from(out);
}

/** glTF requires unit-length normals; some source meshes store scaled ones. */
function normalized(normals: Float32Array): Float32Array {
  const out = new Float32Array(normals.length);
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i]!,
      y = normals[i + 1]!,
      z = normals[i + 2]!;
    const len = Math.hypot(x, y, z);
    if (len < 1e-8) out.set([0, 0, 1], i);
    else out.set([x / len, y / len, z / len], i);
  }
  return out;
}

function isIdentity(m: number[]): boolean {
  return m.every((v, i) => Math.abs(v - (i % 5 === 0 ? 1 : 0)) < 1e-6);
}
