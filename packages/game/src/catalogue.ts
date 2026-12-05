// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

/**
 * Finds a car's player model among the extracted asset paths.
 *
 * The vehicle registry names models `vehicle_<name>`; the files live in
 * `game/models/vNN_<folder>/vNNg<code>p.glb`, where the folder name starts with `<name>` but can
 * be longer (`taejo` → `v05_taejotogokahn`) and the two- or three-letter code differs per car.
 * The `p` file is the player model; `a` is a lighter variant (presumably for AI cars).
 */
export function findCarModel(paths: Iterable<string>, vehicleModel: string): string | undefined {
  const name = vehicleModel.replace(/^vehicle_/, "").toLowerCase();
  const pattern = /^game\/models\/(v\d+)_([a-z0-9]+)\/(v\d+)g[a-z0-9]+p\.glb$/;
  let best: { path: string; extra: number } | undefined;
  for (const path of paths) {
    const m = pattern.exec(path.toLowerCase());
    if (!m || m[1] !== m[3] || !m[2]!.startsWith(name)) continue;
    // Prefer the folder that matches most closely (an exact name over a longer one).
    const extra = m[2]!.length - name.length;
    if (!best || extra < best.extra) best = { path, extra };
  }
  return best?.path;
}
