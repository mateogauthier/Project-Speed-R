// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The game data a race needs, read from the extraction on disk (`extracted/assets`, written by
 * `pnpm extract`): the tracks, the cars and the AI settings, as the web app reads them over HTTP.
 */

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  parseGameSettings,
  parsePhysicsResources,
  physicsFileKey,
  type AssetManifest,
  type GameSettings,
  type PhysicsObject,
  type TrackLayout,
  type TrackProfile,
} from "@speed-r/formats";
import {
  findCarModel,
  glbTriangles,
  parseAiSettings,
  physicsFromJson,
  sceneryFromResources,
  type AiSettings,
  type RaceTrack,
  type SpeedClass,
} from "@speed-r/game";

export class RaceData {
  readonly manifest: AssetManifest;
  /** The track folders (`t01`…). */
  readonly tracks: string[];
  /** The ids of the cars the browsers can draw: a model and settings in the extraction. */
  readonly cars: string[];
  private profiles?: Record<string, TrackProfile> | null;

  constructor(readonly root: string) {
    this.manifest = this.json<AssetManifest>("manifest.json");
    const paths = new Set(this.manifest.entries.map((e) => e.path));
    this.tracks = this.json<{ id: string }[]>("game/tracks.json").map((t) => t.id.toLowerCase());
    const registry = this.json<{ vehicles: { id: string; vehicleModel: string }[] }>(
      "game/vehicles.json",
    );
    this.cars = registry.vehicles
      .filter(
        (v) =>
          findCarModel(paths, v.vehicleModel) && paths.has(`game/vehicle_settings_${v.id}.xml`),
      )
      .map((v) => v.id);
  }

  read(path: string): Uint8Array {
    return readFileSync(resolve(this.root, path));
  }

  text(path: string, encoding: BufferEncoding = "utf8"): string {
    return readFileSync(resolve(this.root, path), encoding);
  }

  json<T>(path: string): T {
    return JSON.parse(this.text(path)) as T;
  }

  /** A track's route as a race needs it (the web app's `start` reads the same files). */
  track(dir: string, route: string): RaceTrack {
    const base = `tracks/${dir}`;
    this.profiles ??= this.tryJson<Record<string, TrackProfile>>("game/profiles.json");
    const physics = this.manifest.entries
      .filter((e) => e.path.startsWith(`${base}/physics/`) && e.path.endsWith(".physics.json"))
      .map(
        (e) => [physicsFileKey(e.path), physicsFromJson(this.json<PhysicsObject>(e.path))] as const,
      );
    const resources = parsePhysicsResources(this.text(`${base}/physics_resources.xml`));
    return {
      layout: this.json<TrackLayout>(`${base}/layout.json`),
      route,
      profiles: this.profiles,
      road: [glbTriangles(this.read(`${base}/geo/fwd_${route}.glb`))],
      scenery: sceneryFromResources(resources, new Map(physics)),
    };
  }

  carSettings(id: string): GameSettings {
    return parseGameSettings(this.text(`game/vehicle_settings_${id}.xml`));
  }

  /** The class's AI settings, as the original picks them outside a championship. */
  aiSettings(carClass: SpeedClass): AiSettings {
    const file = `game/ai_settings_class${carClass}_class${carClass}.xml`;
    return parseAiSettings(parseGameSettings(this.text(file))).settings;
  }

  private tryJson<T>(path: string): T | null {
    try {
      return this.json<T>(path);
    } catch {
      return null;
    }
  }
}
