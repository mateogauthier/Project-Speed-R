// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * FMOD Designer event files (`.fev`, `FEV1`, version 0x350000 as on the PS2 disc): the events the
 * game plays by name, what each one plays from the sample banks, and how. See docs/formats/fsb.md.
 */

export interface FevBank {
  name: string;
  /** Load mode: 0x200 loaded into memory, 0x80 streamed. */
  mode: number;
  streamed: boolean;
  /** Most streams (or instances) at once. */
  maxStreams: number;
}

export interface FevCategory {
  name: string;
  volume: number;
  pitch: number;
  children: FevCategory[];
}

export type FevProperties = Record<string, number | string>;

export interface FevEnvelopePoint {
  /** Position on the layer's parameter, 0–1 of its range. */
  x: number;
  value: number;
  /** Curve to the next point (as stored). */
  curve: number;
}

export interface FevEnvelope {
  /** What the envelope drives (as stored): 12 on volume curves, 20 and 21 on pitch-like ones. */
  kind: number;
  points: FevEnvelopePoint[];
}

export interface FevSoundInstance {
  /** Index into `FevFile.soundDefs`. */
  soundDef: number;
  /** Where on the parameter it starts and how much of it it covers (0–1). */
  start: number;
  length: number;
  /** -1: loop forever. */
  loopCount: number;
  /** Pitch follows the parameter (`autopitchReference`: where it plays at its own pitch). */
  autopitch: boolean;
  autopitchReference: number;
  autopitchAtMin: number;
  volume: number;
  /** Crossfade widths at its two ends, on the parameter; -1 when none. */
  fadeIn: number;
  fadeOut: number;
  /** Fields kept as stored (not identified). */
  raw: number[];
}

export interface FevLayer {
  flags: number;
  priority: number;
  /** Index into the event's parameters; -1 when the layer isn't driven by one. */
  parameter: number;
  sounds: FevSoundInstance[];
  envelopes: FevEnvelope[];
}

export interface FevParameter {
  name: string;
  min: number;
  max: number;
  flags: number;
  /** Envelopes driven by it. */
  envelopes: number;
  raw: number[];
}

export interface FevEvent {
  name: string;
  /** Full path, e.g. `SR/Sounds/Game/Skid_001`. */
  path: string;
  kind: "simple" | "complex";
  volume: number;
  pitch: number;
  pitchRandomization: number;
  volumeRandomization: number;
  priority: number;
  maxPlaybacks: number;
  /** FMOD mode bits: 0x8 2D, 0x10 3D, 0x40000 head-relative, 0x80000 world-relative, 0x100000 log rolloff. */
  mode: number;
  minDistance: number;
  maxDistance: number;
  /** What happens past `maxPlaybacks` (as stored). */
  maxPlaybacksBehavior: number;
  /** Fade times, milliseconds. */
  fadeIn: number;
  fadeOut: number;
  category: string;
  properties: FevProperties;
  /** Simple events: the one sound definition they play. */
  soundDef?: number;
  /** Complex events. */
  layers: FevLayer[];
  parameters: FevParameter[];
  /** The 128-byte header as stored, for fields not named here. */
  header: Uint8Array;
}

export interface FevGroup {
  name: string;
  properties: FevProperties;
  groups: FevGroup[];
  events: FevEvent[];
}

export interface FevSoundDefTemplate {
  /** 0 sequential, 1 random, 2 random without repeats, 3 sequential without repeats, 4 shuffle, 5 programmer-selected. */
  playMode: number;
  spawnTimeMin: number;
  spawnTimeMax: number;
  maxSpawnedSounds: number;
  volume: number;
}

export type FevWave =
  | {
      kind: "sample";
      weight: number;
      /** The original file path, as the sound designer had it. */
      file: string;
      bank: string;
      /** Sample index in the bank's FSB. */
      index: number;
      /** Length, milliseconds. */
      lengthMs: number;
    }
  | { kind: "programmer"; weight: number };

export interface FevSoundDef {
  name: string;
  template: number;
  waves: FevWave[];
}

export interface FevReverb {
  name: string;
  /** Reverb settings as stored (33 words, not identified). */
  raw: number[];
}

export interface FevFile {
  version: number;
  project: string;
  banks: FevBank[];
  category: FevCategory;
  groups: FevGroup[];
  templates: FevSoundDefTemplate[];
  soundDefs: FevSoundDef[];
  reverbs: FevReverb[];
  /** What follows the reverbs: FMOD's interactive-music data (an empty `comp` chunk here). */
  music: Uint8Array;
}

const EVENT_HEADER = 0x80;
/** Simple events: the header plus this many bytes before the trailing word and category. */
const SIMPLE_TAIL = 62;
const TEMPLATE_SIZE = 60;
const REVERB_SIZE = 132;

class Reader {
  pos = 0;
  private readonly v: DataView;
  constructor(readonly bytes: Uint8Array) {
    this.v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }
  private need(n: number): number {
    if (this.pos + n > this.bytes.length)
      throw new Error(`FEV ends early at 0x${this.pos.toString(16)}`);
    const at = this.pos;
    this.pos += n;
    return at;
  }
  u16 = () => this.v.getUint16(this.need(2), true);
  i16 = () => this.v.getInt16(this.need(2), true);
  u32 = () => this.v.getUint32(this.need(4), true);
  i32 = () => this.v.getInt32(this.need(4), true);
  f32 = () => this.v.getFloat32(this.need(4), true);
  take = (n: number) => this.bytes.subarray(this.need(n), this.pos);
  /** A length-prefixed string; the length counts a trailing NUL. */
  str = () => {
    const raw = this.take(this.count(this.u32(), 1));
    let s = "";
    for (const c of raw) {
      if (c === 0) break;
      s += String.fromCharCode(c);
    }
    return s;
  };
  /** A count, checked against what's left (each item at least `min` bytes). */
  count(n: number, min: number): number {
    if (n * min > this.bytes.length - this.pos)
      throw new Error(`FEV count ${n} at 0x${this.pos.toString(16)} is too large`);
    return n;
  }
}

function properties(r: Reader): FevProperties {
  const out: FevProperties = {};
  for (let n = r.count(r.u32(), 8); n > 0; n--) {
    const name = r.str();
    const type = r.u32();
    if (type === 0) out[name] = r.i32();
    else if (type === 1) out[name] = r.f32();
    else if (type === 2) out[name] = r.str();
    else throw new Error(`FEV property ${name}: unknown type ${type}`);
  }
  return out;
}

function category(r: Reader): FevCategory {
  const name = r.str();
  const volume = r.f32();
  const pitch = r.f32();
  r.take(8);
  const children: FevCategory[] = [];
  for (let n = r.count(r.u32(), 28); n > 0; n--) children.push(category(r));
  return { name, volume, pitch, children };
}

function soundInstance(r: Reader): FevSoundInstance {
  const soundDef = r.u16();
  const start = r.f32();
  const length = r.f32();
  const raw0 = r.i32();
  const raw1 = r.i32();
  const loopCount = r.i32();
  const autopitch = r.i32() !== 0;
  const autopitchReference = r.f32();
  const autopitchAtMin = r.f32();
  const raw2 = r.f32();
  const volume = r.f32();
  const fadeIn = r.f32();
  const fadeOut = r.f32();
  const raw3 = r.u32();
  const raw4 = r.u32();
  return {
    soundDef,
    start,
    length,
    loopCount,
    autopitch,
    autopitchReference,
    autopitchAtMin,
    volume,
    fadeIn,
    fadeOut,
    raw: [raw0, raw1, raw2, raw3, raw4],
  };
}

function envelope(r: Reader): FevEnvelope {
  r.take(12);
  const kind = r.u32();
  const points: FevEnvelopePoint[] = [];
  for (let n = r.count(r.u32(), 12); n > 0; n--)
    points.push({ x: r.f32(), value: r.f32(), curve: r.u32() });
  r.take(8);
  return { kind, points };
}

function event(r: Reader, parent: string): FevEvent {
  const type = r.u32();
  const name = r.str();
  const header = r.take(EVENT_HEADER);
  const h = new DataView(header.buffer, header.byteOffset, header.byteLength);
  const f = (at: number) => h.getFloat32(at, true);
  const u = (at: number) => h.getUint32(at, true);
  const e: FevEvent = {
    name,
    path: `${parent}/${name}`,
    kind: type === 0x10 ? "simple" : "complex",
    volume: f(0x00),
    pitch: f(0x04),
    pitchRandomization: f(0x08),
    volumeRandomization: f(0x0c),
    priority: u(0x10),
    maxPlaybacks: u(0x14),
    mode: u(0x18),
    minDistance: f(0x1c),
    maxDistance: f(0x20),
    maxPlaybacksBehavior: u(0x54),
    fadeIn: u(0x68),
    fadeOut: u(0x6c),
    category: "",
    properties: {},
    layers: [],
    parameters: [],
    header,
  };
  if (type === 0x10) {
    const tail = r.take(SIMPLE_TAIL);
    e.soundDef = new DataView(tail.buffer, tail.byteOffset).getUint32(4, true);
  } else if (type === 0x08) {
    for (let n = r.count(r.u32(), 10); n > 0; n--) {
      const flags = r.u16();
      const priority = r.i16();
      const parameter = r.i16();
      const sounds = r.count(r.u16(), 58);
      const envelopes = r.count(r.u16(), 28);
      const layer: FevLayer = { flags, priority, parameter, sounds: [], envelopes: [] };
      for (let k = 0; k < sounds; k++) layer.sounds.push(soundInstance(r));
      for (let k = 0; k < envelopes; k++) layer.envelopes.push(envelope(r));
      e.layers.push(layer);
    }
    for (let n = r.count(r.u32(), 32); n > 0; n--) {
      const pname = r.str();
      const raw0 = r.f32();
      const min = r.f32();
      const max = r.f32();
      const flags = r.u32();
      const raw1 = r.f32();
      const envelopes = r.u32();
      const raw2 = r.u32();
      e.parameters.push({ name: pname, min, max, flags, envelopes, raw: [raw0, raw1, raw2] });
    }
    e.properties = properties(r);
  } else {
    throw new Error(`FEV event ${name}: unknown type 0x${type.toString(16)}`);
  }
  r.u32(); // always 1
  e.category = r.str();
  return e;
}

function group(r: Reader, parent: string): FevGroup {
  const name = r.str();
  const path = parent ? `${parent}/${name}` : name;
  const g: FevGroup = { name, properties: properties(r), groups: [], events: [] };
  const groups = r.count(r.u32(), 16);
  const events = r.count(r.u32(), 16);
  for (let k = 0; k < groups; k++) g.groups.push(group(r, path));
  for (let k = 0; k < events; k++) g.events.push(event(r, path));
  return g;
}

export function parseFev(bytes: Uint8Array): FevFile {
  const r = new Reader(bytes);
  if (String.fromCharCode(...r.take(4)) !== "FEV1")
    throw new Error("not an FMOD Designer event file (FEV1)");
  const version = r.u32();
  r.take(8);
  const project = r.str();
  const banks: FevBank[] = [];
  for (let n = r.count(r.u32(), 12); n > 0; n--) {
    const mode = r.u32();
    const maxStreams = r.u32();
    banks.push({ name: r.str(), mode, streamed: (mode & 0x80) !== 0, maxStreams });
  }
  const root = category(r);
  const groups: FevGroup[] = [];
  for (let n = r.count(r.u32(), 16); n > 0; n--) groups.push(group(r, ""));
  const templates: FevSoundDefTemplate[] = [];
  for (let n = r.count(r.u32(), TEMPLATE_SIZE); n > 0; n--) {
    const t = r.take(TEMPLATE_SIZE);
    const v = new DataView(t.buffer, t.byteOffset, t.byteLength);
    templates.push({
      playMode: v.getUint32(0, true),
      spawnTimeMin: v.getUint32(4, true),
      spawnTimeMax: v.getUint32(8, true),
      maxSpawnedSounds: v.getUint32(12, true),
      volume: v.getFloat32(16, true),
    });
  }
  const soundDefs: FevSoundDef[] = [];
  for (let n = r.count(r.u32(), 12); n > 0; n--) {
    const name = r.str();
    const template = r.u32();
    const waves: FevWave[] = [];
    for (let k = r.count(r.u32(), 8); k > 0; k--) {
      const type = r.u32();
      const weight = r.u32();
      if (type === 0) {
        waves.push({
          kind: "sample",
          weight,
          file: r.str(),
          bank: r.str(),
          index: r.u32(),
          lengthMs: r.u32(),
        });
      } else if (type === 3) {
        waves.push({ kind: "programmer", weight });
      } else {
        throw new Error(`FEV sound ${name}: unknown wave type ${type}`);
      }
    }
    soundDefs.push({ name, template, waves });
  }
  const reverbs: FevReverb[] = [];
  for (let n = r.count(r.u32(), REVERB_SIZE); n > 0; n--) {
    const name = r.str();
    const raw = r.take(REVERB_SIZE);
    const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    reverbs.push({
      name,
      raw: Array.from({ length: REVERB_SIZE / 4 }, (_, i) => v.getInt32(4 * i, true)),
    });
  }
  const music = r.take(bytes.length - r.pos);
  return { version, project, banks, category: root, groups, templates, soundDefs, reverbs, music };
}

/** Every event in the file, depth first. */
export function fevEvents(file: FevFile): FevEvent[] {
  const out: FevEvent[] = [];
  const walk = (g: FevGroup) => {
    for (const s of g.groups) walk(s);
    out.push(...g.events);
  };
  file.groups.forEach(walk);
  return out;
}
