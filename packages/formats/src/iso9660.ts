// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { BinaryReader, sliceSource, type ByteSource } from "./binary.ts";

const SECTOR = 2048;

export interface IsoEntry {
  /** Path from the disc root using `/` separators, without the `;1` version suffix. */
  readonly path: string;
  readonly isDirectory: boolean;
  /** Byte offset of the file data within the image. */
  readonly offset: number;
  readonly size: number;
}

export interface Iso9660 {
  readonly volumeId: string;
  readonly entries: readonly IsoEntry[];
  /** Case-insensitive lookup of a file by path. */
  find(path: string): IsoEntry | undefined;
  /** A byte source over one file's data. */
  open(entry: IsoEntry): ByteSource;
}

/**
 * Reads the directory tree of an ISO9660 image (as used by PS2 discs). Only the primary volume
 * descriptor is used; Joliet/Rock Ridge extensions are ignored.
 */
export async function openIso9660(source: ByteSource): Promise<Iso9660> {
  const pvd = new BinaryReader(await source.read(16 * SECTOR, SECTOR));
  const type = pvd.u8();
  const magic = pvd.fixedString(5);
  if (type !== 1 || magic !== "CD001") {
    throw new Error("not an ISO9660 image (no primary volume descriptor at sector 16)");
  }
  pvd.pos = 40;
  const volumeId = pvd.fixedString(32).trimEnd();
  pvd.pos = 156;
  const root = readRecord(pvd);
  if (!root) throw new Error("ISO9660 root directory record missing");

  const entries: IsoEntry[] = [];
  const seen = new Set<number>();

  async function walk(dirOffset: number, dirSize: number, prefix: string): Promise<void> {
    if (seen.has(dirOffset)) return; // guard against malformed, cyclic trees
    seen.add(dirOffset);
    const r = new BinaryReader(await source.read(dirOffset, dirSize));
    while (r.pos < r.length) {
      const sectorEnd = (Math.floor(r.pos / SECTOR) + 1) * SECTOR;
      const record = readRecord(r);
      if (!record) {
        // A zero length byte pads to the end of the sector.
        r.pos = sectorEnd;
        continue;
      }
      if (record.name === "\0" || record.name === "\x01") continue; // "." and ".."
      const path = prefix + record.name.replace(/;\d+$/, "").replace(/\.$/, "");
      entries.push({
        path,
        isDirectory: record.isDirectory,
        offset: record.offset,
        size: record.size,
      });
      if (record.isDirectory) await walk(record.offset, record.size, path + "/");
    }
  }

  await walk(root.offset, root.size, "");

  const byPath = new Map(entries.map((e) => [e.path.toLowerCase(), e]));
  return {
    volumeId,
    entries,
    find: (path) => byPath.get(path.replace(/^\/+/, "").replace(/\\/g, "/").toLowerCase()),
    open: (entry) => sliceSource(source, entry.offset, entry.size),
  };
}

interface DirRecord {
  name: string;
  isDirectory: boolean;
  offset: number;
  size: number;
}

function readRecord(r: BinaryReader): DirRecord | undefined {
  if (r.remaining < 1) return undefined;
  const start = r.pos;
  const length = r.u8();
  if (length === 0) return undefined;
  r.skip(1); // extended attribute record length
  const extent = r.u32(); // little-endian half of the both-endian field
  r.skip(4);
  const size = r.u32();
  r.skip(4);
  r.skip(7); // recording date
  const flags = r.u8();
  r.skip(2 + 4); // interleave unit/gap, volume sequence number
  const nameLength = r.u8();
  const name = r.fixedString(nameLength);
  r.pos = start + length;
  return { name, isDirectory: (flags & 2) !== 0, offset: extent * SECTOR, size };
}
