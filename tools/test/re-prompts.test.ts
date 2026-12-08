// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

// What the annotate prompt tells the model about how a function was reached.

import { describe, expect, it } from "vitest";
import { annotatePrompt } from "../re/prompts.ts";

const base = {
  addr: "00400000",
  name: "f",
  subsystem: "Race rules",
  strings: [],
  callers: [],
  callees: [],
  code: "void f(void) {}",
};

describe("annotatePrompt", () => {
  it("warns the model off the subsystem's name for a function nothing ties to it", () => {
    const p = annotatePrompt({ ...base, linked: false });
    expect(p).toContain("Nothing ties this function to the Race rules subsystem");
    expect(p).toContain("generic helper");
  });

  it("says nothing of the kind for a linked function", () => {
    expect(annotatePrompt({ ...base, linked: true })).not.toContain("Nothing ties");
    expect(annotatePrompt(base)).not.toContain("Nothing ties");
  });

  it("lists the virtual-method tables as facts", () => {
    const p = annotatePrompt({ ...base, vtables: ["- slot 2 of table 0x005ea2e0"] });
    expect(p).toContain("Virtual-method tables");
    expect(p).toContain("slot 2 of table 0x005ea2e0");
  });
});
