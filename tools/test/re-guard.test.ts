// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

// The snippets below are invented for the test; they are not taken from any game.

import { describe, expect, it } from "vitest";
import { checkPath, checkText } from "../re-guard.ts";

describe("checkPath", () => {
  it("blocks game data, Ghidra projects and the workspace", () => {
    for (const path of [
      "dumps/game.iso",
      "dumps/game.rvz",
      "assets/car.nif",
      "re-workspace/notes.md",
      "tools/re-workspace/x.json",
      "extracted/assets/manifest.json",
      "SpeedRacer.gpr",
      "SpeedRacer.rep/project.prp",
    ]) {
      expect(checkPath(path), path).not.toEqual([]);
    }
  });

  it("allows source, docs and the dumps notice", () => {
    for (const path of [
      "packages/game/src/vehicle.ts",
      "docs/executable/camera.md",
      "dumps/warning.md",
    ]) {
      expect(checkPath(path), path).toEqual([]);
    }
  });
});

describe("checkText", () => {
  it("rejects decompiler placeholder names", () => {
    const snippet = [
      "void FUN_00100000(int param_1)",
      "{",
      "  undefined4 uVar1;",
      "  uVar1 = CONCAT44(local_10, 3);",
      "}",
    ].join("\n");
    const reasons = checkText("packages/game/src/x.ts", snippet).map((f) => f.reason);
    expect(reasons).toEqual([
      'decompiler name "param_1"',
      'decompiler name "undefined4"',
      'decompiler name "uVar1"', // the first name on each line is reported
    ]);
  });

  it("rejects decompiler pointer arithmetic", () => {
    const findings = checkText("docs/x.md", "speed = *(float *)(car + 0x40);");
    expect(findings.map((f) => f.reason)).toEqual(["decompiler pointer cast"]);
  });

  it("rejects a disassembly listing but tolerates a stray mention", () => {
    const one = "The function starts with addiu sp, sp, -0x30 like most.";
    expect(checkText("docs/x.md", one)).toEqual([]);
    const listing = ["addiu sp,sp,-0x30", "sw ra,0x20(sp)", "jal 0x00100000", "lw a0,0x4(s0)"].join(
      "\n",
    );
    expect(checkText("docs/x.md", listing).length).toBe(3);
  });

  it("accepts our own prose and code, including cited addresses and JavaScript undefined", () => {
    const prose = [
      "`FUN_00100000` reads `camera_lag` and eases the camera towards the target.",
      "const target: Vector3 | undefined = undefined;",
      "const localOffset = 4; // a local_ prefix alone is not a decompiler name",
    ].join("\n");
    expect(checkText("docs/executable/camera.md", prose)).toEqual([]);
  });

  it("skips binary files and the guard's own files", () => {
    expect(checkText("a.bin", "param_1\0")).toEqual([]);
    expect(checkText("tools/test/re-guard.test.ts", "param_1")).toEqual([]);
  });
});
