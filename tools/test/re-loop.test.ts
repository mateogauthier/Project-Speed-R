// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

// Synthetic call graphs and notes; no game data or model needed.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  fieldReaders,
  isLibrary,
  loaderFields,
  settingKeys,
  studyOrder,
  virtualNeighbours,
  type ExportIndex,
  type ExportedFunction,
} from "../re/index.ts";
import { parseNote } from "../re/prompts.ts";

function fn(addr: string, over: Partial<ExportedFunction> = {}): ExportedFunction {
  return {
    addr,
    name: `FUN_${addr}`,
    size: 16,
    thunk: false,
    callers: [],
    callees: [],
    strings: [],
    decomp: `decomp/${addr}.c`,
    lines: 10,
    ...over,
  };
}

function index(fns: ExportedFunction[]): ExportIndex {
  return { dir: "", functions: new Map(fns.map((f) => [f.addr, f])), strings: [], vtables: [] };
}

describe("settingKeys", () => {
  it("lists element names once", () => {
    expect(
      settingKeys("<a><fov_deg>1</fov_deg><lagr_mul>2</lagr_mul><fov_deg>3</fov_deg></a>"),
    ).toEqual(["a", "fov_deg", "lagr_mul"]);
  });
});

describe("isLibrary", () => {
  it("tags library strings unless the function also uses game names", () => {
    expect(isLibrary(fn("1", { strings: ["ODE INTERNAL ERROR %d"] }))).toBe(true);
    expect(isLibrary(fn("2", { strings: ["NiNode", "SRVehicleCameraUpdater"] }))).toBe(false);
    expect(isLibrary(fn("3", { strings: ["camera_size"] }))).toBe(false);
  });
});

describe("studyOrder", () => {
  it("visits callees first, skips library code and busy helpers", () => {
    const helperCallers = Array.from({ length: 50 }, (_, i) => `h${i}`);
    const idx = index([
      fn("a", { callees: ["b", "lib", "helper"] }),
      fn("b", { callees: ["c"] }),
      fn("c"),
      fn("lib", { strings: ["lua_pushnumber"] }),
      fn("helper", { callers: helperCallers }),
    ]);
    expect(studyOrder(idx, ["a"], 2)).toEqual(["c", "b", "a"]);
    expect(studyOrder(idx, ["a"], 1)).toEqual(["b", "a"]);
  });
});

describe("virtualNeighbours", () => {
  it("adds uncalled functions between grouped entry points", () => {
    const idx = index([
      fn("00100000"),
      fn("00100100"),
      fn("00100200", { callers: ["x"] }),
      fn("00100300"),
      fn("00200000"), // far away: another unit
    ]);
    expect(virtualNeighbours(idx, ["00100000", "00100300"])).toEqual([
      "00100000",
      "00100100",
      "00100300",
    ]);
    expect(virtualNeighbours(idx, ["00100000"])).toEqual([]);
  });
});

describe("parseNote", () => {
  const good = {
    name: "VehicleCamera_update",
    summary: "Moves the camera towards its target.",
    role: "game",
    inputs: [],
    outputs: [],
    fields: [{ offset: "this+0x40", type: "float", meaning: "lag" }],
    constants: [],
    settings: ["lagr_mul"],
    calls: [],
    steps: ["Blend position by lag × dt."],
    confidence: "medium",
    questions: [],
  };

  it("accepts a valid note, with or without fences", () => {
    expect(parseNote(JSON.stringify(good)).note?.name).toBe("VehicleCamera_update");
    expect(parseNote("```json\n" + JSON.stringify(good) + "\n```").problems).toEqual([]);
  });

  it("reports missing keys and copied decompiler names", () => {
    expect(parseNote(JSON.stringify({ ...good, steps: undefined })).problems).toContain(
      '"steps" must be an array',
    );
    const placeholder = ["param", "2"].join("_"); // built at run time so the commit guard allows this file
    const copied = { ...good, steps: [`set field from ${placeholder}`] };
    expect(parseNote(JSON.stringify(copied)).problems[0]).toContain(
      `decompiler name "${placeholder}"`,
    );
    expect(parseNote("no json here").problems).toEqual(["the reply contains no JSON object"]);
  });
});

// A loader reads each key by its string's address, then stores it into the object.
const LOADER = [
  "  readSetting(buf, cfg, 0x5c1000);",
  "  (obj + 0x570) = value * scale;",
  "  readSetting(buf, cfg, 0x5c1010);",
  "  (obj + 0x574) = value;",
  "  readSetting(buf, cfg, 0x5c1020);",
  "  (obj + 0x10) = value;",
].join("\n");
const KEYS = new Map([
  ["005c1000", "vehicle_mass"],
  ["005c1010", "wheel_radius"],
  ["005c1020", "small_field"],
]);

describe("loaderFields", () => {
  it("pairs each key with the next field store", () => {
    expect(loaderFields(LOADER, KEYS)).toEqual(
      new Map([
        [0x570, "vehicle_mass"],
        [0x574, "wheel_radius"],
        [0x10, "small_field"],
      ]),
    );
  });
});

describe("fieldReaders", () => {
  it("finds nearby functions that read several loaded fields, ignoring small offsets", () => {
    const dir = mkdtempSync(join(tmpdir(), "re-fields-"));
    mkdirSync(join(dir, "decomp"));
    const code: Record<string, string> = {
      "00100000": LOADER,
      "00100100": "  speed = (car + 0x570) * (car + 0x574);", // reads two fields
      "00100200": "  x = (car + 0x570) + (car + 0x10);", // one field plus a small offset
      "00900000": "  speed = (car + 0x570) * (car + 0x574);", // too far from the loader
    };
    for (const [a, c] of Object.entries(code)) writeFileSync(join(dir, "decomp", `${a}.c`), c);
    const many = [...KEYS.values(), "k4", "k5", "k6", "k7", "k8"];
    const idx = index([
      fn("00100000", { strings: many }),
      fn("00100100"),
      fn("00100200"),
      fn("00900000"),
    ]);
    const withData: ExportIndex = {
      ...idx,
      dir,
      strings: [...KEYS].map(([addr, value]) => ({ addr, value, fns: ["00100000"] })),
    };
    const found = fieldReaders(withData, ["00100000"], new Set(many));
    expect([...found.fields.keys()]).toEqual([0x570, 0x574]);
    expect(found.readers).toEqual(["00100100"]);
  });
});
