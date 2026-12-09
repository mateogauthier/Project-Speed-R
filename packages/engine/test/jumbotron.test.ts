// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { describe, expect, it } from "vitest";
import { isJumbotronTexture, jumbotronRect } from "../src/index.ts";

describe("isJumbotronTexture", () => {
  it("matches the file name without folders or extension, in any case", () => {
    expect(isJumbotronTexture("JUMBOTRN.png")).toBe(true);
    expect(isJumbotronTexture("textures\\jumbotrn.tga")).toBe(true);
    expect(isJumbotronTexture("tracks/t04/Jumbotrn")).toBe(true);
    expect(isJumbotronTexture("jumbotrn2.png")).toBe(false);
    expect(isJumbotronTexture("T04TAD10.png")).toBe(false);
  });
});

describe("jumbotronRect", () => {
  const half = { width: 256, height: 128 };

  it("copies twice the half size from the chosen place", () => {
    expect(jumbotronRect(10, 20, 640, 448, half)).toEqual({
      x: 10,
      y: 20,
      width: 512,
      height: 256,
    });
  });

  it("keeps the rectangle inside the screen", () => {
    expect(jumbotronRect(600, 400, 640, 448, half)).toEqual({
      x: 128,
      y: 192,
      width: 512,
      height: 256,
    });
    // An odd screen height loses its last line first.
    expect(jumbotronRect(0, 400, 640, 449, half).y).toBe(192);
  });
});
