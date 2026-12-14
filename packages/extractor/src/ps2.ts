// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import {
  decodePhysics,
  encodePng,
  decodeImageFile,
  decodeTrackLayout,
  decodeMenuDef,
  decodeStringTable,
  decodeTrackRegistry,
  decodeVehicleRegistry,
  nif,
  openIso9660,
  parseXds,
  xdsToJson,
  openZip,
  type AssetManifest,
  type AssetManifestEntry,
  type ByteSource,
} from "@speed-r/formats";
import { nifToGltf, type NifToGltfOptions, type TextureOverride } from "./nif-to-gltf.ts";
import { WII_ZIP_PREFIX, type WiiUpgradeLayer } from "./wii-upgrade.ts";
import { trackLayoutDebugGlb, trackLayoutJson } from "./track-layout.ts";
import { trackProfilesJson } from "./track-profiles.ts";
import { physicsDebugGlb } from "./physics-debug.ts";
import { extractSounds, type SoundEncoder } from "./audio.ts";
import { engineTrailOutlets, wheelLocators } from "./engine-trail.ts";
import {
  nifTextureToPng,
  parseTextureResources,
  ROAD_TEXTURE_ROLES,
  trackMaterials,
  type RoadTextureRole,
} from "./track-materials.ts";

/** The road profiles, written as `game/profiles.json` too. */
const PROFILE_DICTIONARY = "game/profile_dictionary.xds";

/** Serial number of the supported PS2 disc (NTSC-U, v1.02). */
export const PS2_SERIAL = "SLUS_218.12";

export interface ExtractPs2Options {
  /** Writes one output file (path relative to the asset root). */
  write(path: string, data: Uint8Array): Promise<void>;
  /** Only process zip entries whose path matches. */
  filter?: (zipPath: string) => boolean;
  onProgress?: (done: number, total: number, path: string) => void;
  /** Wii upgrade layer: replaces PS2 textures with matching Wii ones (optional). */
  wii?: WiiUpgradeLayer;
  /** Compresses the decoded sounds (the CLI's uses ffmpeg); without it they're written as WAV. */
  soundEncoder?: SoundEncoder;
  /** Sounds encoded at once. */
  soundConcurrency?: number;
}

const DATA_ZIP = "DATA/PS2.ZIP";
const ZIP_PREFIX = "ps2_ps2/";

/**
 * Extracts the game data from a PS2 disc image: models are converted to glTF, data and script
 * files are copied unchanged, sound banks are decoded (to WAV, or compressed by the caller's
 * encoder). Video is not handled yet.
 */
export async function extractPs2(
  iso: ByteSource,
  options: ExtractPs2Options,
): Promise<AssetManifest> {
  const disc = await openIso9660(iso);
  if (!disc.find(PS2_SERIAL)) {
    throw new Error(`not the supported PS2 disc: ${PS2_SERIAL} not found on the image`);
  }
  const zipEntry = disc.find(DATA_ZIP);
  if (!zipEntry) throw new Error(`${DATA_ZIP} not found on the disc`);
  const zip = await openZip(disc.open(zipEntry));

  const entries = zip.entries.filter((e) => !options.filter || options.filter(e.path));
  const manifest: AssetManifest = {
    generator: "Project Speed-R extractor",
    formatVersion: 1,
    source: { platform: "ps2", serial: PS2_SERIAL },
    entries: [],
  };

  const readZip = async (path: string): Promise<Uint8Array | undefined> => {
    const e = zip.find(ZIP_PREFIX + path);
    return e ? zip.read(e) : undefined;
  };

  // Road textures per track, decoded once (track id -> role -> PNG).
  const roadTextures = new Map<string, Partial<Record<RoadTextureRole, Uint8Array>>>();
  async function roadTexturesFor(trackId: string) {
    let textures = roadTextures.get(trackId);
    if (textures) return textures;
    textures = {};
    const xml = await readZip(`tracks/${trackId}/resources.xml`);
    if (xml) {
      const resources = parseTextureResources(new TextDecoder().decode(xml));
      for (const [role, name] of Object.entries(ROAD_TEXTURE_ROLES) as [
        RoadTextureRole,
        string,
      ][]) {
        const path = resources.get(name);
        const bytes = path ? await readZip(path) : undefined;
        const png = bytes
          ? await nifTextureToPng(
              nif.parseNif(bytes, { platform: "ps2" }),
              wiiOverride(path!.toLowerCase()).override,
            )
          : undefined;
        if (png) textures[role] = png;
      }
    }
    roadTextures.set(trackId, textures);
    return textures;
  }

  /** The Wii texture override for one PS2 file, counting the textures it replaced. */
  function wiiOverride(path: string): { override?: TextureOverride; upgraded: () => number } {
    const wii = options.wii;
    if (!wii) return { upgraded: () => 0 };
    let upgraded = 0;
    return {
      upgraded: () => upgraded,
      async override(source, image) {
        const replacement = await wii.replace(path, source.fileName ?? "", image);
        if (replacement) upgraded++;
        return replacement;
      },
    };
  }

  for (const [i, entry] of entries.entries()) {
    options.onProgress?.(i, entries.length, entry.path);
    const relative = entry.path.toLowerCase().startsWith(ZIP_PREFIX)
      ? entry.path.slice(ZIP_PREFIX.length)
      : entry.path;
    const data = await zip.read(entry);
    const ext = relative.slice(relative.lastIndexOf(".") + 1).toLowerCase();

    if (ext === "nif") {
      // Wii upgrade: a whole Wii car model, or else matching Wii textures on the PS2 model.
      const wiiModel = await options.wii?.model(relative);
      const parsed = wiiModel ?? nif.parseNif(data, { platform: "ps2" });
      const wii = wiiModel ? { upgraded: () => 0 } : wiiOverride(relative);
      const convertOptions: NifToGltfOptions = wii.override
        ? { textureOverride: wii.override }
        : {};
      const warnings: string[] = [];
      const trackGeo = /^tracks\/(t\d\d)\/geo\/(.+)\.nif$/i.exec(relative);
      if (trackGeo) {
        const [, trackId, layout] = trackGeo as unknown as [string, string, string];
        const trkBytes = await readZip(`tracks/${trackId}/geo/${layout}.trk`);
        if (trkBytes) {
          const materials = trackMaterials(
            parsed,
            nif.parseNif(trkBytes, { platform: "ps2" }),
            await roadTexturesFor(trackId.toLowerCase()),
            trackId.toLowerCase(),
          );
          convertOptions.materialOverride = materials.override;
          warnings.push(...materials.warnings);
        } else {
          warnings.push(`no ${layout}.trk next to the track layout`);
        }
      }
      const result = await nifToGltf(parsed, convertOptions);
      result.warnings.push(...warnings);
      const path = relative.replace(/\.nif$/i, ".glb");
      await options.write(path, result.glb);
      const item: AssetManifestEntry = {
        path,
        source: wiiModel ? WII_ZIP_PREFIX + relative : entry.path,
        ...(wiiModel ? { sourcePlatform: "wii" as const } : {}),
        kind: "model",
        bytes: result.glb.byteLength,
        stats: {
          meshes: result.stats.meshes,
          triangles: result.stats.triangles,
          textures: result.stats.textures,
        },
      };
      if (wii.upgraded()) item.stats!.wiiTextures = wii.upgraded();
      if (result.warnings.length) item.warnings = result.warnings;
      manifest.entries.push(item);
      // A car model's engine trail outlets and wheels (engine-trail.ts), from the PS2 model.
      if (/^game\/models\//i.test(relative)) {
        const ps2Model = wiiModel ? nif.parseNif(data, { platform: "ps2" }) : parsed;
        const wheels = wheelLocators(ps2Model);
        if (wheels) {
          const wheelsPath = relative.replace(/\.nif$/i, ".wheels.json");
          const bytes = new TextEncoder().encode(JSON.stringify(wheels));
          await options.write(wheelsPath, bytes);
          manifest.entries.push({
            path: wheelsPath,
            source: entry.path,
            kind: "data",
            bytes: bytes.byteLength,
          });
        }
        const outlets = engineTrailOutlets(ps2Model);
        if (outlets.length) {
          const trailPath = relative.replace(/\.nif$/i, ".trail.json");
          const bytes = new TextEncoder().encode(JSON.stringify(outlets));
          await options.write(trailPath, bytes);
          manifest.entries.push({
            path: trailPath,
            source: entry.path,
            kind: "data",
            bytes: bytes.byteLength,
          });
        }
      }
      // The front end's images and each track's colour grading texture (`grading.nif`, see
      // docs/executable/post-effects.md) are texture-only NIFs: also write them as PNG.
      if (isImageNif(relative) && result.stats.meshes === 0) {
        const png = await uiImagePng(parsed);
        if (png) {
          const pngPath = relative.replace(/\.nif$/i, ".png");
          await options.write(pngPath, png);
          manifest.entries.push({
            path: pngPath,
            source: entry.path,
            kind: "image",
            bytes: png.byteLength,
          });
        }
      }
    } else {
      // .trk files are also copied as data: they hold track metadata (segments, pieces) that
      // the game logic will need, not renderable geometry.
      const kind =
        ext === "xml" || ext === "xds" || ext === "trk" || ext === "rpl"
          ? "data"
          : ext === "lua" || ext === "luc"
            ? "script"
            : "other";
      await options.write(relative, data);
      manifest.entries.push({ path: relative, source: entry.path, kind, bytes: data.byteLength });
      if (options.wii && TRACK_POST_SETTINGS.test(relative)) {
        for (const out of await wiiScreenFilter(options.wii, relative)) {
          await options.write(out.path, out.bytes);
          manifest.entries.push({
            ...out,
            source: WII_ZIP_PREFIX + out.wiiPath,
            bytes: out.bytes.byteLength,
          });
        }
      }
      if (ext === "xds") {
        for (const out of await convertXds(relative, data)) {
          await options.write(out.path, out.data);
          const item: AssetManifestEntry = {
            path: out.path,
            source: entry.path,
            kind: out.path.endsWith(".glb") ? "model" : "data",
            bytes: out.data.byteLength,
          };
          if (item.kind === "model") item.stats = { meshes: 1, triangles: 0, textures: 0 };
          if (out.warning) item.warnings = [out.warning];
          manifest.entries.push(item);
        }
      }
      if (relative.toLowerCase() === PROFILE_DICTIONARY) {
        // The road profiles, built as the game builds them (docs/formats/track-profiles.md).
        const item: AssetManifestEntry = {
          path: "game/profiles.json",
          source: entry.path,
          kind: "data",
          bytes: 0,
        };
        let out: Uint8Array;
        try {
          const settings = await readZip("game/roadbuilder_settings.xml");
          out = json(
            trackProfilesJson(data, settings && new TextDecoder("latin1").decode(settings)),
          );
        } catch (err) {
          out = json(null);
          item.warnings = [`profiles: ${(err as Error).message}`];
        }
        await options.write(item.path, out);
        item.bytes = out.byteLength;
        manifest.entries.push(item);
      }
    }
  }
  // The menus name textures; the resource sets map each name to a front-end image (PNG above).
  if (entries.some((e) => /\/ui\/menudefs\//i.test(e.path))) {
    for (const aspect of ["4x3", "16x9"]) {
      const textures = await uiTextureMap(zip, `${ZIP_PREFIX}resourcesets/ntsc${aspect}/`);
      const out = json(textures);
      const path = `ui/menus/textures-${aspect}.json`;
      await options.write(path, out);
      manifest.entries.push({
        path,
        source: `resourcesets/ntsc${aspect}/*.xml`,
        kind: "data",
        bytes: out.byteLength,
      });
    }
  }
  // The sound banks sit beside PS2.ZIP on the disc; the filter sees them as `data/ps2_ps2/sounds/…`.
  manifest.entries.push(
    ...(await extractSounds(disc, options.write, {
      ...(options.filter ? { filter: options.filter } : {}),
      ...(options.soundEncoder ? { encode: options.soundEncoder } : {}),
      ...(options.soundConcurrency ? { concurrency: options.soundConcurrency } : {}),
    })),
  );
  options.onProgress?.(entries.length, entries.length, "");
  if (options.wii) {
    manifest.upgrades = {
      wii: { models: { ...options.wii.modelOutcomes }, textures: { ...options.wii.outcomes } },
    };
  }
  return manifest;
}

const json = (value: unknown) => new TextEncoder().encode(JSON.stringify(value, null, 1));

/**
 * Texture name -> front-end image (the PNG written for its NIF), from the `MabTextureResourceFile`
 * entries (a name and a path) of every resource set in one folder. Only images under ui/.
 */
async function uiTextureMap(
  zip: Awaited<ReturnType<typeof openZip>>,
  folder: string,
): Promise<Record<string, string>> {
  const map: Record<string, string> = {};
  const lower = folder.toLowerCase();
  for (const e of zip.entries) {
    const p = e.path.toLowerCase();
    if (!p.startsWith(lower) || !p.endsWith(".xml")) continue;
    const xml = new TextDecoder("latin1").decode(await zip.read(e));
    const re = /<MabTextureResourceFile>\s*<name>([^<]+)<\/name>\s*<path>([^<]+)<\/path>/g;
    for (const [, name, path] of xml.matchAll(re)) {
      const target = path!.trim().toLowerCase().replace(/\\/g, "/");
      if (target.startsWith("ui/") && target.endsWith(".nif")) {
        map[name!.trim()] = target.replace(/\.nif$/, ".png");
      }
    }
  }
  return map;
}

/**
 * Texture-only NIFs that are also written as PNG: the front end's, the tracks' grading, and the
 * speed-up pads' (`level_speedup` = `tNNtspd1_colr`, `level_speedup_billboard` = `t99tspdb1_colr`,
 * loaded by `0x0045f370`), and the effects' textures in `game/fx/` (engine trail, shot diamonds,
 * coronas, flares, speed lines; only those without geometry are written).
 */
export function isImageNif(relative: string): boolean {
  return (
    /^ui\//i.test(relative) ||
    /^tracks\/[^/]+\/grading\.nif$/i.test(relative) ||
    /^tracks\/[^/]+\/t\d\dtspdb?1_colr\.nif$/i.test(relative) ||
    /^game\/fx\/[^/]+\.nif$/i.test(relative)
  );
}

/** The first texture of a texture-only NIF as PNG (PS2 alpha), or null if it has none. */
async function uiImagePng(file: ReturnType<typeof nif.parseNif>): Promise<Uint8Array | null> {
  for (const b of file.blocks) {
    if (b.type !== "NiPixelData" || nif.isUnknown(b)) continue;
    const pixels = b as nif.NiPixelData;
    const image = nif.decodePixelData(
      pixels,
      file.blocks[pixels.palette] as nif.NiPalette | undefined,
      { alphaRange: "ps2" },
    );
    return encodePng(image);
  }
  return null;
}

/** A track's screen filter settings (docs/executable/post-effects.md). */
const TRACK_POST_SETTINGS = /^tracks\/t\d\d\/post_settings\.xml$/i;

/**
 * The Wii's own screen filter for a track, when the Wii data has it: its `post_settings.xml` and
 * its 256-row `grading.tga` (as PNG), written under `tracks/tNN/wii/` for the web app's Wii
 * filter (docs/executable/post-effects.md#the-wii).
 */
async function wiiScreenFilter(
  wii: WiiUpgradeLayer,
  settingsPath: string,
): Promise<{ path: string; wiiPath: string; kind: "data" | "image"; bytes: Uint8Array }[]> {
  const dir = settingsPath.slice(0, settingsPath.lastIndexOf("/") + 1);
  const out: { path: string; wiiPath: string; kind: "data" | "image"; bytes: Uint8Array }[] = [];
  const settings = await wii.read(`${dir}post_settings.xml`);
  const grading = await wii.read(`${dir}grading.tga`);
  if (!settings || !grading) return out;
  out.push({
    path: `${dir}wii/post_settings.xml`,
    wiiPath: `${dir}post_settings.xml`,
    kind: "data",
    bytes: settings,
  });
  out.push({
    path: `${dir}wii/grading.png`,
    wiiPath: `${dir}grading.tga`,
    kind: "image",
    bytes: await encodePng(decodeImageFile("grading.tga", grading)),
  });
  return out;
}

/** Typed decoders for XDS files whose layout is known, keyed by path. */
const XDS_DECODERS: Record<
  string,
  { output: string; decode: typeof decodeTrackRegistry | typeof decodeVehicleRegistry }
> = {
  "game/track_registry.xds": { output: "game/tracks.json", decode: decodeTrackRegistry },
  "game/vehicle_registry.xds": { output: "game/vehicles.json", decode: decodeVehicleRegistry },
};

/**
 * Converts an XDS file to JSON: a generic view of every file (`<name>.xds.json`, object tree with
 * guessed fields) plus a typed view for files with a known layout.
 */
async function convertXds(
  path: string,
  data: Uint8Array,
): Promise<{ path: string; data: Uint8Array; warning?: string }[]> {
  let file;
  try {
    file = parseXds(data);
  } catch (err) {
    return [{ path: `${path}.json`, data: json(null), warning: `xds: ${(err as Error).message}` }];
  }
  const out: { path: string; data: Uint8Array; warning?: string }[] = [
    { path: `${path}.json`, data: json(xdsToJson(file)) },
  ];
  const typed = XDS_DECODERS[path.toLowerCase()];
  if (typed) out.push({ path: typed.output, data: json(typed.decode(file)) });
  // String tables (the menus' texts per language); files of another shape are skipped.
  const strings = /^ui\/language\/([^/]+)\.xds$/i.exec(path);
  if (strings) {
    try {
      out.push({
        path: `ui/language/${strings[1]!.toLowerCase()}.strings.json`,
        data: json(decodeStringTable(file)),
      });
    } catch {
      // Not a string table.
    }
  }
  // Menu screens (srpupdefs.xds, in the same folder, is another format).
  const menu = /^ui\/menudefs\/(?!srpupdefs\.)([^/]+)\.xds$/i.exec(path);
  if (menu) {
    try {
      out.push({
        path: `ui/menus/${menu[1]!.toLowerCase()}.json`,
        data: json(decodeMenuDef(file)),
      });
    } catch (err) {
      out.push({
        path: `${path}.menu.json`,
        data: json(null),
        warning: `menu: ${(err as Error).message}`,
      });
    }
  }
  const physicsFile = /^tracks\/(t\d\d)\/physics\/([^/]+)\.xds$/i.exec(path);
  if (physicsFile) {
    const name = physicsFile[2]!.toLowerCase();
    try {
      const physics = decodePhysics(file);
      out.push({
        path: `${path.replace(/\.xds$/i, "")}.physics.json`,
        data: json(physicsJson(physics)),
      });
      out.push({
        path: `${path.replace(/\.xds$/i, "")}.glb`,
        data: physicsDebugGlb(physics, physicsColor(name)),
        ...(physics.unknownShapes.length
          ? { warning: `physics: unknown shapes ${physics.unknownShapes.join(", ")}` }
          : {}),
      });
    } catch (err) {
      out.push({
        path: `${path}.physics.json`,
        data: json(null),
        warning: `physics: ${(err as Error).message}`,
      });
    }
  }
  const layout = /^tracks\/(t\d\d)\/\1\.xds$/i.exec(path);
  if (layout) {
    const dir = `tracks/${layout[1]!.toLowerCase()}`;
    try {
      const track = decodeTrackLayout(file);
      out.push({ path: `${dir}/layout.json`, data: json(trackLayoutJson(track)) });
      out.push({ path: `${dir}/layout_lines.glb`, data: trackLayoutDebugGlb(track) });
    } catch (err) {
      out.push({
        path: `${dir}/layout.json`,
        data: json(null),
        warning: `layout: ${(err as Error).message}`,
      });
    }
  }
  return out;
}

/** Debug colour per physics file kind (props, "CONCRETE" nokill, "NOHURT" nodmg, terrain). */
function physicsColor(name: string): [number, number, number] {
  if (name.endsWith("_hf")) return [0.2, 0.9, 0.3];
  if (name.includes("nodmg")) return [0.3, 0.6, 1];
  if (name.includes("nokill")) return [1, 0.6, 0.1];
  if (name.includes("splash")) return [0.2, 0.9, 0.9];
  return [1, 0.2, 0.2];
}

/** JSON view of a physics object (heightfield samples as a plain array). */
function physicsJson(physics: ReturnType<typeof decodePhysics>): unknown {
  return {
    ...physics,
    shapes: physics.shapes.map((s) =>
      s.type === "HEIGHTFIELD" ? { ...s, samples: Array.from(s.samples) } : s,
    ),
  };
}
