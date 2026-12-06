// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync } from "node:fs";
import { resolve } from "node:path";

export const REPO_ROOT = resolve(import.meta.dirname, "../../..");

/** Raw PS2 data unpacked for development (see docs/formats/disc-layout.md). Absent in CI. */
export const PS2_DATA = resolve(REPO_ROOT, "extracted/ps2-raw/zip/ps2_ps2");
export const hasPs2Data = existsSync(PS2_DATA);

/** Raw Wii data unpacked for development (optional upgrade layer). Absent in CI. */
export const WII_DATA = resolve(REPO_ROOT, "extracted/wii-raw/zip/wii_wiics");
export const hasWiiData = existsSync(WII_DATA);

/** Little-endian byte builder for synthetic test files. */
export class Bytes {
  private readonly parts: number[] = [];
  u8(...v: number[]): this {
    this.parts.push(...v.map((x) => x & 0xff));
    return this;
  }
  u16(v: number): this {
    return this.u8(v, v >> 8);
  }
  u32(v: number): this {
    return this.u8(v, v >> 8, v >> 16, v >>> 24);
  }
  i32(v: number): this {
    return this.u32(v >>> 0);
  }
  u32be(v: number): this {
    return this.u8(v >>> 24, v >> 16, v >> 8, v);
  }
  f32(v: number): this {
    const b = new Uint8Array(new Float32Array([v]).buffer);
    return this.u8(...b);
  }
  str(s: string): this {
    return this.u8(...Array.from(s, (c) => c.charCodeAt(0)));
  }
  bytes(b: Uint8Array): this {
    return this.u8(...b);
  }
  get length(): number {
    return this.parts.length;
  }
  build(): Uint8Array {
    return Uint8Array.from(this.parts);
  }
}
