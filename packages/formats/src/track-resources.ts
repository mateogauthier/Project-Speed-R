// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * The models a track's resource list (`tracks/tNN/resources.xml`) names by role: its model
 * entries (`SRGbClumpFileResource`, and the obstacle's `SRGbObstacleClumpFileResource`), each a
 * resource name such as `level_scenery`, `track_endcap` or `track_tunnelcap` and a NIF path.
 */
export function parseModelResources(xml: string): Map<string, string> {
  const out = new Map<string, string>();
  const entry = /<(SRGbClumpFileResource|SRGbObstacleClumpFileResource)>([\s\S]*?)<\/\1>/g;
  const field = (body: string, tag: string) =>
    new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(body)?.[1];
  for (const m of xml.replace(/<!--[\s\S]*?-->/g, "").matchAll(entry)) {
    const name = field(m[2]!, "name");
    const path = field(m[2]!, "path");
    if (name !== undefined && path !== undefined) out.set(name, path.replace(/\\/g, "/"));
  }
  return out;
}

/** The extracted model for a NIF path as the list writes it (any case): lower case, `.glb`. */
export function modelAssetPath(nifPath: string): string {
  return nifPath.toLowerCase().replace(/\.nif$/, ".glb");
}
