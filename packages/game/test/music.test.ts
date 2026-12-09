// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { MusicPlaylist, musicFadeIn } from "../src/index.ts";

/** The disc's `Music` group: seven generic tracks, then the six track themes. */
const TRACKS = [
  ...[1, 2, 3, 4, 5, 6, 7].map((n) => ({ name: `Music_00${n} (generic ${n})`, theme: false })),
  ...["Thunderhead", "Onuris", "Fuji", "Grand Prix", "Aurora", "Skorost"].map((name) => ({
    name,
    theme: true,
  })),
];

const order = (p: MusicPlaylist, n: number) => Array.from({ length: n }, () => p.next()?.name);

describe("MusicPlaylist", () => {
  it("plays a theme's three entries and its own track in turn, wrapping around", () => {
    const p = new MusicPlaylist(TRACKS);
    p.setTheme("Onuris");
    expect(order(p, 5)).toEqual([
      "Music_004 (generic 4)",
      "Music_005 (generic 5)",
      "Music_006 (generic 6)",
      "Onuris",
      "Music_004 (generic 4)",
    ]);
  });

  it("keeps its position when the theme changes", () => {
    const p = new MusicPlaylist(TRACKS);
    expect(order(p, 2)).toEqual(["Music_001 (generic 1)", "Music_002 (generic 2)"]);
    p.setTheme("Grand Prix");
    expect(order(p, 3)).toEqual(["Music_003 (generic 3)", "Music_006 (generic 6)", "Grand Prix"]);
  });

  it("enables entry 0 for an unknown theme, and Skorost's table names entry 7", () => {
    const p = new MusicPlaylist(TRACKS);
    p.setTheme("Nowhere");
    expect(order(p, 2)).toEqual(["Music_001 (generic 1)", "Music_001 (generic 1)"]);
    p.setTheme("Skorost");
    expect(TRACKS.map((_, i) => p.isEnabled(i)).flatMap((on, i) => (on ? [i] : []))).toEqual([
      0, 4, 7, 12,
    ]);
  });

  it("returns nothing without tracks", () => {
    expect(new MusicPlaylist([]).next()).toBeUndefined();
  });
});

describe("musicFadeIn", () => {
  it("is a smoothstep over two seconds", () => {
    expect(musicFadeIn(0)).toBe(0);
    expect(musicFadeIn(1)).toBeCloseTo(0.5);
    expect(musicFadeIn(0.5)).toBeCloseTo(0.15625);
    expect(musicFadeIn(5)).toBe(1);
  });
});
