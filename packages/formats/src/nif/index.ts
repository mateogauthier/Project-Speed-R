// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { BinaryReader } from "../binary.ts";
import { BLOCK_PARSERS, NifReader, type NifBlock, type NifPlatform, type Ref } from "./blocks.ts";
import { parseNifHeader, type NifHeader } from "./header.ts";

export * from "./blocks.ts";
export * from "./header.ts";

/** A block whose type has no parser (yet). Its bytes are kept for inspection. */
export interface UnknownBlock {
  type: string;
  unknown: true;
  raw: Uint8Array;
}

export interface NifFile {
  header: NifHeader;
  /** One entry per block, in file order (block references index this array). */
  blocks: (NifBlock | UnknownBlock)[];
  /** Type name per block, including unknown ones. */
  blockTypes: string[];
  roots: Ref[];
  /** Layout variant that parsed the file (the last one that succeeded, when auto-detected). */
  platform: NifPlatform;
  /** Problems found while parsing (e.g. a parser that did not consume its whole block). */
  warnings: string[];
}

export interface ParseNifOptions {
  /** Throw instead of recording a warning when a known block's size does not match. */
  strict?: boolean;
  /**
   * Layout variant. When omitted, each block is tried as generic first and as PS2 second, and the
   * first layout that consumes the block exactly wins; the result is reported in `platform`.
   */
  platform?: NifPlatform;
}

/**
 * Parses a NIF file. Blocks with a registered parser are decoded; every parser must consume
 * exactly the block size recorded in the header, which validates field layouts. Other blocks
 * are kept as raw bytes.
 */
export function parseNif(bytes: Uint8Array, options: ParseNifOptions = {}): NifFile {
  const header = parseNifHeader(bytes);
  const blocks: NifFile["blocks"] = [];
  const blockTypes: string[] = [];
  const warnings: string[] = [];
  let platform: NifPlatform = options.platform ?? "generic";
  let offset = header.dataOffset;

  header.blockSizes.forEach((size, index) => {
    const type = header.blockTypes[header.blockTypeIndex[index]!] ?? "?";
    blockTypes.push(type);
    const raw = bytes.subarray(offset, offset + size);
    offset += size;
    const parser = BLOCK_PARSERS[type];
    if (!parser) {
      blocks.push({ type, unknown: true, raw });
      return;
    }
    const candidates: NifPlatform[] = options.platform
      ? [options.platform]
      : platform === "ps2"
        ? ["ps2", "generic"]
        : ["generic", "ps2"];
    let firstError: Error | undefined;
    for (const candidate of candidates) {
      const r = new NifReader(raw, header.littleEndian, header.strings, candidate);
      try {
        const block = parser(r);
        if (r.pos !== size) throw new Error(`consumed ${r.pos} of ${size} bytes`);
        blocks.push(block);
        platform = candidate;
        return;
      } catch (err) {
        firstError ??= err as Error;
      }
    }
    const message = `block ${index} (${type}): ${firstError?.message}`;
    if (options.strict) throw new Error(message);
    warnings.push(message);
    blocks.push({ type, unknown: true, raw });
  });

  const footer = new BinaryReader(bytes.subarray(offset), header.littleEndian);
  const roots = footer.array(footer.u32(), () => footer.i32());
  if (footer.remaining !== 0) warnings.push(`${footer.remaining} unexpected bytes after footer`);

  return { header, blocks, blockTypes, roots, platform, warnings };
}

export function isUnknown(block: NifBlock | UnknownBlock | undefined): block is UnknownBlock {
  return block !== undefined && "unknown" in block;
}
export * from "./texture.ts";
export * from "./gx-texture.ts";
export * from "./ps2-geometry.ts";
export * from "./track.ts";
export * from "./animation.ts";
export * from "./animation-tracks.ts";
