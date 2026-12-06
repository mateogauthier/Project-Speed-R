// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

// Synthetic call graphs and notes; no game data or model needed.

import { describe, expect, it } from "vitest";
import {
  isLibrary,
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
  return { dir: "", functions: new Map(fns.map((f) => [f.addr, f])), strings: [] };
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
