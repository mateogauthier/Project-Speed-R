// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { BinaryReader } from "../binary.ts";

/** Packs a dotted version ("20.3.0.9") into the integer form NIF files store. */
export function nifVersion(a: number, b: number, c: number, d: number): number {
  return ((a << 24) | (b << 16) | (c << 8) | d) >>> 0;
}

export const V20_3_0_9 = nifVersion(20, 3, 0, 9);

export interface NifHeader {
  readonly headerString: string;
  readonly version: number;
  readonly littleEndian: boolean;
  readonly userVersion: number;
  readonly blockTypes: readonly string[];
  /** Type index per block (into `blockTypes`). */
  readonly blockTypeIndex: readonly number[];
  readonly blockSizes: readonly number[];
  readonly strings: readonly string[];
  readonly groups: readonly number[];
  /** Offset of the first block in the file. */
  readonly dataOffset: number;
}

/**
 * Parses the header of a Gamebryo NIF file. Only versions that store block sizes (20.2.0.5 and
 * later) are supported, which covers both Speed Racer platforms (20.3.0.9).
 *
 * Quirk: the version, endianness flag, user version and block count are always little-endian;
 * everything after the block count follows the file's endianness.
 */
export function parseNifHeader(bytes: Uint8Array): NifHeader {
  const r = new BinaryReader(bytes, true);
  const headerString = r.terminatedString(0x0a);
  if (!headerString.startsWith("Gamebryo File Format") && !headerString.startsWith("NetImmerse")) {
    throw new Error(`not a NIF file: ${JSON.stringify(headerString.slice(0, 40))}`);
  }
  const version = r.u32();
  if (version < nifVersion(20, 2, 0, 5)) {
    throw new Error(`NIF version ${formatVersion(version)} is not supported (needs block sizes)`);
  }
  const littleEndian = r.u8() !== 0;
  const userVersion = r.u32();
  const numBlocks = r.u32();
  r.littleEndian = littleEndian;

  const numBlockTypes = r.u16();
  const blockTypes = r.array(numBlockTypes, () => r.fixedString(r.u32()));
  const blockTypeIndex = r.array(numBlocks, () => r.u16() & 0x7fff);
  const blockSizes = r.array(numBlocks, () => r.u32());
  const numStrings = r.u32();
  r.u32(); // max string length
  const strings = r.array(numStrings, () => r.fixedString(r.u32()));
  const groups = r.array(r.u32(), () => r.u32());

  return {
    headerString,
    version,
    littleEndian,
    userVersion,
    blockTypes,
    blockTypeIndex,
    blockSizes,
    strings,
    groups,
    dataOffset: r.pos,
  };
}

export function formatVersion(v: number): string {
  return [v >>> 24, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff].join(".");
}
