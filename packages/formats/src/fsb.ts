// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * FMOD Ex sample banks (`.fsb`, versions 3 and 4) and their two console codecs: PS-ADPCM ("VAG",
 * PS2) and GameCube DSP-ADPCM (Wii). See docs/formats/fsb.md.
 */

/** Sample mode bits (FMOD's `FSOUND_*` flags, as stored in each sample header). */
export const FSB_MODE = {
  loopOff: 0x1,
  loopNormal: 0x2,
  bits8: 0x8,
  bits16: 0x10,
  mono: 0x20,
  stereo: 0x40,
  vag: 0x800000,
  gcadpcm: 0x2000000,
} as const;

export type FsbCodec = "vag" | "gcadpcm" | "pcm16" | "unknown";

export interface FsbSample {
  name: string;
  /** Length in sample frames (per channel). */
  frames: number;
  channels: number;
  /** Default playback rate, Hz. */
  frequency: number;
  loopStart: number;
  loopEnd: number;
  mode: number;
  codec: FsbCodec;
  defaultVolume: number;
  defaultPan: number;
  minDistance: number;
  maxDistance: number;
  /** Encoded bytes of this sample (all channels). */
  data: Uint8Array;
  /** Channels alternate in small blocks (`FSB_INTERLEAVE`); otherwise each is stored whole. */
  interleaved: boolean;
  /** DSP-ADPCM: 16 predictor coefficients per channel. */
  dspCoefs?: Int16Array[];
}

/** Bank flag: each channel's data is stored whole, one after the other. */
export const FSB_NOT_INTERLEAVED = 0x10;

export interface FsbBank {
  version: 3 | 4;
  /** Bank-wide flags (`FSB_NOT_INTERLEAVED`). */
  flags: number;
  samples: FsbSample[];
}

const SAMPLE_HEADER = 80;
const DSP_CHANNEL_INFO = 46;

function codecOf(mode: number): FsbCodec {
  if (mode & FSB_MODE.vag) return "vag";
  if (mode & FSB_MODE.gcadpcm) return "gcadpcm";
  if (mode & FSB_MODE.bits16 || (mode & FSB_MODE.bits8) === 0) return "pcm16";
  return "unknown";
}

export function parseFsb(bytes: Uint8Array): FsbBank {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = String.fromCharCode(...bytes.subarray(0, 4));
  if (magic !== "FSB3" && magic !== "FSB4") throw new Error(`not an FSB3/FSB4 bank: ${magic}`);
  const version = magic === "FSB3" ? 3 : 4;
  const count = v.getUint32(4, true);
  const headersSize = v.getUint32(8, true);
  const dataSize = v.getUint32(12, true);
  const flags = v.getUint32(20, true);
  const headerStart = version === 3 ? 24 : 48;
  let dataAt = headerStart + headersSize;
  if (dataAt + dataSize > bytes.length) throw new Error("FSB bank is truncated");
  const samples: FsbSample[] = [];
  let at = headerStart;
  for (let i = 0; i < count; i++) {
    const size = v.getUint16(at, true);
    if (size < SAMPLE_HEADER) throw new Error(`FSB sample header ${i} is ${size} bytes`);
    let name = "";
    for (let k = 0; k < 30 && bytes[at + 2 + k]; k++)
      name += String.fromCharCode(bytes[at + 2 + k]!);
    const frames = v.getUint32(at + 32, true);
    const encoded = v.getUint32(at + 36, true);
    const mode = v.getUint32(at + 48, true);
    const channels = v.getUint16(at + 62, true);
    const s: FsbSample = {
      name,
      frames,
      channels,
      frequency: v.getInt32(at + 52, true),
      loopStart: v.getUint32(at + 40, true),
      loopEnd: v.getUint32(at + 44, true),
      mode,
      codec: codecOf(mode),
      defaultVolume: v.getUint16(at + 56, true),
      defaultPan: v.getInt16(at + 58, true),
      minDistance: v.getFloat32(at + 64, true),
      maxDistance: v.getFloat32(at + 68, true),
      data: bytes.subarray(dataAt, dataAt + encoded),
      interleaved: (flags & FSB_NOT_INTERLEAVED) === 0,
    };
    if (s.codec === "gcadpcm") {
      if (size < SAMPLE_HEADER + channels * DSP_CHANNEL_INFO)
        throw new Error(`${name}: no DSP coefficients`);
      s.dspCoefs = [];
      for (let c = 0; c < channels; c++) {
        const base = at + SAMPLE_HEADER + c * DSP_CHANNEL_INFO;
        const coefs = new Int16Array(16);
        for (let k = 0; k < 16; k++) coefs[k] = v.getInt16(base + 2 * k, false);
        s.dspCoefs.push(coefs);
      }
    }
    samples.push(s);
    at += size;
    dataAt += encoded;
  }
  return { version, flags, samples };
}

const VAG_COEFS = [
  [0, 0],
  [60, 0],
  [115, -52],
  [98, -55],
  [122, -60],
] as const;

function clamp16(x: number): number {
  return x > 32767 ? 32767 : x < -32768 ? -32768 : x;
}

/** One channel of PS-ADPCM: 16-byte frames of 28 samples. */
export function decodeVag(data: Uint8Array, count: number): Int16Array {
  const out = new Int16Array(count);
  let h1 = 0;
  let h2 = 0;
  let n = 0;
  for (let at = 0; at + 16 <= data.length && n < count; at += 16) {
    const shift = data[at]! & 0xf;
    const [c1, c2] = VAG_COEFS[Math.min(data[at]! >> 4, 4)]!;
    for (let k = 0; k < 28 && n < count; k++) {
      const byte = data[at + 2 + (k >> 1)]!;
      const nib = k & 1 ? byte >> 4 : byte & 0xf;
      // The nibble is the top 4 bits of a 16-bit value, scaled down by the frame's shift.
      const s = clamp16((((nib << 28) >> 16) >> shift) + ((h1 * c1 + h2 * c2 + 32) >> 6));
      out[n++] = s;
      h2 = h1;
      h1 = s;
    }
  }
  return out;
}

/** One channel of DSP-ADPCM: 8-byte frames of 14 samples. */
export function decodeDsp(data: Uint8Array, count: number, coefs: Int16Array): Int16Array {
  const out = new Int16Array(count);
  let h1 = 0;
  let h2 = 0;
  let n = 0;
  for (let at = 0; at + 8 <= data.length && n < count; at += 8) {
    const scale = 1 << (data[at]! & 0xf);
    const idx = (data[at]! >> 4) & 7;
    const c1 = coefs[2 * idx]!;
    const c2 = coefs[2 * idx + 1]!;
    for (let k = 0; k < 14 && n < count; k++) {
      const byte = data[at + 1 + (k >> 1)]!;
      const nib = ((k & 1 ? byte : byte >> 4) << 28) >> 28;
      const s = clamp16((nib * scale * 2048 + 1024 + c1 * h1 + c2 * h2) >> 11);
      out[n++] = s;
      h2 = h1;
      h1 = s;
    }
  }
  return out;
}

/** Splits interleaved data into one byte stream per channel, `block` bytes at a time. */
function deinterleave(data: Uint8Array, channels: number, block: number): Uint8Array[] {
  const per = Math.floor(data.length / channels / block) * block;
  const out = Array.from({ length: channels }, () => new Uint8Array(per));
  for (let i = 0, at = 0; i < per; i += block) {
    for (let c = 0; c < channels; c++, at += block) out[c]!.set(data.subarray(at, at + block), i);
  }
  return out;
}

function channelStreams(s: FsbSample, block: number): Uint8Array[] {
  if (s.channels === 1) return [s.data];
  if (s.interleaved) return deinterleave(s.data, s.channels, block);
  const per = Math.floor(s.data.length / s.channels);
  return Array.from({ length: s.channels }, (_, c) => s.data.subarray(c * per, (c + 1) * per));
}

/**
 * Interleave block sizes of the interleaved banks: VAG alternates whole 16-byte frames, DSP
 * alternates every 2 bytes. Found by decoding the same music from both discs: only these sizes give
 * matching, correlated channels on both.
 */
export const FSB_INTERLEAVE = { vag: 0x10, gcadpcm: 0x2 } as const;

/** Decodes a sample to 16-bit PCM, one array per channel. */
export function decodeFsbSample(s: FsbSample): Int16Array[] {
  if (s.codec === "vag") {
    return channelStreams(s, FSB_INTERLEAVE.vag).map((ch) => decodeVag(ch, s.frames));
  }
  if (s.codec === "gcadpcm") {
    return channelStreams(s, FSB_INTERLEAVE.gcadpcm).map((ch, c) =>
      decodeDsp(ch, s.frames, s.dspCoefs![c]!),
    );
  }
  if (s.codec === "pcm16") {
    const v = new DataView(s.data.buffer, s.data.byteOffset, s.data.byteLength);
    const out = Array.from({ length: s.channels }, () => new Int16Array(s.frames));
    for (let i = 0; i < s.frames; i++) {
      for (let c = 0; c < s.channels; c++) {
        const at = 2 * (i * s.channels + c);
        if (at + 2 <= s.data.length) out[c]![i] = v.getInt16(at, true);
      }
    }
    return out;
  }
  throw new Error(`${s.name}: unsupported FSB codec (mode 0x${s.mode.toString(16)})`);
}

/** A RIFF/WAVE file of 16-bit PCM. */
export function encodeWav(channels: Int16Array[], frequency: number): Uint8Array {
  const frames = channels[0]?.length ?? 0;
  const n = channels.length;
  const dataSize = frames * n * 2;
  const out = new Uint8Array(44 + dataSize);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => {
    for (let i = 0; i < 4; i++) out[at + i] = s.charCodeAt(i);
  };
  tag(0, "RIFF");
  v.setUint32(4, 36 + dataSize, true);
  tag(8, "WAVE");
  tag(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, n, true);
  v.setUint32(24, frequency, true);
  v.setUint32(28, frequency * n * 2, true);
  v.setUint16(32, n * 2, true);
  v.setUint16(34, 16, true);
  tag(36, "data");
  v.setUint32(40, dataSize, true);
  for (let i = 0, at = 44; i < frames; i++) {
    for (let c = 0; c < n; c++, at += 2) v.setInt16(at, channels[c]![i]!, true);
  }
  return out;
}
