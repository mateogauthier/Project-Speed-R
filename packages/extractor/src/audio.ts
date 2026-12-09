// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import {
  decodeFsbSample,
  encodeWav,
  parseFev,
  parseFsb,
  type FevEvent,
  type FevFile,
  type FevGroup,
  type AssetManifestEntry,
  type Iso9660,
} from "@speed-r/formats";

/** The sound folder on the PS2 disc (outside `PS2.ZIP`), see docs/formats/fsb.md. */
export const PS2_SOUND_DIR = "DATA/PS2_PS2/SOUNDS/";

/** One bank's index, written as `sounds/<bank>.json`: sample order is the bank's. */
export interface SoundBankIndex {
  bank: string;
  samples: {
    /** The sample's name in the bank (the original's file name, cut to 30 characters). */
    name: string;
    /** The file written for it (`.opus` or `.wav`), relative to the asset root. */
    path: string;
    /** The bank's rate, Hz (an Opus file decodes at 48 kHz). */
    frequency: number;
    channels: number;
    frames: number;
    loopStart: number;
    loopEnd: number;
    mode: number;
    defaultVolume: number;
    defaultPan: number;
    minDistance: number;
    maxDistance: number;
  }[];
}

/** A file name from a sample name: the `.wav` dropped, unsafe characters replaced. */
export function soundFileName(name: string): string {
  const base = name
    .replace(/\.wav$/i, "")
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base || "sample";
}

/** What an encoder is told about the sound it compresses. */
export interface SoundInfo {
  bank: string;
  name: string;
  channels: number;
  frequency: number;
  /** Target bitrate, bits per second (`soundBitrate`). */
  bitrate: number;
}

/**
 * Compresses one decoded sound (given as WAV). Returns the file extension and bytes, or undefined
 * to keep the WAV. Supplied by the caller (the CLI uses ffmpeg), so this module stays browser-safe.
 */
export type SoundEncoder = (
  wav: Uint8Array,
  info: SoundInfo,
) => Promise<{ ext: string; data: Uint8Array } | undefined>;

/**
 * Bitrates for compressed sounds (ours): stereo music near-transparent, speech at voice quality,
 * the mono effects a little higher. The sources are 4-bit ADPCM, so more buys nothing.
 */
export const SOUND_BITRATES = { stereo: 128_000, speech: 32_000, mono: 48_000 } as const;

export function soundBitrate(bank: string, channels: number): number {
  if (channels > 1) return SOUND_BITRATES.stereo;
  return bank === "speech" ? SOUND_BITRATES.speech : SOUND_BITRATES.mono;
}

export interface ExtractSoundsOptions {
  /** Only banks whose disc path (lower case) matches. */
  filter?: (path: string) => boolean;
  /** Compresses each sound; without it, sounds are written as WAV. */
  encode?: SoundEncoder;
  /** Sounds encoded at once (default 1). */
  concurrency?: number;
}

/**
 * FEV bank names whose PS2 file is named differently (the disc has 8.3 names; ours). Other banks
 * are found by their lower-case name.
 */
export const FEV_BANK_FILES: Record<string, string> = { "character speech": "speech" };

/** The extracted file of each bank's samples, by FSB index (bank file name -> paths). */
export type BankFiles = Map<string, (string | undefined)[]>;

/**
 * The event file as JSON (`sounds/sraudio.json`): the parsed FEV, each sample wave with the asset
 * written for it (`asset`) and only its file's base name (the stored paths are the sound designer's
 * own), events listed flat with their full path.
 */
export function fevJson(fev: FevFile, banks: BankFiles): unknown {
  const event = (e: FevEvent) => {
    const { header: _header, ...rest } = e;
    return rest;
  };
  const group = (g: FevGroup): unknown => ({
    name: g.name,
    properties: g.properties,
    groups: g.groups.map(group),
    events: g.events.map((e) => e.path),
  });
  const events: unknown[] = [];
  const walk = (g: FevGroup) => {
    g.groups.forEach(walk);
    events.push(...g.events.map(event));
  };
  fev.groups.forEach(walk);
  return {
    project: fev.project,
    version: fev.version,
    banks: fev.banks.map((b) => ({ ...b, file: bankFile(b.name) })),
    category: fev.category,
    groups: fev.groups.map(group),
    events,
    templates: fev.templates,
    soundDefs: fev.soundDefs.map((d) => ({
      ...d,
      waves: d.waves.map((w) => {
        if (w.kind !== "sample") return w;
        const asset = banks.get(bankFile(w.bank))?.[w.index];
        return { ...w, file: w.file.split(/[\\/]/).pop()!, ...(asset ? { asset } : {}) };
      }),
    })),
    reverbs: fev.reverbs,
  };
}

function bankFile(name: string): string {
  const lower = name.toLowerCase();
  return FEV_BANK_FILES[lower] ?? lower;
}

/**
 * Decodes every FSB bank in the disc's sound folder to one file per sample (WAV, or what the
 * encoder makes), plus an index per bank; the FMOD Designer event file (`.fev`) is copied as data
 * and written as JSON with each sample's asset (`fevJson`).
 */
export async function extractSounds(
  disc: Iso9660,
  write: (path: string, data: Uint8Array) => Promise<void>,
  options: ExtractSoundsOptions = {},
): Promise<AssetManifestEntry[]> {
  const { filter, encode } = options;
  const out: AssetManifestEntry[] = [];
  const bankFiles: BankFiles = new Map();
  const events: { path: string; source: string; bytes: Uint8Array }[] = [];
  const files = disc.entries.filter(
    (e) =>
      !e.isDirectory &&
      e.path.toUpperCase().startsWith(PS2_SOUND_DIR) &&
      (!filter || filter(e.path.toLowerCase())),
  );
  for (const entry of files) {
    const file = entry.path.slice(PS2_SOUND_DIR.length).toLowerCase();
    const bytes = await disc.open(entry).read(0, entry.size);
    if (file.endsWith(".fev")) {
      const path = `sounds/${file}`;
      await write(path, bytes);
      out.push({ path, source: entry.path, kind: "data", bytes: bytes.byteLength });
      events.push({ path: path.replace(/\.fev$/, ".json"), source: entry.path, bytes });
      continue;
    }
    if (!file.endsWith(".fsb")) continue;
    const bank = file.slice(0, -4);
    const warnings: string[] = [];
    const used = new Set<string>();
    const samples = parseFsb(bytes).samples.map((s) => {
      let name = soundFileName(s.name);
      for (let k = 2; used.has(name.toLowerCase()); k++) name = `${soundFileName(s.name)}_${k}`;
      used.add(name.toLowerCase());
      return { s, name };
    });
    const entries: (SoundBankIndex["samples"][number] | undefined)[] = new Array(samples.length);
    let written = 0;
    let next = 0;
    const worker = async () => {
      while (next < samples.length) {
        const i = next++;
        const { s, name } = samples[i]!;
        let file: { ext: string; data: Uint8Array };
        try {
          file = { ext: "wav", data: encodeWav(decodeFsbSample(s), s.frequency) };
        } catch (err) {
          warnings.push((err as Error).message);
          continue;
        }
        if (encode) {
          const info = { bank, name: s.name, channels: s.channels, frequency: s.frequency };
          try {
            file =
              (await encode(file.data, { ...info, bitrate: soundBitrate(bank, s.channels) })) ??
              file;
          } catch (err) {
            warnings.push(`${s.name}: kept as WAV (${(err as Error).message})`);
          }
        }
        const path = `sounds/${bank}/${name}.${file.ext}`;
        await write(path, file.data);
        written += file.data.byteLength;
        entries[i] = {
          name: s.name,
          path,
          frequency: s.frequency,
          channels: s.channels,
          frames: s.frames,
          loopStart: s.loopStart,
          loopEnd: s.loopEnd,
          mode: s.mode,
          defaultVolume: s.defaultVolume,
          defaultPan: s.defaultPan,
          minDistance: s.minDistance,
          maxDistance: s.maxDistance,
        };
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, options.concurrency ?? 1) }, worker));
    bankFiles.set(
      bank,
      entries.map((e) => e?.path),
    );
    const index: SoundBankIndex = { bank, samples: entries.filter((e) => e !== undefined) };
    const json = new TextEncoder().encode(JSON.stringify(index, null, 1));
    await write(`sounds/${bank}.json`, json);
    const item: AssetManifestEntry = {
      path: `sounds/${bank}.json`,
      source: entry.path,
      kind: "audio",
      bytes: json.byteLength + written,
      samples: index.samples.length,
    };
    if (warnings.length) item.warnings = warnings;
    out.push(item);
  }
  // Event files last, once every bank's samples have their assets.
  for (const e of events) {
    const item: AssetManifestEntry = { path: e.path, source: e.source, kind: "data", bytes: 0 };
    let json: Uint8Array;
    try {
      json = new TextEncoder().encode(
        JSON.stringify(fevJson(parseFev(e.bytes), bankFiles), null, 1),
      );
    } catch (err) {
      json = new TextEncoder().encode("null");
      item.warnings = [`events: ${(err as Error).message}`];
    }
    await write(e.path, json);
    item.bytes = json.byteLength;
    out.push(item);
  }
  return out;
}
