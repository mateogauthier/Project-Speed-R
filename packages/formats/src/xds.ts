// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/*
 * XDS: the game's binary data files ("MabStream" serialization). Each object is stored as its raw
 * in-memory C++ struct followed by a tail listing its dynamic members (strings and arrays), which
 * in turn contain nested objects. Struct sizes are not stored, so they are inferred: every
 * element of an array has the same size, every tail must parse, and every non-empty array must
 * appear in its owner's raw struct as a count followed by a pointer. See docs/formats/xds.md.
 */

import { BinaryReader } from "./binary.ts";

const enum Token {
  NoTail = 0x00,
  Tail = 0x09,
  Array = 0x1a,
  String = 0x1b,
  End = 0x1c,
}

const SECTIONS_OFFSET = 0x24;
const MAX_ELEMENT_SIZE = 8192;
const MAX_ROOT_SIZE = 65536;
const latin1 = new TextDecoder("latin1");

export interface XdsHeader {
  version: string;
  /** Byte order of the raw struct data (the stream framing is always little-endian). */
  littleEndian: boolean;
  /** Per-file value, probably a checksum or schema hash. */
  hash: number;
  format: string;
  payloadSize: number;
}

export interface XdsObject {
  /** The object's raw struct bytes, as laid out in the console's memory. */
  raw: Uint8Array;
  members: XdsMember[];
}

export type XdsMember =
  | { kind: "string"; value: string }
  | { kind: "array"; elementSize: number | null; elements: XdsObject[] };

export interface XdsSection {
  /** First header byte; groups related root types but is not a strict class id. */
  classId: number;
  version: number;
  /** Raw struct size of the root objects. */
  objectSize: number;
  objects: XdsObject[];
}

export interface XdsFile {
  header: XdsHeader;
  sections: XdsSection[];
}

export function parseXdsHeader(bytes: Uint8Array): XdsHeader {
  const r = new BinaryReader(bytes, true);
  if (r.fixedString(4) !== "XDS!") throw new Error("not an XDS file");
  const version = r.fixedString(4);
  const order = r.fixedString(1);
  if (order !== "l" && order !== "b") throw new Error(`unknown XDS byte order ${order}`);
  r.skip(3);
  const hash = r.u32();
  r.skip(4);
  const format = r.fixedString(r.u8());
  r.skip(2);
  const payloadSize = r.u32();
  if (r.pos !== SECTIONS_OFFSET) throw new Error("unexpected XDS header layout");
  return { version, littleEndian: order === "l", hash, format, payloadSize };
}

type Members = readonly XdsMember[];
type TailResult = { end: number; members: Members };
type ArrayResult = { end: number; size: number | null; elements: XdsObject[] };

/** Parses an XDS file into its object tree. */
export function parseXds(bytes: Uint8Array): XdsFile {
  const header = parseXdsHeader(bytes);
  const p = new StructureParser(bytes, header.littleEndian);
  const sections = p.sections(SECTIONS_OFFSET);
  if (!sections) throw new Error("could not infer the XDS structure");
  return { header, sections };
}

/** Memoized search over the possible struct sizes (see the module comment). */
class StructureParser {
  private readonly view: DataView;
  private readonly tails = new Map<number, TailResult[]>();
  private readonly memberLists = new Map<number, TailResult[]>();
  private readonly arrays = new Map<string, ArrayResult[]>();
  private readonly sectionLists = new Map<number, XdsSection[] | null>();

  /** For each offset, the nearest offset at or after it holding a marker (00 00 or 09 00). */
  private readonly nextMarker: Int32Array;

  constructor(
    private readonly b: Uint8Array,
    private readonly rawLittleEndian: boolean,
  ) {
    this.view = new DataView(b.buffer, b.byteOffset, b.byteLength);
    this.nextMarker = new Int32Array(b.length + 1).fill(-1);
    for (let o = b.length - 2; o >= 0; o--) {
      const isMarker = b[o + 1] === 0 && (b[o] === Token.NoTail || b[o] === Token.Tail);
      this.nextMarker[o] = isMarker ? o : this.nextMarker[o + 1]!;
    }
  }

  /** Sizes s ≥ from (and < limit) for which offset `start + s` holds a marker. */
  private *markerSizes(start: number, from: number, limit: number, stride = 1): Generator<number> {
    if (stride !== 1) {
      for (let size = from; size < limit; size++) {
        const p = start + size * stride;
        if (p + 2 > this.b.length) return;
        if (this.nextMarker[p] === p) yield size;
      }
      return;
    }
    let p = start + from;
    while (p < this.b.length) {
      const m = this.nextMarker[p]!;
      if (m < 0 || m - start >= limit) return;
      yield m - start;
      p = m + 1;
    }
  }

  private u16(o: number): number | undefined {
    return o + 2 <= this.b.length ? this.view.getUint16(o, true) : undefined;
  }

  sections(o: number): XdsSection[] | null {
    if (this.b.subarray(o).every((x) => x === 0)) return [];
    if (o + 4 > this.b.length || this.b[o + 1] !== 1) return null;
    const cached = this.sectionLists.get(o);
    if (cached !== undefined) return cached;
    this.sectionLists.set(o, null);
    const result = this.section(o);
    this.sectionLists.set(o, result);
    return result;
  }

  /** Root objects: all raw structs first, then each object's marker/tail. */
  private section(o: number): XdsSection[] | null {
    const classId = this.b[o]!;
    const version = this.b[o + 1]!;
    const count = this.u16(o + 2)!;
    const body = o + 4;
    for (const size of this.markerSizes(body, 0, MAX_ROOT_SIZE, Math.max(count, 1))) {
      const p = body + count * size;
      let frontier: Partial[] = [{ end: p, list: null }];
      for (let i = 0; i < count && frontier.length; i++) {
        const raw = this.b.subarray(body + i * size, body + (i + 1) * size);
        frontier = this.extend(frontier, () => raw, 0);
      }
      for (const f of frontier) {
        const rest = this.sections(f.end);
        if (rest) {
          return [{ classId, version, objectSize: size, objects: toArray(f.list) }, ...rest];
        }
      }
    }
    return null;
  }

  /**
   * Appends one object to every partial parse: `rawOf` gives its raw struct for a partial, and
   * its marker/tail starts `tailOffset` bytes after the partial's end.
   */
  private extend(
    frontier: Partial[],
    rawOf: (f: Partial) => Uint8Array,
    tailOffset: number,
  ): Partial[] {
    const next: Partial[] = [];
    for (const f of frontier) {
      const raw = rawOf(f);
      for (const t of this.tail(f.end + tailOffset)) {
        if (this.rawMatches(raw, t.members)) {
          next.push({
            end: t.end,
            list: { item: { raw, members: t.members as XdsMember[] }, prev: f.list },
          });
        }
      }
    }
    return dedupe(next);
  }

  private tail(o: number): TailResult[] {
    const cached = this.tails.get(o);
    if (cached) return cached;
    const marker = this.u16(o);
    let result: TailResult[] = [];
    if (marker === Token.NoTail) result = [{ end: o + 2, members: [] }];
    else if (marker === Token.Tail) result = this.members(o + 2);
    this.tails.set(o, result);
    return result;
  }

  private members(o: number): TailResult[] {
    const cached = this.memberLists.get(o);
    if (cached) return cached;
    const token = this.u16(o);
    let result: TailResult[] = [];
    if (token === Token.End) {
      result = [{ end: o + 2, members: [] }];
    } else if (token === Token.String) {
      const length = this.u16(o + 4);
      if (length !== undefined && o + 6 + length <= this.b.length) {
        const item: XdsMember = {
          kind: "string",
          value: latin1.decode(this.b.subarray(o + 6, o + 6 + length)),
        };
        result = this.members(o + 6 + length).map((r) => ({
          end: r.end,
          members: [item, ...r.members],
        }));
      }
    } else if (token === Token.Array) {
      const count = this.u16(o + 4);
      if (count !== undefined) {
        for (const a of this.array(o + 6, count)) {
          const item: XdsMember = { kind: "array", elementSize: a.size, elements: a.elements };
          for (const r of this.members(a.end))
            result.push({ end: r.end, members: [item, ...r.members] });
        }
      }
    }
    result = dedupe(result);
    this.memberLists.set(o, result);
    return result;
  }

  /** Nested arrays: each element is its raw struct followed by its marker/tail. */
  private array(o: number, count: number): ArrayResult[] {
    const key = `${o}:${count}`;
    const cached = this.arrays.get(key);
    if (cached) return cached;
    this.arrays.set(key, []);
    let out: ArrayResult[] = [];
    if (count === 0) {
      out = [{ end: o, size: null, elements: [] }];
    } else {
      for (const size of this.markerSizes(o, 0, MAX_ELEMENT_SIZE)) {
        let frontier: Partial[] = [{ end: o, list: null }];
        for (let i = 0; i < count && frontier.length; i++) {
          frontier = this.extend(frontier, (f) => this.b.subarray(f.end, f.end + size), size);
        }
        out.push(...frontier.map((f) => ({ end: f.end, size, elements: toArray(f.list) })));
      }
    }
    out = dedupe(out);
    this.arrays.set(key, out);
    return out;
  }

  /**
   * Every non-empty array member must appear in the owner's raw struct, in member order, as
   * `{count, pointer}` or `{count, capacity ≥ count, pointer}`. Counts are in the raw data's byte
   * order; pointers are always little-endian.
   */
  private rawMatches(raw: Uint8Array, members: Members): boolean {
    let needed = false;
    for (const m of members) if (m.kind === "array" && m.elements.length) needed = true;
    if (!needed) return true;
    const base = raw.byteOffset - this.b.byteOffset;
    const end = raw.length;
    const v = this.view;
    const le = this.rawLittleEndian;
    let pos = 0;
    for (const m of members) {
      if (m.kind !== "array" || m.elements.length === 0) continue;
      const n = m.elements.length;
      let found = false;
      for (; pos + 8 <= end; pos += 4) {
        if (v.getUint32(base + pos, le) !== n) continue;
        if (isPointer(v.getUint32(base + pos + 4, true))) {
          pos += 8;
          found = true;
          break;
        }
        if (
          pos + 12 <= end &&
          v.getUint32(base + pos + 4, le) >= n &&
          isPointer(v.getUint32(base + pos + 8, true))
        ) {
          pos += 12;
          found = true;
          break;
        }
      }
      if (!found) return false;
    }
    return true;
  }
}

/** A partial parse: objects so far as a linked list (appending is O(1), unlike array copies). */
interface Partial {
  end: number;
  list: Cons | null;
}
interface Cons {
  item: XdsObject;
  prev: Cons | null;
}

function toArray(list: Cons | null): XdsObject[] {
  const out: XdsObject[] = [];
  for (let c = list; c; c = c.prev) out.push(c.item);
  return out.reverse();
}

/** Plausible saved pointer value (console heap addresses). */
function isPointer(v: number): boolean {
  return v >= 0x100000 && v < 0x2000000;
}

/** Keeps the first solution per end offset; later ones are equivalent for what follows. */
function dedupe<T extends { end: number }>(solutions: T[]): T[] {
  if (solutions.length < 2) return solutions;
  const seen = new Set<number>();
  return solutions.filter((s) => (seen.has(s.end) ? false : (seen.add(s.end), true)));
}

// ---------------------------------------------------------------------------------------------
// Raw struct inspection

export type GuessedField =
  | { offset: number; type: "text"; value: string; length: number }
  | { offset: number; type: "pointer"; value: number }
  | { offset: number; type: "float"; value: number }
  | { offset: number; type: "int"; value: number }
  | { offset: number; type: "zero"; length: number }
  | { offset: number; type: "bytes"; hex: string };

/**
 * Splits a raw struct into likely fields, for exploring data whose schema is not known yet:
 * zero-terminated text (fixed-size char arrays), pointers, floats, integers and zero runs.
 * This is a heuristic view, not a decoded schema.
 */
export function guessFields(raw: Uint8Array, littleEndian: boolean): GuessedField[] {
  const v = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const out: GuessedField[] = [];
  let o = 0;
  while (o < raw.length) {
    // Pointers first: their bytes can look like short text (e.g. "8q4\0"). Heap pointers are
    // aligned, which text rarely is.
    const word = o % 4 === 0 && o + 4 <= raw.length ? v.getUint32(o, true) : 0;
    if (isPointer(word) && word % 4 === 0) {
      out.push({ offset: o, type: "pointer", value: word });
      o += 4;
      continue;
    }
    // Text: at least 3 printable characters followed by a terminator.
    let t = o;
    while (t < raw.length && raw[t]! >= 0x20 && raw[t]! < 0x7f) t++;
    if (t - o >= 3 && (t === raw.length || raw[t] === 0)) {
      let end = t;
      while (end < raw.length && raw[end] === 0 && (end - o) % 4 !== 0) end++;
      out.push({
        offset: o,
        type: "text",
        value: latin1.decode(raw.subarray(o, t)),
        length: end - o,
      });
      o = end;
      continue;
    }
    if (o % 4 !== 0 || o + 4 > raw.length) {
      out.push({ offset: o, type: "bytes", hex: raw[o]!.toString(16).padStart(2, "0") });
      o++;
      continue;
    }
    let z = o;
    while (z + 4 <= raw.length && v.getUint32(z, true) === 0) z += 4;
    if (z > o) {
      out.push({ offset: o, type: "zero", length: z - o });
      o = z;
      continue;
    }
    const pointer = v.getUint32(o, true);
    const n = v.getUint32(o, littleEndian);
    const f = v.getFloat32(o, littleEndian);
    if (isPointer(pointer)) out.push({ offset: o, type: "pointer", value: pointer });
    else if (n < 0x10000 || n > 0xffff0000) out.push({ offset: o, type: "int", value: n | 0 });
    else if (Number.isFinite(f) && Math.abs(f) > 1e-6 && Math.abs(f) < 1e7) {
      out.push({ offset: o, type: "float", value: Math.fround(f) });
    } else out.push({ offset: o, type: "int", value: n | 0 });
    o += 4;
  }
  return out;
}

/** A JSON-friendly view of an XDS file, with guessed fields for each raw struct. */
export function xdsToJson(file: XdsFile): unknown {
  const le = file.header.littleEndian;
  const object = (o: XdsObject): unknown => ({
    size: o.raw.length,
    fields: guessFields(o.raw, le),
    members: o.members.map((m) =>
      m.kind === "string"
        ? { string: m.value }
        : { array: { elementSize: m.elementSize, elements: m.elements.map(object) } },
    ),
  });
  return {
    header: file.header,
    sections: file.sections.map((s) => ({
      classId: s.classId,
      version: s.version,
      objectSize: s.objectSize,
      objects: s.objects.map(object),
    })),
  };
}
