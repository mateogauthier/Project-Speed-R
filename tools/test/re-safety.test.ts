// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

// The loop obeys a machine-wide thermal guard's level file. Synthetic files only.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { guardLevel, guardStatePath } from "../re/safety.ts";

describe("thermal guard level", () => {
  const dir = mkdtempSync(join(tmpdir(), "re-guard-"));
  const file = join(dir, "level");

  it("reads ok, pause and stop, and the extra words a local config maps", () => {
    const words = { hot: "pause", "too-hot": "stop" } as const;
    for (const [text, level] of [
      ["ok\n", "ok"],
      ["PAUSE", "pause"],
      ["stop", "stop"],
      ["hot", "pause"],
      ["too-hot", "stop"],
      ["", "ok"],
    ] as const) {
      writeFileSync(file, text);
      expect(guardLevel(file, words), JSON.stringify(text)).toBe(level);
    }
  });

  it("treats a missing guard as ok", () => {
    expect(guardLevel(null)).toBe("ok");
    expect(guardLevel(join(dir, "missing"))).toBe("ok");
  });

  it("takes the path from RE_THERMAL_STATE first", () => {
    const before = process.env.RE_THERMAL_STATE;
    process.env.RE_THERMAL_STATE = file;
    try {
      expect(guardStatePath()).toBe(file);
    } finally {
      if (before === undefined) delete process.env.RE_THERMAL_STATE;
      else process.env.RE_THERMAL_STATE = before;
    }
  });
});
