// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { fevEvents, parseFev, parseFsb } from "../src/index.ts";
import { Bytes, REPO_ROOT } from "./helpers.ts";

const SOUNDS = resolve(REPO_ROOT, "extracted/ps2-raw/DATA/PS2_PS2/SOUNDS");
const hasSounds = existsSync(resolve(SOUNDS, "SRAUDIO.FEV"));

const str = (b: Bytes, s: string) =>
  b
    .u32(s.length + 1)
    .str(s)
    .u8(0);

/** An event's 128-byte header: volume, the 3D distances, fades. */
function header(b: Bytes, volume: number, fadeIn: number, fadeOut: number) {
  const h = new Uint8Array(0x80);
  const v = new DataView(h.buffer);
  v.setFloat32(0x00, volume, true);
  v.setUint32(0x14, 1, true);
  v.setUint32(0x18, 0x180010, true);
  v.setFloat32(0x1c, 10, true);
  v.setFloat32(0x20, 7000, true);
  v.setUint32(0x68, fadeIn, true);
  v.setUint32(0x6c, fadeOut, true);
  b.bytes(h);
}

/** A small file: one bank, two categories, a group with a simple and a complex event, two sounds. */
function sample(): Uint8Array {
  const b = new Bytes().str("FEV1").u32(0x350000).u32(0).u32(0);
  str(b, "Proj");
  b.u32(1).u32(0x200).u32(4);
  str(b, "game");
  // Categories: master > effects.
  str(b, "master");
  b.f32(1).f32(0).u32(0).u32(0).u32(1);
  str(b, "effects");
  b.f32(0.5).f32(0).u32(0).u32(0).u32(0);
  // One group, no subgroups, two events.
  b.u32(1);
  str(b, "Game");
  b.u32(0).u32(0).u32(2);
  // Simple event playing sound 1.
  b.u32(0x10);
  str(b, "Bell");
  header(b, 0.75, 0, 0);
  const tail = new Uint8Array(62);
  new DataView(tail.buffer).setUint32(4, 1, true);
  b.bytes(tail).u32(1);
  str(b, "effects");
  // Complex event: one layer on parameter 0, one sound instance, one envelope; one parameter.
  b.u32(0x08);
  str(b, "Engine");
  header(b, 0.3, 100, 250);
  b.u32(1).u16(0).u16(0xffff).u16(0).u16(1).u16(1);
  b.u16(0)
    .f32(0.25)
    .f32(0.5)
    .i32(0)
    .i32(0)
    .i32(-1)
    .i32(1)
    .f32(0.5)
    .f32(0)
    .f32(0)
    .f32(1)
    .f32(0.1)
    .f32(0.2)
    .u32(5)
    .u32(5);
  b.i32(-1).u32(0).u32(0).u32(12).u32(2).f32(0).f32(0.5).u32(1).f32(1).f32(1).u32(1).u32(0).u32(0);
  b.u32(1);
  str(b, "rpm");
  b.f32(0).f32(0).f32(1).u32(3).f32(0).u32(1).u32(0);
  b.u32(1);
  str(b, "Theme");
  b.u32(0).i32(1);
  b.u32(1);
  str(b, "effects");
  // One template, two sound definitions (a sample and a programmer sound), no reverbs.
  b.u32(1).bytes(new Uint8Array(60));
  b.u32(2);
  str(b, "loop");
  b.u32(0).u32(1).u32(0).u32(100);
  str(b, "C:\\work\\loop.wav");
  str(b, "game");
  b.u32(3).u32(1500);
  str(b, "speech");
  b.u32(0).u32(1).u32(3).u32(100);
  b.u32(0);
  b.u32(8).str("comp");
  return b.build();
}

describe("parseFev", () => {
  const f = parseFev(sample());
  const [simple, complex] = fevEvents(f);

  it("reads the banks, the category tree and the event paths", () => {
    expect(f.project).toBe("Proj");
    expect(f.banks).toEqual([{ name: "game", mode: 0x200, streamed: false, maxStreams: 4 }]);
    expect(f.category.children[0]).toMatchObject({ name: "effects", volume: 0.5 });
    expect([simple!.path, complex!.path]).toEqual(["Game/Bell", "Game/Engine"]);
  });

  it("reads a simple event's settings and sound", () => {
    expect(simple).toMatchObject({
      kind: "simple",
      volume: 0.75,
      soundDef: 1,
      category: "effects",
      minDistance: 10,
      maxDistance: 7000,
    });
  });

  it("reads a complex event's layers, envelopes, parameters and properties", () => {
    expect(complex).toMatchObject({
      kind: "complex",
      fadeIn: 100,
      fadeOut: 250,
      properties: { Theme: 1 },
    });
    const layer = complex!.layers[0]!;
    expect(layer.parameter).toBe(0);
    expect(layer.sounds[0]).toMatchObject({
      soundDef: 0,
      start: 0.25,
      length: 0.5,
      loopCount: -1,
      autopitch: true,
    });
    expect(layer.envelopes[0]).toEqual({
      kind: 12,
      points: [
        { x: 0, value: 0.5, curve: 1 },
        { x: 1, value: 1, curve: 1 },
      ],
    });
    expect(complex!.parameters[0]).toMatchObject({ name: "rpm", min: 0, max: 1, envelopes: 1 });
  });

  it("reads sound definitions with sample and programmer waves, then the music chunk", () => {
    expect(f.soundDefs[0]!.waves[0]).toEqual({
      kind: "sample",
      weight: 100,
      file: "C:\\work\\loop.wav",
      bank: "game",
      index: 3,
      lengthMs: 1500,
    });
    expect(f.soundDefs[1]!.waves[0]).toEqual({ kind: "programmer", weight: 100 });
    expect(new TextDecoder().decode(f.music.subarray(4))).toBe("comp");
  });

  it("rejects other and truncated files", () => {
    expect(() => parseFev(new Uint8Array(16))).toThrow(/FEV1/);
    expect(() => parseFev(sample().subarray(0, 200))).toThrow(/FEV/);
  });
});

describe.skipIf(!hasSounds)("SRAUDIO.FEV (game data)", () => {
  // Read in beforeAll: a skipped describe still runs its body to collect the tests.
  let f: ReturnType<typeof parseFev>;
  let events: ReturnType<typeof fevEvents>;
  let banks: Map<string, ReturnType<typeof parseFsb>["samples"]>;
  beforeAll(() => {
    f = parseFev(new Uint8Array(readFileSync(resolve(SOUNDS, "SRAUDIO.FEV"))));
    events = fevEvents(f);
    banks = new Map(
      [
        ["game", "GAME"],
        ["menu", "MENU"],
        ["music", "MUSIC"],
        ["menu_mus", "MENU_MUS"],
      ].map(([n, file]) => [
        n!,
        parseFsb(new Uint8Array(readFileSync(resolve(SOUNDS, `${file}.FSB`)))).samples,
      ]),
    );
  });

  it("parses the whole file", () => {
    expect(events.length).toBe(85);
    expect(f.soundDefs.length).toBe(112);
    expect(f.reverbs.map((r) => r.name)).toEqual(["Tunnel Reverb", "scarycave", "waterroom"]);
    expect(f.music.length).toBe(8);
  });

  it("points every sound the events play at the FSB sample of the same name", () => {
    const used = new Set(
      events.flatMap((e) =>
        e.kind === "simple"
          ? [e.soundDef!]
          : e.layers.flatMap((l) => l.sounds.map((s) => s.soundDef)),
      ),
    );
    let checked = 0;
    for (const i of used) {
      for (const w of f.soundDefs[i]!.waves) {
        if (w.kind !== "sample") continue;
        const sample = banks.get(w.bank)?.[w.index];
        const base = w.file.split(/[\\/]/).pop()!;
        expect(sample?.name, `${f.soundDefs[i]!.name}: ${w.bank} ${w.index}`).toBe(
          base.slice(0, sample!.name.length),
        );
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(60);
  });

  it("drives the engine's layers with rpm", () => {
    const engine = events.find((e) => e.path === "SR/Sounds/Game/Car_Engine_002")!;
    expect(engine.parameters.map((p) => p.name)).toEqual(["rpm", "load"]);
    expect(engine.layers.length).toBe(4);
    expect(engine.layers.every((l) => l.parameter === 0)).toBe(true);
  });
});
