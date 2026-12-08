// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Facts the decompiled code of one function doesn't show by itself: the text at the addresses it
 * uses. The model sees `0x5c571b` or `DAT_005ed8d4` where the code reads a string, and can't know
 * which; resolving them from the executable (and from the string globals the startup code sets)
 * gives it the names that carry the meaning. Read only; nothing here is written to the repository.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExportedFunction, ExportIndex } from "./index.ts";

/** The loaded segments of an ELF executable, read by virtual address. */
export class ElfImage {
  private segments: { vaddr: number; offset: number; size: number }[] = [];

  constructor(private bytes: Uint8Array) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const phoff = view.getUint32(0x1c, true);
    const phentsize = view.getUint16(0x2a, true);
    const phnum = view.getUint16(0x2c, true);
    for (let i = 0; i < phnum; i++) {
      const at = phoff + i * phentsize;
      if (view.getUint32(at, true) !== 1) continue; // PT_LOAD
      this.segments.push({
        offset: view.getUint32(at + 4, true),
        vaddr: view.getUint32(at + 8, true),
        size: view.getUint32(at + 16, true), // bytes in the file
      });
    }
  }

  static load(path: string): ElfImage {
    return new ElfImage(readFileSync(path));
  }

  private at(vaddr: number): number | null {
    for (const s of this.segments)
      if (vaddr >= s.vaddr && vaddr < s.vaddr + s.size) return s.offset + vaddr - s.vaddr;
    return null;
  }

  /** The NUL-terminated printable text at `vaddr` (at least `min` characters), or null. */
  text(vaddr: number, min = 3, max = 120): string | null {
    const start = this.at(vaddr);
    if (start === null) return null;
    let end = start;
    while (end < this.bytes.length && end - start < max) {
      const c = this.bytes[end]!;
      if (c === 0) break;
      if (c < 0x20 || c > 0x7e) return null;
      end++;
    }
    if (this.bytes[end] !== 0 || end - start < min) return null;
    return new TextDecoder().decode(this.bytes.subarray(start, end));
  }

  /** The little-endian word at `vaddr`, or null outside the file's data. */
  word(vaddr: number): number | null {
    const at = this.at(vaddr);
    if (at === null || at + 4 > this.bytes.length) return null;
    return new DataView(this.bytes.buffer, this.bytes.byteOffset).getUint32(at, true);
  }
}

const hex = (n: number) => `0x${n.toString(16).padStart(8, "0")}`;

/**
 * Globals the startup code points at a string (it compares or sets them against Ghidra's `s_…`
 * labels), from every decompiled function: global address → the string.
 */
export function stringGlobals(index: ExportIndex, image: ElfImage): Map<number, string> {
  const out = new Map<number, string>();
  const pattern = /DAT_([0-9a-f]{8})\s*(?:!=|==|=)\s*(?:\(char \*\))?s_\w*?_([0-9a-f]{8})\b/g;
  for (const file of readdirSync(join(index.dir, "decomp"))) {
    const code = readFileSync(join(index.dir, "decomp", file), "utf8");
    for (const m of code.matchAll(pattern)) {
      const text = image.text(parseInt(m[2]!, 16), 1);
      if (text) out.set(parseInt(m[1]!, 16), text);
    }
  }
  return out;
}

/**
 * Lines for the prompt: the strings at the addresses `code` uses (immediates, `DAT_` and `s_`
 * labels, words that point at text, string globals), and the string globals its small callees
 * return. Strings the export already lists for the function are left out.
 */
export function referencedText(
  index: ExportIndex,
  f: ExportedFunction,
  code: string,
  image: ElfImage,
  globals: Map<number, string>,
): string[] {
  const known = new Set(f.strings);
  const lines = new Map<number, string>();
  const note = (addr: number, line: string, text: string) => {
    if (!known.has(text) && !lines.has(addr)) lines.set(addr, line);
  };
  const addresses = new Set<number>();
  for (const m of code.matchAll(/\b(?:0x|DAT_|PTR_\w*?_|s_\w*?_)([0-9a-f]{6,8})\b/g)) {
    const a = parseInt(m[1]!, 16);
    if (a >= 0x00100000 && a < 0x02000000) addresses.add(a);
  }
  for (const a of addresses) {
    const global = globals.get(a);
    if (global !== undefined) {
      note(a, `${hex(a)} is a global the startup code sets to the string "${global}"`, global);
      continue;
    }
    const text = image.text(a);
    if (text !== null) {
      note(a, `${hex(a)} holds the string "${text}"`, text);
      continue;
    }
    const target = image.word(a);
    const pointed = target ? image.text(target) : null;
    if (pointed !== null) note(a, `${hex(a)} holds a pointer to the string "${pointed}"`, pointed);
  }
  // Accessors such as `return &DAT_x;`: name the string global they hand out.
  for (const c of f.callees) {
    const callee = index.functions.get(c);
    if (!callee?.decomp || callee.lines > 12) continue;
    const body = readFileSync(join(index.dir, callee.decomp), "utf8");
    const m = /return &DAT_([0-9a-f]{8});/.exec(body);
    const global = m ? globals.get(parseInt(m[1]!, 16)) : undefined;
    if (global !== undefined)
      note(
        parseInt(c, 16),
        `the callee ${c} returns the address of a global the startup code sets to the string "${global}"`,
        global,
      );
  }
  return [...lines.values()];
}
