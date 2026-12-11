// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Block parsers for the subset of Gamebryo 20.3.0.9 (user version 0) needed to export models
 * and textures. Field layouts follow the community nif.xml (niftools) for this version.
 */

import { BinaryReader } from "../binary.ts";
import {
  readBoolData,
  readBoolInterpolator,
  readFloatData,
  readFloatInterpolator,
  readSingleInterpController,
  readTextureTransformController,
  readTransformData,
  readTransformInterpolator,
  type AnimationBlock,
} from "./animation.ts";
import { readPs2GeometryStreamer, type NiPS2GeometryStreamer } from "./ps2-geometry.ts";
import {
  readTrackGeometry,
  readTrackPiece,
  type SRTrackGeometrySaveExtraData,
  type SRTrackPieceSaveData,
} from "./track.ts";

/** A reference to another block by index, or -1 for none. */
export type Ref = number;

/**
 * Platform the file was exported for. PS2 files store two extra fields (`PS2 L`, `PS2 K`) in
 * every texture slot, which niftools only documents for much older versions.
 */
export type NifPlatform = "generic" | "ps2";

/** Reader for block data: binary primitives plus NIF string-table and reference helpers. */
export class NifReader extends BinaryReader {
  constructor(
    bytes: Uint8Array,
    littleEndian: boolean,
    private readonly strings: readonly string[],
    /** Platform-specific layout variant; see {@link NifPlatform}. */
    readonly platform: NifPlatform,
  ) {
    super(bytes, littleEndian);
  }

  /** A `string` field: an index into the header string table (-1 for none). */
  str(): string | null {
    const i = this.i32();
    return i < 0 ? null : (this.strings[i] ?? null);
  }

  ref(): Ref {
    return this.i32();
  }

  refs(): Ref[] {
    return this.array(this.u32(), () => this.ref());
  }

  bool(): boolean {
    return this.u8() !== 0;
  }

  vec3(): [number, number, number] {
    return [this.f32(), this.f32(), this.f32()];
  }

  color3(): [number, number, number] {
    return this.vec3();
  }
}

// ---------------------------------------------------------------------------------------------
// Base classes

export interface NiObjectNET {
  name: string | null;
  extraData: Ref[];
  controller: Ref;
}

function readObjectNET(r: NifReader): NiObjectNET {
  return { name: r.str(), extraData: r.refs(), controller: r.ref() };
}

export interface NiAVObject extends NiObjectNET {
  flags: number;
  translation: [number, number, number];
  /** 3×3 rotation matrix, row by row, for column vectors (glTF needs its transpose). */
  rotation: Float32Array;
  scale: number;
  properties: Ref[];
  collision: Ref;
}

function readAVObject(r: NifReader): NiAVObject {
  return {
    ...readObjectNET(r),
    flags: r.u16(),
    translation: r.vec3(),
    rotation: r.f32Array(9),
    scale: r.f32(),
    properties: r.refs(),
    collision: r.ref(),
  };
}

/** NiAVObject flag bit: object is hidden (APP_CULLED). */
export const AV_FLAG_HIDDEN = 0x1;

// ---------------------------------------------------------------------------------------------
// Scene graph

export interface NiNode extends NiAVObject {
  type: "NiNode" | "NiBillboardNode" | "NiLODNode" | "NiSwitchNode" | "NiSortAdjustNode";
  children: Ref[];
  effects: Ref[];
  /** NiSwitchNode/NiLODNode: index of the active child. */
  switchIndex?: number;
  /** NiLODNode: reference to the LOD range data. */
  lodData?: Ref;
  /** NiBillboardNode: billboard mode. */
  billboardMode?: number;
}

function readNode(r: NifReader, type: NiNode["type"]): NiNode {
  const node: NiNode = { type, ...readAVObject(r), children: r.refs(), effects: r.refs() };
  if (type === "NiSwitchNode" || type === "NiLODNode") {
    r.u16(); // switch flags
    node.switchIndex = r.u32();
    if (type === "NiLODNode") node.lodData = r.ref();
  } else if (type === "NiBillboardNode") {
    node.billboardMode = r.u16();
  } else if (type === "NiSortAdjustNode") {
    r.u32(); // sorting mode
  }
  return node;
}

export interface NiGeometry extends NiAVObject {
  type: "NiTriStrips" | "NiTriShape";
  data: Ref;
  skinInstance: Ref;
  materialNames: (string | null)[];
  activeMaterial: number;
}

function readGeometry(r: NifReader, type: NiGeometry["type"]): NiGeometry {
  const base = readAVObject(r);
  const data = r.ref();
  const skinInstance = r.ref();
  const numMaterials = r.u32();
  const materialNames = r.array(numMaterials, () => r.str());
  r.skip(4 * numMaterials); // material extra data
  const activeMaterial = r.i32();
  r.bool(); // material needs update
  return { type, ...base, data, skinInstance, materialNames, activeMaterial };
}

export interface NiGeometryData {
  numVertices: number;
  vertices: Float32Array | null;
  normals: Float32Array | null;
  center: [number, number, number];
  radius: number;
  /** RGBA, 4 floats per vertex. */
  colors: Float32Array | null;
  /** One array of UV pairs per set. */
  uvSets: Float32Array[];
  additionalData: Ref;
}

function readGeometryData(r: NifReader): NiGeometryData {
  r.i32(); // group id
  const numVertices = r.u16();
  r.u8(); // keep flags
  r.u8(); // compress flags
  const vertices = r.bool() ? r.f32Array(numVertices * 3) : null;
  const dataFlags = r.u16();
  const hasNormals = r.bool();
  const normals = hasNormals ? r.f32Array(numVertices * 3) : null;
  if (hasNormals && dataFlags & 0x1000) r.skip(numVertices * 3 * 4 * 2); // tangents, bitangents
  const center = r.vec3();
  const radius = r.f32();
  const colors = r.bool() ? r.f32Array(numVertices * 4) : null;
  const uvSets = r.array(dataFlags & 0x3f, () => r.f32Array(numVertices * 2));
  r.u16(); // consistency flags
  const additionalData = r.ref();
  return { numVertices, vertices, normals, center, radius, colors, uvSets, additionalData };
}

export interface NiTriStripsData extends NiGeometryData {
  type: "NiTriStripsData";
  numTriangles: number;
  strips: Uint16Array[];
}

function readTriStripsData(r: NifReader): NiTriStripsData {
  const base = readGeometryData(r);
  const numTriangles = r.u16();
  const numStrips = r.u16();
  const lengths = r.u16Array(numStrips);
  // Wii geometry kept in SRWiiDisplayList leaves a stub here with no vertices and no strips, and
  // the Wii exporter omits the trailing "has points" flag in that case.
  const hasPoints = numStrips > 0 || r.remaining > 0 ? r.bool() : false;
  const strips = hasPoints ? Array.from(lengths, (n) => r.u16Array(n)) : [];
  return { type: "NiTriStripsData", ...base, numTriangles, strips };
}

export interface NiTriShapeData extends NiGeometryData {
  type: "NiTriShapeData";
  triangles: Uint16Array;
}

function readTriShapeData(r: NifReader): NiTriShapeData {
  const base = readGeometryData(r);
  const numTriangles = r.u16();
  r.u32(); // num triangle points
  const triangles = r.bool() ? r.u16Array(numTriangles * 3) : new Uint16Array(0);
  const numMatchGroups = r.u16();
  for (let i = 0; i < numMatchGroups; i++) r.skip(r.u16() * 2);
  return { type: "NiTriShapeData", ...base, triangles };
}

// ---------------------------------------------------------------------------------------------
// Dynamic effects

/** NiTextureEffect texture type (`EffectType`). */
export const TextureEffectType = {
  PROJECTED_LIGHT: 0,
  PROJECTED_SHADOW: 1,
  ENVIRONMENT_MAP: 2,
  FOG_MAP: 3,
} as const;

/** NiTextureEffect coordinate generation (`CoordGenType`). */
export const CoordGenType = {
  WORLD_PARALLEL: 0,
  WORLD_PERSPECTIVE: 1,
  SPHERE_MAP: 2,
  SPECULAR_CUBE_MAP: 3,
  DIFFUSE_CUBE_MAP: 4,
} as const;

/**
 * A projected texture: on the PS2 cars, the sphere-mapped reflection. Gamebryo applies an effect
 * to the subtrees whose `effects` list names it; the car files leave those lists empty, so the
 * game attaches it in code (see docs/formats/nif.md).
 */
export interface NiTextureEffect extends NiAVObject {
  type: "NiTextureEffect";
  switchState: boolean;
  affectedNodes: Ref[];
  /** Row-major 3×3 projection matrix. */
  modelProjection: Float32Array;
  modelTranslation: [number, number, number];
  filtering: number;
  clamping: number;
  textureType: number;
  coordGen: number;
  source: Ref;
  enablePlane: boolean;
  /** Clipping plane: normal and constant. */
  plane: [number, number, number, number];
}

function readTextureEffect(r: NifReader): NiTextureEffect {
  return {
    type: "NiTextureEffect",
    ...readAVObject(r),
    switchState: r.bool(),
    affectedNodes: r.refs(),
    modelProjection: r.f32Array(9),
    modelTranslation: r.vec3(),
    filtering: r.u32(),
    clamping: r.u32(),
    textureType: r.u32(),
    coordGen: r.u32(),
    source: r.ref(),
    enablePlane: r.bool(),
    plane: [r.f32(), r.f32(), r.f32(), r.f32()],
  };
}

// ---------------------------------------------------------------------------------------------
// Properties

export interface TexDesc {
  source: Ref;
  /** Packed: bits 0-7 UV set, 8-11 filter mode, 12-15 clamp mode. */
  flags: number;
  transform: {
    translation: [number, number];
    scale: [number, number];
    rotation: number;
    method: number;
    center: [number, number];
  } | null;
}

function readTexDesc(r: NifReader): TexDesc {
  const source = r.ref();
  const flags = r.u16();
  if (r.platform === "ps2") r.skip(4); // PS2 L, PS2 K (mipmap LOD settings)
  const transform = r.bool()
    ? {
        translation: [r.f32(), r.f32()] as [number, number],
        scale: [r.f32(), r.f32()] as [number, number],
        rotation: r.f32(),
        method: r.u32(),
        center: [r.f32(), r.f32()] as [number, number],
      }
    : null;
  return { source, flags, transform };
}

export interface NiTexturingProperty extends NiObjectNET {
  type: "NiTexturingProperty";
  flags: number;
  base: TexDesc | null;
  dark: TexDesc | null;
  detail: TexDesc | null;
  gloss: TexDesc | null;
  glow: TexDesc | null;
  bump: TexDesc | null;
  normal: TexDesc | null;
  parallax: TexDesc | null;
  decals: TexDesc[];
  shaderTextures: { map: TexDesc; mapId: number }[];
}

function readTexturingProperty(r: NifReader): NiTexturingProperty {
  const net = readObjectNET(r);
  const flags = r.u16();
  const count = r.u32();
  const opt = () => (r.bool() ? readTexDesc(r) : null);
  const base = opt();
  const dark = opt();
  const detail = opt();
  const gloss = opt();
  const glow = opt();
  let bump: TexDesc | null = null;
  if (r.bool()) {
    bump = readTexDesc(r);
    r.skip(4 * 6); // luma scale, luma offset, 2×2 matrix
  }
  const normal = opt();
  let parallax: TexDesc | null = null;
  if (r.bool()) {
    parallax = readTexDesc(r);
    r.f32(); // parallax offset
  }
  const decals: TexDesc[] = [];
  for (let i = 0; i < 4; i++) {
    // Decal slot i exists only when the texture count covers it (9, 10, 11, 12).
    if (count >= 9 + i) {
      const d = opt();
      if (d) decals.push(d);
    }
  }
  const shaderTextures = r
    .array(r.u32(), () => {
      if (!r.bool()) return null;
      return { map: readTexDesc(r), mapId: r.u32() };
    })
    .filter((x): x is { map: TexDesc; mapId: number } => x !== null);
  return {
    type: "NiTexturingProperty",
    ...net,
    flags,
    base,
    dark,
    detail,
    gloss,
    glow,
    bump,
    normal,
    parallax,
    decals,
    shaderTextures,
  };
}

export interface NiMaterialProperty extends NiObjectNET {
  type: "NiMaterialProperty";
  ambient: [number, number, number];
  diffuse: [number, number, number];
  specular: [number, number, number];
  emissive: [number, number, number];
  glossiness: number;
  alpha: number;
}

function readMaterialProperty(r: NifReader): NiMaterialProperty {
  return {
    type: "NiMaterialProperty",
    ...readObjectNET(r),
    ambient: r.color3(),
    diffuse: r.color3(),
    specular: r.color3(),
    emissive: r.color3(),
    glossiness: r.f32(),
    alpha: r.f32(),
  };
}

export interface NiAlphaProperty extends NiObjectNET {
  type: "NiAlphaProperty";
  /** Bit 0: blending enabled; bit 9: alpha test enabled; bits 10-12: test function. */
  flags: number;
  threshold: number;
}

function readAlphaProperty(r: NifReader): NiAlphaProperty {
  return { type: "NiAlphaProperty", ...readObjectNET(r), flags: r.u16(), threshold: r.u8() };
}

/** Properties consisting of NiObjectNET plus a 16-bit flags field. */
export interface NiFlagsProperty extends NiObjectNET {
  type:
    | "NiVertexColorProperty"
    | "NiZBufferProperty"
    | "NiShadeProperty"
    | "NiSpecularProperty"
    | "NiWireframeProperty"
    | "NiDitherProperty";
  flags: number;
}

function readFlagsProperty(r: NifReader, type: NiFlagsProperty["type"]): NiFlagsProperty {
  return { type, ...readObjectNET(r), flags: r.u16() };
}

export interface NiStencilProperty extends NiObjectNET {
  type: "NiStencilProperty";
  flags: number;
  ref: number;
  mask: number;
}

function readStencilProperty(r: NifReader): NiStencilProperty {
  return {
    type: "NiStencilProperty",
    ...readObjectNET(r),
    flags: r.u16(),
    ref: r.u32(),
    mask: r.u32(),
  };
}

// ---------------------------------------------------------------------------------------------
// Textures

export interface NiSourceTexture extends NiObjectNET {
  type: "NiSourceTexture";
  useExternal: boolean;
  fileName: string | null;
  pixelData: Ref;
  pixelLayout: number;
  useMipmaps: number;
  alphaFormat: number;
}

function readSourceTexture(r: NifReader): NiSourceTexture {
  const net = readObjectNET(r);
  const useExternal = r.u8() !== 0;
  const fileName = r.str();
  const pixelData = r.ref(); // "unknown link" when external, pixel data otherwise
  const pixelLayout = r.u32();
  const useMipmaps = r.u32();
  const alphaFormat = r.u32();
  r.u8(); // is static
  r.bool(); // direct render
  r.bool(); // persist render data
  return {
    type: "NiSourceTexture",
    ...net,
    useExternal,
    fileName,
    pixelData: useExternal ? -1 : pixelData,
    pixelLayout,
    useMipmaps,
    alphaFormat,
  };
}

export interface PixelChannel {
  type: number;
  convention: number;
  bits: number;
  signed: boolean;
}

export interface NiPixelFormat {
  pixelFormat: number;
  bitsPerPixel: number;
  rendererHint: number;
  extraData: number;
  formatFlags: number;
  tiling: number;
  srgb: boolean;
  channels: PixelChannel[];
}

function readPixelFormat(r: NifReader): NiPixelFormat {
  return {
    pixelFormat: r.u32(),
    bitsPerPixel: r.u8(),
    rendererHint: r.u32(),
    extraData: r.u32(),
    formatFlags: r.u8(),
    tiling: r.u32(),
    srgb: r.bool(),
    channels: r.array(4, () => ({
      type: r.u32(),
      convention: r.u32(),
      bits: r.u8(),
      signed: r.bool(),
    })),
  };
}

export interface MipMap {
  width: number;
  height: number;
  offset: number;
}

export interface NiPixelData extends NiPixelFormat {
  type: "NiPixelData" | "NiPersistentSrcTextureRendererData";
  palette: Ref;
  bytesPerPixel: number;
  mipmaps: MipMap[];
  numFaces: number;
  pixels: Uint8Array;
  /** NiPersistentSrcTextureRendererData only: platform the data was prepared for. */
  platform?: number;
}

function readPixelData(r: NifReader, type: NiPixelData["type"]): NiPixelData {
  const format = readPixelFormat(r);
  const palette = r.ref();
  const numMipmaps = r.u32();
  const bytesPerPixel = r.u32();
  const mipmaps = r.array(numMipmaps, () => ({ width: r.u32(), height: r.u32(), offset: r.u32() }));
  const numPixels = r.u32();
  let numFaces = 1;
  let platform: number | undefined;
  if (type === "NiPixelData") {
    numFaces = r.u32();
  } else {
    r.u32(); // "pad num pixels": a second, smaller size; the data uses numPixels
    numFaces = r.u32();
    platform = r.u32();
  }
  const pixels = r.bytesView(numPixels * numFaces);
  const out: NiPixelData = { type, ...format, palette, bytesPerPixel, mipmaps, numFaces, pixels };
  if (platform !== undefined) out.platform = platform;
  return out;
}

export interface NiPalette {
  type: "NiPalette";
  hasAlpha: boolean;
  /** RGBA bytes, 4 per entry. */
  entries: Uint8Array;
}

function readPalette(r: NifReader): NiPalette {
  const hasAlpha = r.u8() !== 0;
  const count = r.u32();
  return { type: "NiPalette", hasAlpha, entries: r.bytesView(count * 4) };
}

// ---------------------------------------------------------------------------------------------
// Extra data

export interface NiExtraData {
  type: "NiStringExtraData" | "NiIntegerExtraData" | "NiBooleanExtraData" | "NiFloatExtraData";
  name: string | null;
  value: string | number | boolean | null;
}

function readExtraData(r: NifReader, type: NiExtraData["type"]): NiExtraData {
  const name = r.str();
  let value: NiExtraData["value"];
  switch (type) {
    case "NiStringExtraData":
      value = r.str();
      break;
    case "NiIntegerExtraData":
      value = r.u32();
      break;
    case "NiBooleanExtraData":
      value = r.bool();
      break;
    case "NiFloatExtraData":
      value = r.f32();
      break;
  }
  return { type, name, value };
}

// ---------------------------------------------------------------------------------------------
// Registry

export type NifBlock =
  | NiNode
  | NiGeometry
  | NiTriStripsData
  | NiTriShapeData
  | NiTextureEffect
  | NiTexturingProperty
  | NiMaterialProperty
  | NiAlphaProperty
  | NiFlagsProperty
  | NiStencilProperty
  | NiSourceTexture
  | NiPixelData
  | NiPalette
  | NiExtraData
  | NiPS2GeometryStreamer
  | SRTrackPieceSaveData
  | SRTrackGeometrySaveExtraData
  | AnimationBlock;

type BlockParser = (r: NifReader) => NifBlock;

export const BLOCK_PARSERS: Readonly<Record<string, BlockParser>> = {
  NiNode: (r) => readNode(r, "NiNode"),
  NiBillboardNode: (r) => readNode(r, "NiBillboardNode"),
  NiLODNode: (r) => readNode(r, "NiLODNode"),
  NiSwitchNode: (r) => readNode(r, "NiSwitchNode"),
  NiSortAdjustNode: (r) => readNode(r, "NiSortAdjustNode"),
  NiTriStrips: (r) => readGeometry(r, "NiTriStrips"),
  NiTriShape: (r) => readGeometry(r, "NiTriShape"),
  NiTriStripsData: readTriStripsData,
  NiTriShapeData: readTriShapeData,
  NiTextureEffect: readTextureEffect,
  NiTexturingProperty: readTexturingProperty,
  NiMaterialProperty: readMaterialProperty,
  NiAlphaProperty: readAlphaProperty,
  NiVertexColorProperty: (r) => readFlagsProperty(r, "NiVertexColorProperty"),
  NiZBufferProperty: (r) => readFlagsProperty(r, "NiZBufferProperty"),
  NiShadeProperty: (r) => readFlagsProperty(r, "NiShadeProperty"),
  NiSpecularProperty: (r) => readFlagsProperty(r, "NiSpecularProperty"),
  NiWireframeProperty: (r) => readFlagsProperty(r, "NiWireframeProperty"),
  NiDitherProperty: (r) => readFlagsProperty(r, "NiDitherProperty"),
  NiStencilProperty: readStencilProperty,
  NiSourceTexture: readSourceTexture,
  NiPixelData: (r) => readPixelData(r, "NiPixelData"),
  NiPersistentSrcTextureRendererData: (r) => readPixelData(r, "NiPersistentSrcTextureRendererData"),
  NiPalette: readPalette,
  NiPS2GeometryStreamer: readPs2GeometryStreamer,
  SRTrackPieceSaveData: readTrackPiece,
  SRTrackGeometrySaveExtraData: readTrackGeometry,
  NiStringExtraData: (r) => readExtraData(r, "NiStringExtraData"),
  NiIntegerExtraData: (r) => readExtraData(r, "NiIntegerExtraData"),
  NiBooleanExtraData: (r) => readExtraData(r, "NiBooleanExtraData"),
  NiFloatExtraData: (r) => readExtraData(r, "NiFloatExtraData"),
  NiTransformController: (r) => readSingleInterpController(r, "NiTransformController"),
  NiVisController: (r) => readSingleInterpController(r, "NiVisController"),
  NiFloatExtraDataController: (r) => readSingleInterpController(r, "NiFloatExtraDataController"),
  NiTextureTransformController: readTextureTransformController,
  NiTransformInterpolator: readTransformInterpolator,
  NiBoolInterpolator: readBoolInterpolator,
  NiFloatInterpolator: readFloatInterpolator,
  NiTransformData: readTransformData,
  NiBoolData: readBoolData,
  NiFloatData: readFloatData,
};
