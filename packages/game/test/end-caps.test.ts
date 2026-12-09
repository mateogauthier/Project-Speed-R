// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { layoutPath, sampleSpline, type TrackLayout, type TrackProfile } from "@speed-r/formats";
import { capMatrix, endCaps, endCapsFor } from "../src/index.ts";

const key = (t: number, roof: string | null = null, branch = 0) => ({
  branch,
  t,
  profile: "P",
  roof,
  roll: 0,
  frame: null,
});
const piece = (name: string, type: string, extra: { jump?: boolean; roofs?: number[] } = {}) => ({
  name,
  type,
  jump: extra.jump ?? false,
  profiles: [key(0), ...(extra.roofs ?? []).map((t) => key(t, "R")), key(1)],
});
const short = (caps: ReturnType<typeof endCapsFor>) =>
  caps.map((c) => `${c.kind} ${c.piece} ${c.branch}@${c.t}${c.turned ? " turned" : ""}`);

describe("endCapsFor", () => {
  it("caps a jump's two ends", () => {
    expect(short(endCapsFor([piece("j", "none", { jump: true })], new Map()))).toEqual([
      "end j 0@0",
      "end j 0@1 turned",
    ]);
  });

  it("caps every end of an unused split or join", () => {
    const pieces = [piece("s", "split"), piece("j", "join")];
    expect(short(endCapsFor(pieces, new Map()))).toEqual([
      "end s 0@1 turned",
      "end s 0@0",
      "end s 1@1 turned",
      "end j 0@1 turned",
      "end j 0@0",
      "end j 1@0",
    ]);
  });

  it("caps the free end of the branch the layout doesn't drive", () => {
    const pieces = [piece("s", "split"), piece("j", "join"), piece("both", "split")];
    const used = new Map([
      ["s", new Set([0])],
      ["j", new Set([1])],
      ["both", new Set([0, 1])],
    ]);
    expect(short(endCapsFor(pieces, used))).toEqual(["end s 1@1 turned", "end j 0@0"]);
  });

  it("caps a tunnel's mouths inside a plain piece only", () => {
    const pieces = [
      piece("mid", "none", { roofs: [0.2, 0.6] }),
      piece("fromStart", "none", { roofs: [0, 0.5] }),
      piece("toEnd", "none", { roofs: [0.4, 1] }),
      piece("plain", "none"),
    ];
    pieces[1]!.profiles[0] = key(0, "R");
    pieces[2]!.profiles[pieces[2]!.profiles.length - 1] = key(1, "R");
    expect(short(endCapsFor(pieces, new Map()))).toEqual([
      "tunnel mid 0@0.2 turned",
      "tunnel mid 0@0.6",
      "tunnel fromStart 0@0.5",
      "tunnel toEnd 0@0.4 turned",
    ]);
  });
});

const ASSETS = resolve(import.meta.dirname, "../../../extracted/assets");

describe.skipIf(!existsSync(resolve(ASSETS, "game/profiles.json")))(
  "end caps on the PS2 data",
  () => {
    it("never caps the road a layout drives", () => {
      const profiles: Record<string, TrackProfile> = JSON.parse(
        readFileSync(resolve(ASSETS, "game/profiles.json"), "utf8"),
      );
      for (const t of ["t01", "t02", "t03", "t04", "t05", "t06"]) {
        const track: TrackLayout = JSON.parse(
          readFileSync(resolve(ASSETS, `tracks/${t}/layout.json`), "utf8"),
        );
        for (const variant of ["short", "medium", "long"]) {
          const line = layoutPath(track, variant).steps.flatMap((s) =>
            sampleSpline(track.pieces.find((p) => p.name === s.piece)!.splines[s.spline]!, 100),
          );
          for (const cap of endCaps(track, variant)) {
            const p = track.pieces.find((q) => q.name === cap.piece)!;
            const m = capMatrix(p, cap, profiles);
            expect(m, `${t} ${variant} ${cap.piece}`).not.toBeNull();
            // Jump caps close the road at the gap, on the line; the others close unused branches.
            if (cap.kind !== "end" || p.jump) continue;
            const nearest = Math.min(
              ...line.map((q) => Math.hypot(q[0] - m![12]!, q[1] - m![13]!, q[2] - m![14]!)),
            );
            expect(nearest, `${t} ${variant} ${cap.piece} branch ${cap.branch}`).toBeGreaterThan(8);
          }
        }
      }
    });
  },
);
