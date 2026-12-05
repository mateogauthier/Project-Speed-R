// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Project Speed-R contributors

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { findCarModel } from "../src/index.ts";

describe("findCarModel", () => {
  const paths = [
    "game/models/v01_alpha/v01galpp.glb",
    "game/models/v01_alpha/v01galpa.glb",
    "game/models/v02_betalong/v02gbtp.glb",
    "game/models/v03_beta/v03gbep.glb",
    "game/models/v04_gamma/v05ggmp.glb",
  ];

  it("picks the player model, not the lighter variant", () => {
    expect(findCarModel(paths, "vehicle_alpha")).toBe("game/models/v01_alpha/v01galpp.glb");
  });

  it("accepts longer folder names but prefers the closest match", () => {
    expect(findCarModel(paths, "vehicle_betal")).toBe("game/models/v02_betalong/v02gbtp.glb");
    expect(findCarModel(paths, "vehicle_beta")).toBe("game/models/v03_beta/v03gbep.glb");
  });

  it("rejects files whose number doesn't match the folder, and unknown cars", () => {
    expect(findCarModel(paths, "vehicle_gamma")).toBeUndefined();
    expect(findCarModel(paths, "vehicle_delta")).toBeUndefined();
  });
});

const ROOT = resolve(import.meta.dirname, "../../..");
const MANIFEST = resolve(ROOT, "extracted/assets/manifest.json");

describe.skipIf(!existsSync(MANIFEST))("car models in the extracted data", () => {
  it("finds a model for every registered car except the Mach 7", () => {
    const manifest = JSON.parse(readFileSync(MANIFEST, "utf8")) as { entries: { path: string }[] };
    const registry = JSON.parse(
      readFileSync(resolve(ROOT, "extracted/assets/game/vehicles.json"), "utf8"),
    ) as { vehicles: { id: string; vehicleModel: string }[] };
    const paths = manifest.entries.map((e) => e.path);
    const missing = registry.vehicles
      .filter((v) => !findCarModel(paths, v.vehicleModel))
      .map((v) => v.id);
    expect(missing).toEqual(["mach_7"]); // the PS2 data has no Mach 7 model
    const models = registry.vehicles
      .map((v) => findCarModel(paths, v.vehicleModel))
      .filter(Boolean);
    expect(new Set(models).size).toBe(models.length); // no two cars share a model
  });
});
