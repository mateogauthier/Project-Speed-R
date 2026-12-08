// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/**
 * A track's list of environment physics files (`tracks/tNN/physics_resources.xml`): each entry
 * names one file of `tracks/tNN/physics/`. The name decides how the original treats the file's
 * shapes (see docs/formats/physics.md).
 */
export interface PhysicsResource {
  /** Resource name, e.g. `WATER`, `CONCRETE`, `NOHURT` or `environment_physics3`. */
  name: string;
  /** Path of the physics file as written in the list (its case may differ from the disc's). */
  path: string;
}

const ENTRY = /<SREnvPhysicsObjectResource>([\s\S]*?)<\/SREnvPhysicsObjectResource>/g;
const field = (body: string, tag: string) =>
  new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`).exec(body)?.[1];

/** Parses `physics_resources.xml`: its environment physics entries, in file order. */
export function parsePhysicsResources(xml: string): PhysicsResource[] {
  const resources: PhysicsResource[] = [];
  for (const entry of xml.replace(/<!--[\s\S]*?-->/g, "").matchAll(ENTRY)) {
    const name = field(entry[1]!, "name");
    const path = field(entry[1]!, "path");
    if (name !== undefined && path !== undefined) resources.push({ name, path });
  }
  return resources;
}

/**
 * The key that matches a physics file across the list, the disc and the extracted assets: its
 * file name, lower case, without folders or extensions (`t03_phx_splash`).
 */
export function physicsFileKey(path: string): string {
  const file = path.slice(path.replace(/\\/g, "/").lastIndexOf("/") + 1).toLowerCase();
  return file.replace(/\.physics\.json$|\.xds$/, "");
}
