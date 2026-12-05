// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import type { AssetManifest } from "@speed-r/formats";

/**
 * Where the game's extracted assets come from. The game and tools load assets only through this
 * interface, so the source can change (server today, the player's own browser storage if the
 * project ever goes public) without touching the code that uses them.
 */
export interface AssetSource {
  /** The asset manifest written by the extractor. */
  manifest(): Promise<AssetManifest>;
  /** Raw bytes of one asset, by its manifest path. */
  read(path: string): Promise<ArrayBuffer>;
}

/** Loads assets over HTTP from a base URL (e.g. the operator's server). */
export class HttpAssetSource implements AssetSource {
  private manifestPromise: Promise<AssetManifest> | undefined;

  constructor(
    private readonly baseUrl: string,
    private readonly init: RequestInit = {},
  ) {}

  manifest(): Promise<AssetManifest> {
    this.manifestPromise ??= this.fetch("manifest.json").then(
      async (r) => (await r.json()) as AssetManifest,
    );
    return this.manifestPromise;
  }

  async read(path: string): Promise<ArrayBuffer> {
    return (await this.fetch(path)).arrayBuffer();
  }

  private async fetch(path: string): Promise<Response> {
    const url = new URL(path.split("/").map(encodeURIComponent).join("/"), this.base());
    const response = await fetch(url, this.init);
    if (!response.ok) throw new Error(`${response.status} ${response.statusText}: ${path}`);
    return response;
  }

  private base(): URL {
    const base = this.baseUrl.endsWith("/") ? this.baseUrl : `${this.baseUrl}/`;
    return new URL(base, globalThis.location?.href ?? "http://localhost/");
  }
}
