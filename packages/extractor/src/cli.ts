// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readdir, readFile, mkdir, writeFile, rm, stat } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { crc32, nif, openIso9660, openZip } from "@speed-r/formats";
import { KNOWN_DISCS, knownPs2DiscBySize } from "./discs.ts";
import { ffmpegOpusEncoder, hasFfmpegOpus } from "./ffmpeg.ts";
import { fileSource } from "./node-source.ts";
import { nifToGltf } from "./nif-to-gltf.ts";
import { extractPs2 } from "./ps2.ts";
import { WII_ZIP_PREFIX, wiiUpgradeLayer } from "./wii-upgrade.ts";

const REPO_ROOT = resolve(import.meta.dirname, "../../..");
const USAGE = `Project Speed-R extractor

Usage:
  extract [--iso <path>] [--wii <wii_wiics.zip> | --no-wii] [--out <dir>] [--only <substring>] [--wav]
      Extract the PS2 disc to the asset folder (default: dumps/*.iso -> extracted/assets).
      With the Wii data archive (extracted from the Wii disc with Dolphin; found automatically
      at extracted/wii-raw/DATA/files/wii_wiics.zip), matching Wii textures replace PS2 ones.
      Sounds are compressed to Opus when ffmpeg (with libopus) is installed, else written as
      WAV; --wav always writes WAV.
  verify [--iso <path>]
      Hash the PS2 disc image and compare it with the known good dump (takes ~10 s).
  ls <disc.iso | archive.zip>
      List the files in a disc image or zip archive.
  nif2glb <model.nif> <out.glb>
      Convert a single NIF model to glTF.
`;

async function main(argv: string[]): Promise<void> {
  const [command, ...rest] = argv;
  switch (command) {
    case "extract":
      return extract(rest);
    case "verify":
      return verify(rest);
    case "ls":
      return list(rest);
    case "nif2glb":
      return nif2glb(rest);
    default:
      process.stdout.write(USAGE);
      if (command && command !== "help" && command !== "--help") process.exitCode = 1;
  }
}

async function extract(args: string[]): Promise<void> {
  const { values } = parseArgs({
    args,
    options: {
      iso: { type: "string" },
      wii: { type: "string" },
      "no-wii": { type: "boolean" },
      out: { type: "string" },
      only: { type: "string" },
      wav: { type: "boolean" },
    },
  });
  const isoPath = values.iso ?? (await findPs2Iso());
  const wiiPath = values["no-wii"] ? undefined : (values.wii ?? (await findWiiZip()));
  const outDir = resolve(values.out ?? join(REPO_ROOT, "extracted/assets"));
  const only = values.only?.toLowerCase();

  const opus = !values.wav && hasFfmpegOpus();
  console.log(
    `source: ${isoPath}\nwii:    ${wiiPath ?? "none (PS2 textures only)"}\noutput: ${outDir}\n` +
      `sounds: ${opus ? "Opus (ffmpeg)" : values.wav ? "WAV" : "WAV (no ffmpeg with libopus found)"}`,
  );
  const { size } = await stat(isoPath);
  if (!knownPs2DiscBySize(size)) {
    console.warn(
      `warning: this image's size (${size} bytes) doesn't match the known PS2 dump; ` +
        "extraction may fail or produce wrong results. Run `pnpm cli verify` for details.",
    );
  }
  if (!only) await rm(outDir, { recursive: true, force: true });
  const iso = await fileSource(isoPath);
  const wiiSource = wiiPath ? await fileSource(wiiPath) : undefined;
  let wii;
  if (wiiSource) {
    const zip = await openZip(wiiSource);
    if (!zip.entries.some((e) => e.path.toLowerCase().startsWith(WII_ZIP_PREFIX))) {
      throw new Error(`${wiiPath} is not the Wii data archive (no ${WII_ZIP_PREFIX} folder)`);
    }
    wii = wiiUpgradeLayer(zip);
  }
  const started = performance.now();
  try {
    const manifest = await extractPs2(iso, {
      async write(path, data) {
        const target = join(outDir, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, data);
      },
      ...(only ? { filter: (p: string) => p.toLowerCase().includes(only) } : {}),
      ...(wii ? { wii } : {}),
      ...(opus
        ? { soundEncoder: ffmpegOpusEncoder(), soundConcurrency: availableParallelism() }
        : {}),
      onProgress(done, total) {
        if (done % 50 === 0 || done === total) process.stdout.write(`\r${done}/${total} files`);
      },
    });
    await writeFile(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2));
    const models = manifest.entries.filter((e) => e.kind === "model");
    const withWarnings = manifest.entries.filter((e) => e.warnings?.length);
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    console.log(`\n${manifest.entries.length} files (${models.length} models) in ${seconds}s`);
    if (withWarnings.length)
      console.log(`${withWarnings.length} files with warnings (see manifest.json)`);
    if (wii) {
      const m = wii.modelOutcomes;
      console.log(
        `wii: ${m.upgraded} car models upgraded; kept PS2: ${m.missing} without a Wii version, ` +
          `${m.undecodable} with undecoded geometry`,
      );
      const o = wii.outcomes;
      console.log(
        `wii: ${o.upgraded} textures upgraded; kept PS2: ${o.missing} without a Wii version, ` +
          `${o["not-larger"]} not larger, ${o.aspect + o.layout + o.alpha} with a different layout`,
      );
    }
  } finally {
    await iso.close();
    await wiiSource?.close();
  }
}

async function verify(args: string[]): Promise<void> {
  const { values } = parseArgs({ args, options: { iso: { type: "string" } } });
  const isoPath = values.iso ?? (await findPs2Iso());
  const sha1 = createHash("sha1");
  let crc = 0;
  let size = 0;
  for await (const chunk of createReadStream(isoPath, { highWaterMark: 1 << 22 })) {
    const bytes = chunk as Buffer;
    sha1.update(bytes);
    crc = crc32(bytes, crc);
    size += bytes.length;
  }
  const result = { size, crc32: crc.toString(16).padStart(8, "0"), sha1: sha1.digest("hex") };
  console.log(
    `${isoPath}\n  size  ${result.size}\n  crc32 ${result.crc32}\n  sha1  ${result.sha1}`,
  );
  const match = KNOWN_DISCS.find((d) => d.sha1 === result.sha1);
  if (match) {
    console.log(`OK: matches ${match.title} (${match.serial})`);
  } else {
    console.log("NOT a known dump: expected one of");
    for (const d of KNOWN_DISCS.filter((k) => k.platform === "ps2")) {
      console.log(`  ${d.title}: sha1 ${d.sha1}`);
    }
    process.exitCode = 1;
  }
}

async function findPs2Iso(): Promise<string> {
  const dumps = join(REPO_ROOT, "dumps");
  const isos = (await readdir(dumps).catch(() => [])).filter((f) =>
    f.toLowerCase().endsWith(".iso"),
  );
  if (isos.length !== 1) {
    throw new Error(
      `expected exactly one .iso in ${dumps} (found ${isos.length}); pass --iso <path>`,
    );
  }
  return join(dumps, isos[0]!);
}

/** The Wii data archive where `dolphin-tool extract` leaves it (see docs/formats/disc-layout.md). */
async function findWiiZip(): Promise<string | undefined> {
  const path = join(REPO_ROOT, "extracted/wii-raw/DATA/files/wii_wiics.zip");
  return (await stat(path).catch(() => undefined)) ? path : undefined;
}

async function list(args: string[]): Promise<void> {
  const path = args[0];
  if (!path) throw new Error("usage: ls <disc.iso | archive.zip>");
  const source = await fileSource(path);
  try {
    if (path.toLowerCase().endsWith(".zip")) {
      for (const e of (await openZip(source)).entries)
        console.log(`${String(e.size).padStart(10)}  ${e.path}`);
    } else {
      const iso = await openIso9660(source);
      console.log(`volume: ${iso.volumeId}`);
      for (const e of iso.entries)
        console.log(`${e.isDirectory ? "       dir" : String(e.size).padStart(10)}  ${e.path}`);
    }
  } finally {
    await source.close();
  }
}

async function nif2glb(args: string[]): Promise<void> {
  const [input, output] = args;
  if (!input || !output) throw new Error("usage: nif2glb <model.nif> <out.glb>");
  const parsed = nif.parseNif(await readFile(input));
  const result = await nifToGltf(parsed);
  await writeFile(output, result.glb);
  console.log(JSON.stringify(result.stats));
  for (const w of result.warnings) console.warn(`warning: ${w}`);
}

main(process.argv.slice(2)).catch((err: unknown) => {
  console.error(`error: ${(err as Error).message}`);
  process.exitCode = 1;
});
