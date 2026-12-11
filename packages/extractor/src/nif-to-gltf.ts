// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { encodePng, nif, type RgbaImage } from "@speed-r/formats";
import { GL, GltfBuilder, type GltfMaterial, type GltfPrimitive } from "./gltf.ts";

export interface NifToGltfOptions {
  /** For NiLODNode, export only the most detailed child (default true). */
  highestLodOnly?: boolean;
  /** Include nodes flagged as hidden (default false). */
  includeHidden?: boolean;
  /**
   * Supplies a material for geometry whose texture is assigned outside the NIF (e.g. track
   * road meshes, textured by the track's resource list). Called with the geometry's block index.
   */
  materialOverride?: (geometryRef: nif.Ref) => MaterialOverride | undefined;
  /**
   * Replaces a decoded texture before export (the Wii upgrade layer). Returns undefined to keep
   * the file's own image.
   */
  textureOverride?: TextureOverride;
}

/** Supplies a replacement image for a NIF texture, given its source block and decoded image. */
export type TextureOverride = (
  source: nif.NiSourceTexture,
  image: RgbaImage,
) => Promise<RgbaImage | undefined>;

/** A material defined outside the NIF file. */
export interface MaterialOverride {
  /** Materials with the same key are shared. */
  key: string;
  name: string;
  /** PNG image for the base colour texture. */
  texture: Uint8Array;
  /** Multiplies the mesh UVs before export. */
  uvScale?: [number, number];
}

export interface NifToGltfResult {
  glb: Uint8Array;
  stats: { nodes: number; meshes: number; triangles: number; textures: number };
  warnings: string[];
}

type Block = nif.NifFile["blocks"][number];

/** Blocks holding a texture's pixels: PS2 files use the first, Wii files the second. */
const PIXEL_DATA_TYPES = new Set(["NiPixelData", "NiPersistentSrcTextureRendererData"]);

// The game's assets were exported from Maya and are already Y-up and right-handed, like glTF,
// so no axis conversion is needed (verified from model extents: cars are long along Z).

/** Converts a parsed NIF scene graph into a binary glTF file. */
/** Hidden nodes the game shows by name (`0x004b9630`, `0x004ca2a0`, `0x0045d480`). */
const SHOWN_BY_GAME = /^GEO_(DEATH|HULL_PIECES|DEBRIS)$/;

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

  // PS2 files keep their real vertex data in NiPS2GeometryStreamer, keyed by data block.
  const streamerEntries = new Map<nif.Ref, nif.Ps2GeometryEntry>();
  for (const b of file.blocks) {
    if (b.type === "NiPS2GeometryStreamer" && !nif.isUnknown(b)) {
      for (const e of (b as nif.NiPS2GeometryStreamer).entries) streamerEntries.set(e.data, e);
    }
  }

  async function texture(sourceRef: nif.Ref, flags: number): Promise<number | null> {
    const cacheKey = sourceRef * 0x10000 + (flags >>> 12);
    if (textureCache.has(cacheKey)) return textureCache.get(cacheKey)!;
    let result: number | null = null;
    const source = block(sourceRef);
    if (source?.type === "NiSourceTexture" && !nif.isUnknown(source)) {
      const src = source as nif.NiSourceTexture;
      const pixels = block(src.pixelData);
      if (pixels && !nif.isUnknown(pixels) && PIXEL_DATA_TYPES.has(pixels.type)) {
        const pd = pixels as nif.NiPixelData;
        try {
          const palette = block(pd.palette) as nif.NiPalette | undefined;
          const decoded = nif.decodePixelData(pd, palette, { alphaRange: alphaRange(file) });
          const png = await encodePng((await options.textureOverride?.(src, decoded)) ?? decoded);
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

  /**
   * The glTF material for a geometry's properties. `decal` selects the decal pass: the same
   * material drawn with the decal texture, blended over the base pass (see geometry()).
   */
  async function material(
    props: Map<string, Block>,
    hasNormals: boolean,
    uvSets: number,
    env: nif.NiTextureEffect | undefined,
    decal?: nif.TexDesc,
  ): Promise<number> {
    const texturing = props.get("NiTexturingProperty") as nif.NiTexturingProperty | undefined;
    const mat = props.get("NiMaterialProperty") as nif.NiMaterialProperty | undefined;
    const alpha = props.get("NiAlphaProperty") as nif.NiAlphaProperty | undefined;
    const stencil = props.get("NiStencilProperty") as nif.NiStencilProperty | undefined;
    const lighting = vertexLighting(props);
    const base = decal ?? texturing?.base ?? null;
    const key = JSON.stringify([
      base?.source,
      base?.flags,
      decal !== undefined,
      env?.source,
      texturing?.gloss?.source,
      texturing?.glow?.source,
      mat?.name,
      mat?.diffuse,
      mat?.emissive,
      mat?.alpha,
      lighting,
      alpha?.flags,
      alpha?.threshold,
      stencil?.flags,
      hasNormals,
      uvSets,
    ]);
    const cached = materialCache.get(key);
    if (cached !== undefined) return cached;

    const out: GltfMaterial = {
      pbrMetallicRoughness: { metallicFactor: 0, roughnessFactor: 1 },
    };
    if (mat?.name) out.name = mat.name;
    // Base colour follows Gamebryo's vertex colour modes (see vertexLighting).
    const unlit = lighting.emissiveOnly || !hasNormals;
    let color: readonly number[] | undefined;
    if (lighting.emissiveOnly) color = lighting.source === "emissive" ? undefined : mat?.emissive;
    else color = lighting.source === "ambientDiffuse" ? undefined : mat?.diffuse;
    if (color || mat) {
      out.pbrMetallicRoughness.baseColorFactor = [
        ...(color ?? [1, 1, 1]).map(srgbToLinear),
        mat?.alpha ?? 1,
      ];
    }
    const extras: Record<string, unknown> = {};
    const set = base ? uvSet(base) : 0;
    if (base && set < uvSets) {
      const tex = await texture(base.source, base.flags);
      if (tex !== null) {
        out.pbrMetallicRoughness.baseColorTexture = set
          ? { index: tex, texCoord: set }
          : { index: tex };
      }
    }
    if (decal) {
      out.alphaMode = "BLEND";
      extras.layer = "decal";
    } else if (alpha) {
      if (alpha.flags & 0x1) {
        out.alphaMode = "BLEND";
        // glTF has no additive blending, so record it for the renderer (see docs/formats/nif.md).
        if (blendFactors(alpha.flags).dst === BlendFactor.ONE) extras.blend = "additive";
      } else if (alpha.flags & 0x200) {
        out.alphaMode = "MASK";
        out.alphaCutoff = alpha.threshold / 255;
      }
    }
    // Glow map (Wii materials): added light, which is what glTF's emissive texture means.
    const glow = texturing?.glow;
    if (glow && !decal && !unlit && uvSet(glow) < uvSets) {
      const tex = await texture(glow.source, glow.flags);
      if (tex !== null) {
        out.emissiveTexture = uvSet(glow) ? { index: tex, texCoord: uvSet(glow) } : { index: tex };
        out.emissiveFactor = [1, 1, 1];
      }
    }
    if (env && hasNormals) {
      // glTF has no sphere-mapped reflections either; the renderer adds them (engine materials).
      const tex = await texture(env.source, env.clamping << 12);
      if (tex !== null) {
        const envMap: Record<string, unknown> = {
          index: tex,
          mapping: "sphere",
          blend: "additive",
        };
        // Gloss map (Wii materials): scales the reflection per texel, so only the paint shines.
        // The renderer reads it with UV set 0, the only set the game's gloss maps use.
        const gloss = texturing?.gloss;
        if (gloss && uvSet(gloss) === 0 && uvSets > 0) {
          const mask = await texture(gloss.source, gloss.flags);
          if (mask !== null) envMap.mask = { index: mask };
        } else if (gloss) {
          warnings.push(`gloss map on UV set ${uvSet(gloss)} not exported`);
        }
        extras.envMap = envMap;
      }
    }
    if (Object.keys(extras).length) out.extras = extras;
    // Stencil draw mode (bits 10-11): 3 = draw both faces.
    if (stencil && ((stencil.flags >>> 10) & 3) === 3) out.doubleSided = true;
    if (unlit) {
      // Pre-lit geometry: lighting is baked into vertex colours (or the emissive colour).
      out.extensions = { KHR_materials_unlit: {} };
      gltf.useExtension("KHR_materials_unlit");
    }
    gltf.materials.push(out);
    const index = gltf.materials.length - 1;
    materialCache.set(key, index);
    return index;
  }

  async function overrideMaterial(o: MaterialOverride, hasNormals: boolean): Promise<number> {
    const key = `override:${o.key}:${hasNormals}`;
    const cached = materialCache.get(key);
    if (cached !== undefined) return cached;
    const image = gltf.addImage(o.texture, o.name);
    const sampler = gltf.addSampler({
      magFilter: GL.LINEAR,
      minFilter: GL.LINEAR_MIPMAP_LINEAR,
      wrapS: GL.REPEAT,
      wrapT: GL.REPEAT,
    });
    gltf.textures.push({ source: image, sampler });
    const out: GltfMaterial = {
      name: o.name,
      pbrMetallicRoughness: {
        baseColorTexture: { index: gltf.textures.length - 1 },
        metallicFactor: 0,
        roughnessFactor: 1,
      },
    };
    if (!hasNormals) {
      out.extensions = { KHR_materials_unlit: {} };
      gltf.useExtension("KHR_materials_unlit");
    }
    gltf.materials.push(out);
    materialCache.set(key, gltf.materials.length - 1);
    return gltf.materials.length - 1;
  }

  async function geometry(
    geomRef: nif.Ref,
    geom: nif.NiGeometry,
    props: Map<string, Block>,
    env: nif.NiTextureEffect | undefined,
  ): Promise<number | undefined> {
    const override = options.materialOverride?.(geomRef);
    const mesh = meshData(geom.data);
    if (!mesh || mesh.indices.length === 0) return undefined;
    triangles += mesh.indices.length / 3;

    const attributes: Record<string, number> = {
      POSITION: gltf.addFloatAccessor(mesh.positions, 3, true),
    };
    if (mesh.normals) attributes.NORMAL = gltf.addFloatAccessor(normalized(mesh.normals), 3);
    const vertexColor = props.get("NiVertexColorProperty") as nif.NiFlagsProperty | undefined;
    const ignoreColors = vertexColor !== undefined && ((vertexColor.flags >>> 4) & 3) === 0;
    if (mesh.colors && !ignoreColors) {
      attributes.COLOR_0 = gltf.addFloatAccessor(srgbColorsToLinear(mesh.colors), 4);
    }
    let uvSets = mesh.uvSets;
    if (uvSets[0] && override?.uvScale) {
      const [su, sv] = override.uvScale;
      uvSets = [uvSets[0].map((x, i) => x * (i % 2 === 0 ? su : sv)), ...uvSets.slice(1)];
    }
    uvSets.forEach((uv, i) => (attributes[`TEXCOORD_${i}`] = gltf.addFloatAccessor(uv, 2)));

    const hasNormals = mesh.normals !== null;
    const indices = gltf.addIndexAccessor(mesh.indices, mesh.positions.length / 3 - 1);
    const primitives: GltfPrimitive[] = [
      {
        attributes,
        indices,
        material:
          override && uvSets.length
            ? await overrideMaterial(override, hasNormals)
            : await material(props, hasNormals, uvSets.length, env),
      },
    ];
    // Gamebryo blends decal textures over the base texture, each with its own UV set. glTF has
    // one base colour texture per material, so each decal becomes a second primitive over the same
    // vertices, alpha-blended on top (cars carry their number roundels this way).
    const texturing = props.get("NiTexturingProperty") as nif.NiTexturingProperty | undefined;
    for (const decal of override ? [] : (texturing?.decals ?? [])) {
      if (uvSet(decal) >= uvSets.length) continue;
      primitives.push({
        attributes,
        indices,
        material: await material(props, hasNormals, uvSets.length, env, decal),
      });
    }
    gltf.meshes.push({ ...(geom.name ? { name: geom.name } : {}), primitives });
    return gltf.meshes.length - 1;
  }

  /** Vertex data for a geometry data block: the PS2 streamer entry if any, else generic data. */
  function meshData(ref: nif.Ref): MeshData | undefined {
    const entry = streamerEntries.get(ref);
    if (entry) return weldPs2Entry(entry);
    const data = block(ref);
    if (!data || nif.isUnknown(data)) return undefined;
    if (data.type !== "NiTriStripsData" && data.type !== "NiTriShapeData") return undefined;
    const d = data as nif.NiTriStripsData | nif.NiTriShapeData;
    if (!d.vertices || d.numVertices === 0) return undefined;
    return {
      positions: d.vertices,
      normals: d.normals,
      colors: d.colors,
      uvSets: d.uvSets,
      indices:
        d.type === "NiTriStripsData" ? stripsToTriangles(d.strips) : Uint32Array.from(d.triangles),
    };
  }

  /** The environment map applied by a node's `effects` list, if any. */
  function environmentEffect(refs: readonly nif.Ref[]): nif.NiTextureEffect | undefined {
    for (const ref of refs) {
      const e = block(ref);
      if (e?.type !== "NiTextureEffect" || nif.isUnknown(e)) continue;
      const effect = e as nif.NiTextureEffect;
      if (!effect.switchState) continue;
      if (effect.textureType !== nif.TextureEffectType.ENVIRONMENT_MAP) continue;
      if (effect.coordGen !== nif.CoordGenType.SPHERE_MAP) {
        warnings.push(`environment map with coordinate generation ${effect.coordGen} not exported`);
        continue;
      }
      return effect;
    }
    return undefined;
  }

  async function visit(
    ref: nif.Ref,
    inherited: Map<string, Block>,
    inheritedEnv?: nif.NiTextureEffect,
  ): Promise<number | undefined> {
    const b = block(ref);
    if (!b || nif.isUnknown(b)) return undefined;
    if (!("translation" in b)) return undefined; // not an NiAVObject
    const av = b as nif.NiAVObject & { type: string };
    // Animation: the object's own tracks, and on geometry its texturing property's UV tracks.
    const tracks: nif.AnimationTrack[] = nif.objectTracks(file.blocks, av);
    const hidden = (av.flags & nif.AV_FLAG_HIDDEN) !== 0;
    // A hidden object with a visibility track is shown by its animation, so it's kept (hidden).
    // The game shows some hidden geometry itself, by name (the wrecked shell `GEO_DEATH`, the
    // pieces thrown when something breaks `GEO_HULL_PIECES` and `GEO_DEBRIS`): those are kept too.
    const shownLater =
      tracks.some((t) => t.kind === "visibility") || SHOWN_BY_GAME.test(av.name ?? "");
    let uvRest: nif.TextureTransform[] = [];
    if (!options.includeHidden && hidden && !shownLater) return undefined;

    // Properties apply to the object and everything below it; nearer ones override.
    const props = new Map(inherited);
    for (const p of av.properties) {
      const prop = block(p);
      if (prop) props.set(prop.type, prop);
    }

    const r = av.rotation;
    const s = av.scale;
    // The file stores the rotation row by row for column vectors (the executable's loader
    // `0x0027cae0` puts file values 0, 3, 6 in the first axis, and the world update `0x0027c310`
    // turns a point by axis0·x + axis1·y + axis2·z), so glTF's column-major order is its transpose.
    const node: Parameters<GltfBuilder["addNode"]>[0] = {
      matrix: [
        r[0]! * s,
        r[3]! * s,
        r[6]! * s,
        0,
        r[1]! * s,
        r[4]! * s,
        r[7]! * s,
        0,
        r[2]! * s,
        r[5]! * s,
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

    // Dynamic effects apply to the subtree of the node whose effects list names them.
    const env = ("effects" in av && environmentEffect((av as nif.NiNode).effects)) || inheritedEnv;

    if (av.type === "NiTriStrips" || av.type === "NiTriShape") {
      const mesh = await geometry(ref, av as nif.NiGeometry, props, env);
      if (mesh !== undefined) node.mesh = mesh;
      const texturing = props.get("NiTexturingProperty") as nif.NiTexturingProperty | undefined;
      const uv = texturing ? nif.propertyTracks(file.blocks, texturing) : [];
      if (uv.length) {
        tracks.push(...uv);
        uvRest = nif.textureTransforms(
          texturing!,
          uv.map((t) => t.slot),
        );
      }
    } else if ("children" in av) {
      const n = av as nif.NiNode;
      let children = n.children;
      if (n.type === "NiLODNode" && highestLodOnly) children = children.slice(0, 1);
      if (n.type === "NiSwitchNode")
        children = children.slice(n.switchIndex ?? 0, (n.switchIndex ?? 0) + 1);
      const childIndices: number[] = [];
      for (const c of children) {
        const ci = await visit(c, props, env);
        if (ci !== undefined) childIndices.push(ci);
      }
      if (childIndices.length) node.children = childIndices;
    }
    if (node.mesh === undefined && !node.children) return undefined; // prune empty branches
    if (tracks.length || (hidden && shownLater)) {
      node.extras = {};
      if (tracks.length) node.extras.animations = tracks;
      if (uvRest.length) node.extras.textureTransforms = uvRest;
      if (hidden) node.extras.hidden = true;
    }
    return gltf.addNode(node);
  }

  const roots: number[] = [];
  for (const root of file.roots) {
    const index = await visit(root, new Map());
    if (index !== undefined) roots.push(index);
  }
  return {
    glb: gltf.toGlb(roots),
    stats: {
      nodes: gltf.nodes.length,
      meshes: gltf.meshes.length,
      triangles,
      textures: gltf.textures.length,
    },
    warnings,
  };
}

interface MeshData {
  positions: Float32Array;
  normals: Float32Array | null;
  colors: Float32Array | null;
  uvSets: Float32Array[];
  indices: Uint32Array;
}

/** The UV set a texture slot reads (TexDesc flags bits 0-7). */
function uvSet(desc: nif.TexDesc): number {
  return desc.flags & 0xff;
}

/**
 * Converts a PS2 streamer entry (vertices repeated in strip order) into an indexed mesh by
 * merging vertices whose attributes are identical.
 */
export function weldPs2Entry(entry: nif.Ps2GeometryEntry): MeshData {
  const n = entry.vertexCount;
  const remap = new Uint32Array(n);
  const seen = new Map<string, number>();
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    const parts: number[] = [
      entry.positions[i * 3]!,
      entry.positions[i * 3 + 1]!,
      entry.positions[i * 3 + 2]!,
    ];
    if (entry.normals)
      parts.push(entry.normals[i * 3]!, entry.normals[i * 3 + 1]!, entry.normals[i * 3 + 2]!);
    if (entry.colors) for (let k = 0; k < 4; k++) parts.push(entry.colors[i * 4 + k]!);
    for (const uv of entry.uvSets) parts.push(uv[i * 2]!, uv[i * 2 + 1]!);
    const key = parts.join(",");
    let index = seen.get(key);
    if (index === undefined) {
      index = keep.length;
      seen.set(key, index);
      keep.push(i);
    }
    remap[i] = index;
  }
  const pick = (src: Float32Array | null, size: number): Float32Array | null => {
    if (!src) return null;
    const out = new Float32Array(keep.length * size);
    keep.forEach((from, to) => out.set(src.subarray(from * size, from * size + size), to * size));
    return out;
  };
  return {
    positions: pick(entry.positions, 3)!,
    normals: pick(entry.normals, 3),
    colors: pick(entry.colors, 4),
    uvSets: entry.uvSets.map((uv) => pick(uv, 2)!),
    indices: entry.triangles.map((i) => remap[i]!),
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

/**
 * How a mesh's colour is computed, from its NiVertexColorProperty: whether lighting is
 * emissive-only (pre-lit, no dynamic lights) and which material term the vertex colours replace.
 * Without the property, vertex colours act as ambient/diffuse under normal lighting.
 */
export function vertexLighting(props: Map<string, { type: string }>): {
  emissiveOnly: boolean;
  source: "ignore" | "emissive" | "ambientDiffuse";
} {
  const vc = props.get("NiVertexColorProperty") as nif.NiFlagsProperty | undefined;
  if (!vc) return { emissiveOnly: false, source: "ambientDiffuse" };
  const sources = ["ignore", "emissive", "ambientDiffuse"] as const;
  return {
    emissiveOnly: ((vc.flags >>> 3) & 1) === 0,
    source: sources[(vc.flags >>> 4) & 3] ?? "ambientDiffuse",
  };
}

/** Gamebryo `NiAlphaProperty` blend factors (the values that matter here). */
export const BlendFactor = { ONE: 0, ZERO: 1, SRC_ALPHA: 6, INV_SRC_ALPHA: 7 } as const;

/** Source and destination blend factors from `NiAlphaProperty` flags (bits 1–4 and 5–8). */
export function blendFactors(flags: number): { src: number; dst: number } {
  return { src: (flags >>> 1) & 0xf, dst: (flags >>> 5) & 0xf };
}

/**
 * Texture alpha encoding for a parsed file: every texture in a PS2 file uses the PS2 range
 * (0x80 = opaque), whether or not it carries the PS2-native pixel format flag.
 */
export function alphaRange(file: nif.NifFile): "ps2" | "full" {
  return file.platform === "ps2" ? "ps2" : "full";
}

/** Converts one sRGB-encoded channel (0..1) to linear, as glTF expects for colours. */
export function srgbToLinear(c: number): number {
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Converts RGBA vertex colours from sRGB to linear (alpha is already linear). */
function srgbColorsToLinear(colors: Float32Array): Float32Array {
  return colors.map((c, i) => (i % 4 === 3 ? c : srgbToLinear(c)));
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
