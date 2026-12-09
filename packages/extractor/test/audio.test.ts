// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { FSB_MODE, memorySource, type Iso9660, type IsoEntry } from "@speed-r/formats";
import type { FevFile } from "@speed-r/formats";
import {
  extractSounds,
  fevJson,
  soundBitrate,
  soundFileName,
  SOUND_BITRATES,
  type SoundInfo,
} from "../src/index.ts";

/** A one-sample FSB4 bank: mono PS-ADPCM, one silent frame. */
function bank(name: string): Uint8Array {
  const out = new Uint8Array(48 + 80 + 16);
  const v = new DataView(out.buffer);
  out.set([0x46, 0x53, 0x42, 0x34]); // FSB4
  v.setUint32(4, 1, true);
  v.setUint32(8, 80, true);
  v.setUint32(12, 16, true);
  v.setUint16(48, 80, true);
  for (let i = 0; i < name.length; i++) out[50 + i] = name.charCodeAt(i);
  v.setUint32(48 + 32, 28, true);
  v.setUint32(48 + 36, 16, true);
  v.setUint32(48 + 48, FSB_MODE.vag | FSB_MODE.mono, true);
  v.setInt32(48 + 52, 22050, true);
  v.setUint16(48 + 62, 1, true);
  return out;
}

/** A disc holding only the given files. */
function disc(files: Record<string, Uint8Array>): Iso9660 {
  const entries: IsoEntry[] = Object.keys(files).map((path) => ({
    path,
    isDirectory: false,
    offset: 0,
    size: files[path]!.length,
  }));
  return {
    volumeId: "TEST",
    entries,
    find: (p) => entries.find((e) => e.path.toLowerCase() === p.toLowerCase()),
    open: (e) => memorySource(files[e.path]!),
  };
}

describe("extractSounds", () => {
  const files = {
    "DATA/PS2_PS2/SOUNDS/SPEECH.FSB": bank("Hello line.wav"),
    "DATA/PS2_PS2/SOUNDS/SRAUDIO.FEV": new Uint8Array([1, 2, 3]),
  };

  it("writes WAVs and an index without an encoder, and copies and converts the event file", async () => {
    const written = new Map<string, Uint8Array>();
    const entries = await extractSounds(disc(files), async (p, d) => void written.set(p, d));
    expect([...written.keys()].sort()).toEqual([
      "sounds/speech.json",
      "sounds/speech/Hello_line.wav",
      "sounds/sraudio.fev",
      "sounds/sraudio.json",
    ]);
    // Not a real event file: written as null, with a warning.
    expect(entries.find((e) => e.path === "sounds/sraudio.json")?.warnings?.[0]).toMatch(/events:/);
    const index = JSON.parse(new TextDecoder().decode(written.get("sounds/speech.json")));
    expect(index.samples[0]).toMatchObject({
      name: "Hello line.wav",
      path: "sounds/speech/Hello_line.wav",
      frames: 28,
      frequency: 22050,
    });
    expect(entries.find((e) => e.kind === "audio")?.samples).toBe(1);
  });

  it("uses the encoder's output, with the bank's bitrate, and keeps the WAV when it fails", async () => {
    const seen: SoundInfo[] = [];
    const written = new Map<string, Uint8Array>();
    await extractSounds(disc(files), async (p, d) => void written.set(p, d), {
      encode: async (_wav, info) => (seen.push(info), { ext: "opus", data: new Uint8Array([9]) }),
    });
    expect(seen[0]).toMatchObject({ bank: "speech", channels: 1, bitrate: SOUND_BITRATES.speech });
    expect(written.has("sounds/speech/Hello_line.opus")).toBe(true);

    const failed = await extractSounds(disc(files), async () => {}, {
      encode: async () => {
        throw new Error("no encoder");
      },
    });
    expect(failed.find((e) => e.kind === "audio")?.warnings?.[0]).toMatch(/kept as WAV/);
  });
});

describe("sound names and bitrates", () => {
  it("makes file-safe names", () => {
    expect(soundFileName("SR_MenuMusic_1Minute_WP (low q")).toBe("SR_MenuMusic_1Minute_WP_low_q");
    expect(soundFileName("Engine Loop 1.wav")).toBe("Engine_Loop_1");
  });

  it("gives stereo, speech and other mono sounds their own bitrates", () => {
    expect(soundBitrate("music", 2)).toBe(SOUND_BITRATES.stereo);
    expect(soundBitrate("speech", 1)).toBe(SOUND_BITRATES.speech);
    expect(soundBitrate("game", 1)).toBe(SOUND_BITRATES.mono);
  });
});

describe("fevJson", () => {
  it("links sample waves to their assets, maps the speech bank, and keeps only base file names", () => {
    const fev: FevFile = {
      version: 0x350000,
      project: "P",
      banks: [{ name: "Character Speech", mode: 0x80, streamed: true, maxStreams: 2 }],
      category: { name: "master", volume: 1, pitch: 0, children: [] },
      groups: [],
      templates: [],
      soundDefs: [
        {
          name: "line",
          template: 0,
          waves: [
            {
              kind: "sample",
              weight: 100,
              file: "C:/Users/x/line.wav",
              bank: "Character Speech",
              index: 1,
              lengthMs: 10,
            },
            { kind: "programmer", weight: 100 },
          ],
        },
      ],
      reverbs: [],
      music: new Uint8Array(8),
    };
    const json = fevJson(fev, new Map([["speech", [undefined, "sounds/speech/line.opus"]]])) as {
      banks: { file: string }[];
      soundDefs: { waves: { file?: string; asset?: string }[] }[];
    };
    expect(json.banks[0]!.file).toBe("speech");
    expect(json.soundDefs[0]!.waves[0]).toMatchObject({
      file: "line.wav",
      asset: "sounds/speech/line.opus",
    });
    expect(JSON.stringify(json)).not.toContain("Users");
  });
});
