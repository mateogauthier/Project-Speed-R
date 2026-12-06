// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { encodePng, nif } from "@speed-r/formats";
import { alphaRange, type MaterialOverride, type TextureOverride } from "./nif-to-gltf.ts";

/**
 * Road textures of one track, by role. The names are the resource names used in the track's
 * `resources.xml`.
 */
export const ROAD_TEXTURE_ROLES = {
  road: "track_colourmap",
  startGrid: "startgrid_colourmap",
  tunnel: "tunnel_colourmap",
} as const;

export type RoadTextureRole = keyof typeof ROAD_TEXTURE_ROLES;

/**
 * Road UVs run U 0..2 around the closed road profile (driving surface at 0.25..1.75); halving U
 * puts the texture centre on the centre line and its edge stripes on the kerbs. V is scaled per
 * segment by the `.trk` repeat factor.
 */
const ROAD_U_SCALE = 0.5;

/** Extracts `name -> path` for the texture resources listed in a `resources.xml` file. */
export function parseTextureResources(xml: string): Map<string, string> {
  const active = xml.replace(/<!--[\s\S]*?-->/g, "");
  const out = new Map<string, string>();
  const entry =
    /<MabTextureResourceFile>[\s\S]*?<name>\s*([^<]+?)\s*<\/name>[\s\S]*?<path>\s*([^<]+?)\s*<\/path>[\s\S]*?<\/MabTextureResourceFile>/g;
  for (const m of active.matchAll(entry)) out.set(m[1]!, m[2]!.replace(/\\/g, "/"));
  return out;
}

/** Decodes the (first) embedded texture of a texture-container NIF to PNG. */
export async function nifTextureToPng(
  file: nif.NifFile,
  textureOverride?: TextureOverride,
): Promise<Uint8Array | undefined> {
  const source = file.blocks.find((b) => b.type === "NiSourceTexture" && !nif.isUnknown(b)) as
    nif.NiSourceTexture | undefined;
  const pixels = (source && file.blocks[source.pixelData]) as nif.NiPixelData | undefined;
  if (!source || !pixels || nif.isUnknown(pixels)) return undefined;
  const palette = file.blocks[pixels.palette] as nif.NiPalette | undefined;
  const decoded = nif.decodePixelData(pixels, palette, { alphaRange: alphaRange(file) });
  return encodePng((await textureOverride?.(source, decoded)) ?? decoded);
}

export interface TrackMaterialResult {
  override: (geometryRef: nif.Ref) => MaterialOverride | undefined;
  warnings: string[];
}

/**
 * Assigns road textures to the meshes of a baked track layout (`tracks/tNN/geo/*.nif`).
 *
 * The matching `.trk` holds one `SRTrackGeometrySaveExtraData` per road segment, in the same
 * order as the segment nodes (`NiLODNode`) of the geo file. Its surface type picks the texture:
 * road and start-grid segments hold one mesh; tunnel segments hold the road surface followed by
 * the tunnel ceiling.
 */
export function trackMaterials(
  geo: nif.NifFile,
  trk: nif.NifFile,
  textures: Partial<Record<RoadTextureRole, Uint8Array>>,
  trackId: string,
): TrackMaterialResult {
  const warnings: string[] = [];
  const segments = trk.blocks.filter(
    (b): b is nif.SRTrackGeometrySaveExtraData => b.type === "SRTrackGeometrySaveExtraData",
  );
  const segmentNodes = geo.blocks
    .map((b, i) => [b, i] as const)
    .filter(([b]) => b.type === "NiLODNode");
  const assignment = new Map<nif.Ref, { role: RoadTextureRole; vScale: number }>();

  if (segments.length !== segmentNodes.length) {
    warnings.push(
      `track segments: ${segments.length} in .trk but ${segmentNodes.length} in the geo file`,
    );
  } else {
    segmentNodes.forEach(([, index], k) => {
      const meshes = geometryUnder(geo, index);
      const { surface, vScale } = segments[k]!;
      meshes.forEach((ref, m) => {
        let role: RoadTextureRole;
        if (surface === nif.TrackSurface.START_GRID) role = "startGrid";
        else if (surface === nif.TrackSurface.TUNNEL && m > 0) role = "tunnel";
        else role = "road";
        assignment.set(ref, { role, vScale });
      });
    });
  }

  for (const role of new Set([...assignment.values()].map((a) => a.role))) {
    if (!textures[role]) warnings.push(`missing ${ROAD_TEXTURE_ROLES[role]} texture`);
  }

  return {
    warnings,
    override(ref) {
      const a = assignment.get(ref);
      const texture = a ? textures[a.role] : undefined;
      if (!a || !texture) return undefined;
      return {
        key: a.role,
        name: `${trackId}_${ROAD_TEXTURE_ROLES[a.role]}`,
        texture,
        uvScale: [ROAD_U_SCALE, a.vScale],
      };
    },
  };
}

/** Geometry blocks below a node, depth first, in child order. */
function geometryUnder(file: nif.NifFile, ref: nif.Ref): nif.Ref[] {
  const out: nif.Ref[] = [];
  const visit = (r: nif.Ref): void => {
    const b = file.blocks[r];
    if (!b || nif.isUnknown(b)) return;
    if (b.type === "NiTriStrips" || b.type === "NiTriShape") out.push(r);
    else if ("children" in b) for (const c of (b as nif.NiNode).children) visit(c);
  };
  visit(ref);
  return out;
}
