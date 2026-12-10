// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { speechKey, speechSamples } from "../src/index.ts";

describe("speech", () => {
  it("matches a line's text to its recording", () => {
    expect(speechKey("SP_OTSPLAY_03")).toBe("spotsplay3");
    expect(speechKey("SPOTsPlay3.wav")).toBe("spotsplay3");
    expect(speechKey("RX_CARFUWIN_10")).toBe(speechKey("RXCarFuWin10.wav"));
    const samples = speechSamples([
      { name: "SPOTsPlay3.wav", path: "sounds/speech/SPOTsPlay3.opus" },
      { name: "SPOTbyPlay1.wav", path: "sounds/speech/SPOTbyPlay1.opus" },
    ]);
    expect(samples.get(speechKey("SP_OTSPLAY_03"))).toBe("sounds/speech/SPOTsPlay3.opus");
    expect(samples.get(speechKey("SP_OTBYPLAY_01"))).toBe("sounds/speech/SPOTbyPlay1.opus");
  });
});
