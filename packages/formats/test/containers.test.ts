// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { crc32, encodePng, memorySource, openIso9660, openZip, inflateRaw } from "../src/index.ts";
import { Bytes } from "./helpers.ts";

async function deflateRaw(data: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>])
    .stream()
    .pipeThrough(new CompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function buildZip(
  files: { name: string; data: Uint8Array; deflate: boolean }[],
): Promise<Uint8Array> {
  const out = new Bytes();
  const central = new Bytes();
  for (const f of files) {
    const body = f.deflate ? await deflateRaw(f.data) : f.data;
    const offset = out.length;
    const header = (b: Bytes) =>
      b
        .u16(20)
        .u16(0)
        .u16(f.deflate ? 8 : 0)
        .u16(0)
        .u16(0)
        .u32(crc32(f.data))
        .u32(body.length)
        .u32(f.data.length)
        .u16(f.name.length)
        .u16(0);
    header(out.u32(0x04034b50)).str(f.name).bytes(body);
    header(central.u32(0x02014b50).u16(20)).u16(0).u16(0).u16(0).u32(0).u32(offset).str(f.name);
  }
  const cd = central.build();
  const cdOffset = out.length;
  return out
    .bytes(cd)
    .u32(0x06054b50)
    .u16(0)
    .u16(0)
    .u16(files.length)
    .u16(files.length)
    .u32(cd.length)
    .u32(cdOffset)
    .u16(0)
    .build();
}

describe("zip", () => {
  it("reads stored and deflated entries", async () => {
    const text = new TextEncoder().encode("hello hello hello hello speed racer");
    const zip = await openZip(
      memorySource(
        await buildZip([
          { name: "dir/stored.txt", data: text, deflate: false },
          { name: "dir/deflated.txt", data: text, deflate: true },
        ]),
      ),
    );
    expect(zip.entries.map((e) => e.path)).toEqual(["dir/stored.txt", "dir/deflated.txt"]);
    for (const e of zip.entries) expect(await zip.read(e)).toEqual(text);
    expect(zip.find("DIR\\Deflated.TXT")?.method).toBe(8);
  });

  it("rejects non-zip data", async () => {
    await expect(openZip(memorySource(new Uint8Array(100)))).rejects.toThrow(/not a zip/);
  });
});

/** Builds a minimal ISO9660 image: root directory with one subdirectory holding one file. */
function buildIso(content: Uint8Array): Uint8Array {
  const SECTOR = 2048;
  const image = new Uint8Array(SECTOR * 24);
  const record = (name: string, extent: number, size: number, dir: boolean) => {
    const b = new Bytes();
    const len = 33 + name.length + ((name.length + 1) % 2);
    b.u8(len, 0)
      .u32(extent)
      .u32be(extent)
      .u32(size)
      .u32be(size)
      .u8(0, 0, 0, 0, 0, 0, 0)
      .u8(dir ? 2 : 0)
      .u8(0, 0)
      .u16(1)
      .u16(1 << 8)
      .u8(name.length)
      .str(name);
    while (b.length < len) b.u8(0);
    return b.build();
  };
  const dir = (records: Uint8Array[]) => {
    const b = new Bytes();
    for (const r of records) b.bytes(r);
    return b.build();
  };
  const pvd = new Bytes().u8(1).str("CD001").u8(1, 0).build();
  image.set(pvd, 16 * SECTOR);
  image.set(new TextEncoder().encode("TESTVOL".padEnd(32)), 16 * SECTOR + 40);
  image.set(record("\0", 18, SECTOR, true), 16 * SECTOR + 156);
  image.set(
    dir([
      record("\0", 18, SECTOR, true),
      record("\x01", 18, SECTOR, true),
      record("DATA", 19, SECTOR, true),
    ]),
    18 * SECTOR,
  );
  image.set(
    dir([
      record("\0", 19, SECTOR, true),
      record("\x01", 18, SECTOR, true),
      record("FILE.BIN;1", 20, content.length, false),
    ]),
    19 * SECTOR,
  );
  image.set(content, 20 * SECTOR);
  return image;
}

describe("iso9660", () => {
  it("walks directories and opens files", async () => {
    const content = new TextEncoder().encode("disc data");
    const iso = await openIso9660(memorySource(buildIso(content)));
    expect(iso.volumeId).toBe("TESTVOL");
    expect(iso.entries.map((e) => e.path)).toEqual(["DATA", "DATA/FILE.BIN"]);
    const file = iso.find("/data/file.bin")!;
    const source = iso.open(file);
    expect(await source.read(0, source.size)).toEqual(content);
  });
});

describe("png", () => {
  it("encodes a decodable image with valid chunk CRCs", async () => {
    const data = Uint8Array.from({ length: 2 * 2 * 4 }, (_, i) => i * 7);
    const png = await encodePng({ width: 2, height: 2, data });
    expect([...png.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
    const view = new DataView(png.buffer);
    let o = 8;
    let idat: Uint8Array | undefined;
    while (o < png.length) {
      const len = view.getUint32(o);
      const type = String.fromCharCode(...png.subarray(o + 4, o + 8));
      expect(view.getUint32(o + 8 + len)).toBe(crc32(png.subarray(o + 4, o + 8 + len)));
      if (type === "IDAT") idat = png.subarray(o + 8, o + 8 + len);
      o += 12 + len;
    }
    // zlib stream: skip the 2-byte header and 4-byte Adler-32 trailer.
    const raw = await inflateRaw(idat!.subarray(2, idat!.length - 4));
    expect([...raw.subarray(1, 9)]).toEqual([...data.subarray(0, 8)]);
    expect([...raw.subarray(10, 18)]).toEqual([...data.subarray(8, 16)]);
  });
});
