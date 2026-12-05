// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpAssetSource } from "../src/index.ts";

afterEach(() => vi.unstubAllGlobals());

describe("HttpAssetSource", () => {
  it("fetches the manifest once and assets by encoded path", async () => {
    const urls: string[] = [];
    vi.stubGlobal("fetch", async (url: URL) => {
      urls.push(url.toString());
      const body = url.pathname.endsWith("manifest.json") ? '{"entries":[]}' : "bytes";
      return new Response(body);
    });
    const source = new HttpAssetSource("http://server.test/assets");
    await source.manifest();
    await source.manifest();
    const data = await source.read("tracks/t01/a model.glb");
    expect(new TextDecoder().decode(data)).toBe("bytes");
    expect(urls).toEqual([
      "http://server.test/assets/manifest.json",
      "http://server.test/assets/tracks/t01/a%20model.glb",
    ]);
  });

  it("reports HTTP errors with the asset path", async () => {
    vi.stubGlobal("fetch", async () => new Response("", { status: 404, statusText: "Not Found" }));
    await expect(new HttpAssetSource("http://server.test/").read("x.glb")).rejects.toThrow(
      "404 Not Found: x.glb",
    );
  });
});
