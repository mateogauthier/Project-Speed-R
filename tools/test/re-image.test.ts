// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { ElfImage, referencedText } from "../re/image.ts";
import type { ExportedFunction, ExportIndex } from "../re/index.ts";

/** A minimal little-endian ELF with one loaded segment holding `data` at `vaddr`. */
function elf(vaddr: number, data: Uint8Array): Uint8Array {
  const phoff = 52;
  const offset = phoff + 32;
  const bytes = new Uint8Array(offset + data.length);
  const view = new DataView(bytes.buffer);
  bytes.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
  view.setUint32(0x1c, phoff, true);
  view.setUint16(0x2a, 32, true); // program header size
  view.setUint16(0x2c, 1, true); // one program header
  view.setUint32(phoff, 1, true); // PT_LOAD
  view.setUint32(phoff + 4, offset, true);
  view.setUint32(phoff + 8, vaddr, true);
  view.setUint32(phoff + 16, data.length, true);
  bytes.set(data, offset);
  return bytes;
}

// At 0x00500000: "haze\0", padding, then at 0x00500008 a word pointing back at the string.
const data = new Uint8Array(16);
data.set(new TextEncoder().encode("haze"));
new DataView(data.buffer).setUint32(8, 0x00500000, true);
const image = new ElfImage(elf(0x00500000, data));

describe("ElfImage", () => {
  it("reads text and words by virtual address", () => {
    expect(image.text(0x00500000)).toBe("haze");
    expect(image.text(0x00500001)).toBe("aze");
    expect(image.word(0x00500008)).toBe(0x00500000);
  });

  it("rejects short text, binary data and addresses outside the file", () => {
    expect(image.text(0x00500002)).toBeNull(); // "ze": shorter than 3
    expect(image.text(0x00500008)).toBeNull(); // a pointer, not text
    expect(image.text(0x00600000)).toBeNull();
    expect(image.word(0x00600000)).toBeNull();
  });
});

describe("referencedText", () => {
  const index = { dir: "", functions: new Map(), strings: [], vtables: [] } as ExportIndex;
  const f = { addr: "00400000", strings: [], callees: [] } as unknown as ExportedFunction;

  it("names the strings behind immediates, labels, pointers and string globals", () => {
    const code = "a(0x500000); b(DAT_00500008); c(DAT_005ed8d4);";
    const globals = new Map([[0x005ed8d4, "Layer"]]);
    expect(referencedText(index, f, code, image, globals)).toEqual([
      '0x00500000 holds the string "haze"',
      '0x00500008 holds a pointer to the string "haze"',
      '0x005ed8d4 is a global the startup code sets to the string "Layer"',
    ]);
  });

  it("leaves out strings the export already lists", () => {
    const listed = { ...f, strings: ["haze"] } as ExportedFunction;
    expect(referencedText(index, listed, "a(0x500000);", image, new Map())).toEqual([]);
  });
});
