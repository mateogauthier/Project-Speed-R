// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  decodeTrackRegistry,
  decodeVehicleRegistry,
  guessFields,
  parseXds,
  type XdsMember,
} from "../src/index.ts";
import { Bytes, hasPs2Data, PS2_DATA } from "./helpers.ts";

/** Builds an XDS file: fixed header, then the given section bytes. */
function xds(body: Bytes): Uint8Array {
  const payload = body.u8(0, 0).build();
  return new Bytes()
    .str("XDS!0303l")
    .u8(4, 1, 0)
    .u32(0x12345678)
    .u16(2)
    .u16(10)
    .u8(9)
    .str("MabStream")
    .u8(0, 1)
    .u32(payload.length)
    .bytes(payload)
    .build();
}

const str = (b: Bytes, s: string) => b.u16(0x1b).u16(2).u16(s.length).str(s);

describe("XDS structure", () => {
  it("parses a root array stored as raws first, then tails (track registry layout)", () => {
    const body = new Bytes().u8(6, 1).u16(2);
    body.u32(0x340000).u32(0x340010).u32(0x340020).u32(0x340030); // 2 × {name ptr, id ptr}
    for (const [name, id] of [
      ["Alpha", "T01"],
      ["Beta", "T02"],
    ]) {
      str(str(body.u16(9), name!), id!).u16(0x1c);
    }
    const file = parseXds(xds(body));
    expect(file.header).toMatchObject({ version: "0303", littleEndian: true, format: "MabStream" });
    expect(file.sections[0]!.objectSize).toBe(8);
    expect(decodeTrackRegistry(file)).toEqual([
      { name: "Alpha", id: "T01" },
      { name: "Beta", id: "T02" },
    ]);
  });

  it("infers nested element sizes, including odd ones, from count/pointer pairs", () => {
    // Root: {u32 count = 3, ptr}, tail: one array of 3 elements of 5 bytes (no tails).
    const body = new Bytes().u8(12, 1).u16(1).u32(3).u32(0x350000);
    body.u16(9).u16(0x1a).u16(2).u16(3);
    for (let i = 0; i < 3; i++) body.u8(1, 2, 3, 4, i).u16(0);
    body.u16(0x1c);
    const file = parseXds(xds(body));
    const root = file.sections[0]!.objects[0]!;
    const list = root.members[0] as Extract<XdsMember, { kind: "array" }>;
    expect(list.elementSize).toBe(5);
    expect(list.elements.map((e) => e.raw[4])).toEqual([0, 1, 2]);
  });

  it("rejects files that are not XDS", () => {
    expect(() => parseXds(new Uint8Array(64))).toThrow(/not an XDS/);
  });
});

describe("guessFields", () => {
  it("separates text, pointers, zeros, ints and floats", () => {
    const raw = new Bytes().str("abc").u8(0).u32(0x34c060).u32(0).u32(0).u32(29).f32(1.5).build();
    expect(guessFields(raw, true).map((f) => f.type)).toEqual([
      "text",
      "pointer",
      "zero",
      "int",
      "float",
    ]);
  });
});

function* xdsFiles(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* xdsFiles(path);
    else if (name.endsWith(".xds")) yield path;
  }
}

describe.skipIf(!hasPs2Data)("XDS (PS2 game data)", () => {
  it("parses every XDS file completely", () => {
    const failures: string[] = [];
    let files = 0;
    for (const path of xdsFiles(PS2_DATA)) {
      files++;
      try {
        parseXds(readFileSync(path));
      } catch (err) {
        failures.push(`${path}: ${(err as Error).message}`);
      }
    }
    expect(files).toBe(276);
    expect(failures).toEqual([]);
  });

  it("decodes the track and vehicle registries", () => {
    const tracks = decodeTrackRegistry(
      parseXds(readFileSync(`${PS2_DATA}/game/track_registry.xds`)),
    );
    expect(tracks.map((t) => t.id)).toEqual(["T01", "T02", "T03", "T04", "T05", "T06"]);

    const registry = decodeVehicleRegistry(
      parseXds(readFileSync(`${PS2_DATA}/game/vehicle_registry.xds`)),
    );
    expect(registry.vehicles).toHaveLength(25);
    for (const v of registry.vehicles) {
      expect(v.vehicleModel).toMatch(/^vehicle_/);
      // 32-byte fields are truncated by the game itself when the name is longer.
      expect(v.settingsFile).toMatch(/^vehicle_settings_/);
      expect(v.color.every((c) => c >= 0 && c <= 1)).toBe(true);
    }
  });
});
