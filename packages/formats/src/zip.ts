// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { BinaryReader, inflateRaw, type ByteSource } from "./binary.ts";

export interface ZipEntry {
  /** Path inside the archive with `/` separators. */
  readonly path: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly crc32: number;
  /** Offset of the local file header. */
  readonly headerOffset: number;
}

export interface ZipArchive {
  readonly entries: readonly ZipEntry[];
  /** Case-insensitive lookup by path. */
  find(path: string): ZipEntry | undefined;
  /** Reads and, if needed, decompresses one entry. */
  read(entry: ZipEntry): Promise<Uint8Array>;
}

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const utf8 = new TextDecoder();

/** Reads a zip archive's central directory. Supports stored (0) and deflated (8) entries. */
export async function openZip(source: ByteSource): Promise<ZipArchive> {
  // The end-of-central-directory record is in the last 22 bytes plus an optional comment.
  const tailSize = Math.min(source.size, 22 + 0xffff);
  const tail = await source.read(source.size - tailSize, tailSize);
  const tailView = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (tailView.getUint32(i, true) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("not a zip archive (no end of central directory record)");

  const e = new BinaryReader(tail.subarray(eocd));
  e.skip(10);
  const count = e.u16();
  const cdSize = e.u32();
  const cdOffset = e.u32();
  if (count === 0xffff || cdOffset === 0xffffffff)
    throw new Error("zip64 archives are not supported");

  const cd = new BinaryReader(await source.read(cdOffset, cdSize));
  const entries: ZipEntry[] = [];
  for (let i = 0; i < count; i++) {
    if (cd.u32() !== CENTRAL_SIGNATURE) throw new Error(`bad central directory entry ${i}`);
    cd.skip(4); // version made by, version needed
    const flags = cd.u16();
    const method = cd.u16();
    cd.skip(4); // time, date
    const crc32 = cd.u32();
    const compressedSize = cd.u32();
    const size = cd.u32();
    const nameLength = cd.u16();
    const extraLength = cd.u16();
    const commentLength = cd.u16();
    cd.skip(8); // disk number, internal attributes, external attributes
    const headerOffset = cd.u32();
    const nameBytes = cd.bytesView(nameLength);
    cd.skip(extraLength + commentLength);
    const path = (flags & 0x800 ? utf8.decode(nameBytes) : latin1(nameBytes)).replace(/\\/g, "/");
    if (path.endsWith("/")) continue; // directory entry
    entries.push({ path, method, compressedSize, size, crc32, headerOffset });
  }

  const byPath = new Map(entries.map((x) => [x.path.toLowerCase(), x]));
  return {
    entries,
    find: (path) => byPath.get(path.replace(/\\/g, "/").toLowerCase()),
    async read(entry) {
      const header = new BinaryReader(await source.read(entry.headerOffset, 30));
      if (header.u32() !== LOCAL_SIGNATURE) throw new Error(`bad local header for ${entry.path}`);
      header.pos = 26;
      const dataOffset = entry.headerOffset + 30 + header.u16() + header.u16();
      const raw = await source.read(dataOffset, entry.compressedSize);
      let data: Uint8Array;
      if (entry.method === 0) data = raw;
      else if (entry.method === 8) data = await inflateRaw(raw);
      else throw new Error(`unsupported zip method ${entry.method} for ${entry.path}`);
      if (data.byteLength !== entry.size) {
        throw new Error(`size mismatch for ${entry.path}: ${data.byteLength} != ${entry.size}`);
      }
      return data;
    },
  };
}

function latin1(bytes: Uint8Array): string {
  return String.fromCharCode(...bytes);
}
