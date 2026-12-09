// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FSB_MODE,
  FSB_NOT_INTERLEAVED,
  decodeDsp,
  decodeFsbSample,
  decodeVag,
  encodeWav,
  parseFsb,
} from "../src/index.ts";
import { Bytes, REPO_ROOT } from "./helpers.ts";

const PS2_SOUNDS = resolve(REPO_ROOT, "extracted/ps2-raw/DATA/PS2_PS2/SOUNDS");
const hasPs2Sounds = existsSync(PS2_SOUNDS);

/** A VAG frame: predictor/shift byte, flags, then 28 nibbles (low nibble first). */
function vagFrame(header: number, nibbles: number[]): Uint8Array {
  const f = new Uint8Array(16);
  f[0] = header;
  nibbles.forEach((n, k) => (f[2 + (k >> 1)]! |= (n & 0xf) << (k & 1 ? 4 : 0)));
  return f;
}

/** A synthetic FSB4 bank: one sample, with its encoded data. */
function fsb4(opts: {
  name: string;
  frames: number;
  channels: number;
  mode: number;
  data: Uint8Array;
  flags?: number;
  extra?: Bytes;
}): Uint8Array {
  const header = new Bytes()
    .u16(80 + (opts.extra?.length ?? 0))
    .str(opts.name.padEnd(30, "\0"))
    .u32(opts.frames)
    .u32(opts.data.length)
    .u32(0)
    .u32(opts.frames - 1)
    .u32(opts.mode)
    .i32(22050)
    .u16(255)
    .u16(128)
    .u16(128)
    .u16(opts.channels)
    .f32(1)
    .f32(10000)
    .u32(0)
    .u16(0)
    .u16(0);
  if (opts.extra) header.bytes(opts.extra.build());
  const h = header.build();
  return new Bytes()
    .str("FSB4")
    .u32(1)
    .u32(h.length)
    .u32(opts.data.length)
    .u32(0x40000)
    .u32(opts.flags ?? 0)
    .bytes(new Uint8Array(24))
    .bytes(h)
    .bytes(opts.data)
    .build();
}

describe("decodeVag", () => {
  it("scales nibbles by the shift and applies the predictor", () => {
    // Shift 12: samples are the signed nibbles themselves.
    expect(Array.from(decodeVag(vagFrame(0x0c, [1, 2, 0xf, 0x8]), 4))).toEqual([1, 2, -1, -8]);
    // Predictor 1 (60/64 of the last sample), shift 0: 4096, then 4096·60/64 = 3840.
    expect(Array.from(decodeVag(vagFrame(0x10, [1, 0]), 2))).toEqual([4096, 3840]);
  });
});

describe("decodeDsp", () => {
  it("scales nibbles and applies the frame's coefficient pair", () => {
    const coefs = new Int16Array(16);
    coefs[0] = 2048; // 1.0 times the last sample
    const frame = Uint8Array.from([0x00, 0x12, 0, 0, 0, 0, 0, 0]);
    expect(Array.from(decodeDsp(frame, 3, coefs))).toEqual([1, 3, 3]);
  });
});

describe("parseFsb", () => {
  const left = vagFrame(0x0c, [1, 1, 1]);
  const right = vagFrame(0x0c, [2, 2, 2]);
  const stereo = FSB_MODE.vag | FSB_MODE.stereo;

  it("reads the sample header and splits interleaved VAG frames", () => {
    const bank = parseFsb(
      fsb4({
        name: "a.wav",
        frames: 3,
        channels: 2,
        mode: stereo,
        data: new Bytes().bytes(left).bytes(right).build(),
      }),
    );
    expect(bank.version).toBe(4);
    const s = bank.samples[0]!;
    expect(s).toMatchObject({
      name: "a.wav",
      frames: 3,
      channels: 2,
      frequency: 22050,
      codec: "vag",
      interleaved: true,
    });
    expect(decodeFsbSample(s).map((c) => Array.from(c))).toEqual([
      [1, 1, 1],
      [2, 2, 2],
    ]);
  });

  it("keeps each channel whole when the bank is not interleaved", () => {
    const data = new Bytes().bytes(left).bytes(left).bytes(right).bytes(right).build();
    const s = parseFsb(
      fsb4({ name: "b", frames: 30, channels: 2, mode: stereo, data, flags: FSB_NOT_INTERLEAVED }),
    ).samples[0]!;
    const [l, r] = decodeFsbSample(s);
    expect(l![0]).toBe(1);
    expect(l![28]).toBe(1);
    expect(r![0]).toBe(2);
  });

  it("reads big-endian DSP coefficients after the header", () => {
    const extra = new Bytes().u8(0x08, 0x00).bytes(new Uint8Array(44)); // coef 0 = 2048
    const data = Uint8Array.from([0x00, 0x12, 0, 0, 0, 0, 0, 0]);
    const s = parseFsb(
      fsb4({
        name: "c",
        frames: 2,
        channels: 1,
        mode: FSB_MODE.gcadpcm | FSB_MODE.mono,
        data,
        extra,
      }),
    ).samples[0]!;
    expect(s.dspCoefs![0]![0]).toBe(2048);
    expect(Array.from(decodeFsbSample(s)[0]!)).toEqual([1, 3]);
  });

  it("rejects other files", () => {
    expect(() => parseFsb(new Uint8Array(48))).toThrow(/FSB/);
  });
});

describe("encodeWav", () => {
  it("writes a 16-bit PCM RIFF header and interleaves the channels", () => {
    const wav = encodeWav([Int16Array.from([1, 2]), Int16Array.from([-1, -2])], 22050);
    const v = new DataView(wav.buffer);
    expect(String.fromCharCode(...wav.subarray(0, 4))).toBe("RIFF");
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(22050);
    expect(v.getUint32(40, true)).toBe(8);
    expect([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)]).toEqual([1, -1, 2]);
  });
});

/** Left/right correlation over a window in the middle of a stereo sample. */
function correlation([a, b]: Int16Array[]): number {
  const mid = a!.length >> 1;
  let xy = 0,
    xx = 0,
    yy = 0;
  for (let i = mid; i < Math.min(mid + 200000, a!.length); i++) {
    xy += a![i]! * b![i]!;
    xx += a![i]! * a![i]!;
    yy += b![i]! * b![i]!;
  }
  return xy / Math.sqrt(xx * yy);
}

describe.skipIf(!hasPs2Sounds)("PS2 sound banks (game data)", () => {
  const read = (f: string) => parseFsb(new Uint8Array(readFileSync(resolve(PS2_SOUNDS, f))));

  it("parses every bank, each sample's data fitting its length", () => {
    const counts: Record<string, number> = {};
    for (const f of ["GAME.FSB", "MENU.FSB", "MENU_MUS.FSB", "SPEECH.FSB"]) {
      const bank = read(f);
      counts[f] = bank.samples.length;
      for (const s of bank.samples) {
        expect(s.codec, s.name).toBe("vag");
        // Whole 16-byte frames, sometimes one more than the length needs (padding).
        const needed = Math.ceil(s.frames / 28) * 16 * s.channels;
        expect(s.data.length % 16, s.name).toBe(0);
        expect(s.data.length - needed, s.name).toBeGreaterThanOrEqual(0);
        expect(s.data.length - needed, s.name).toBeLessThanOrEqual(16 * s.channels);
      }
    }
    expect(counts).toEqual({
      "GAME.FSB": 31,
      "MENU.FSB": 4,
      "MENU_MUS.FSB": 1,
      "SPEECH.FSB": 1707,
    });
  });

  it("decodes the stereo menu music with matching channels", () => {
    const s = read("MENU_MUS.FSB").samples[0]!;
    expect(s.interleaved).toBe(false);
    expect(correlation(decodeFsbSample(s))).toBeGreaterThan(0.8);
  });
});
