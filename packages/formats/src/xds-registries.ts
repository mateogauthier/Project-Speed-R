// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Typed views of XDS files whose layout has been worked out. Field names reflect what the data
 * shows; names marked "unclear" are best guesses. See docs/formats/xds.md.
 */

import type { XdsFile, XdsObject } from "./xds.ts";

const latin1 = new TextDecoder("latin1");

function text(raw: Uint8Array, offset: number, length: number): string {
  const bytes = raw.subarray(offset, offset + length);
  const end = bytes.indexOf(0);
  return latin1.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

function strings(o: XdsObject): string[] {
  return o.members.flatMap((m) => (m.kind === "string" ? [m.value] : []));
}

export interface TrackRegistryEntry {
  /** Display name, e.g. "Thunderhead". */
  name: string;
  /** Track folder id, e.g. "T01" (`tracks/t01/`). */
  id: string;
}

/** `game/track_registry.xds`: the tracks offered by the game, in menu order. */
export function decodeTrackRegistry(file: XdsFile): TrackRegistryEntry[] {
  const objects = file.sections.flatMap((s) => s.objects);
  return objects.map((o) => {
    const [name, id] = strings(o);
    if (name === undefined || id === undefined) throw new Error("unexpected track registry entry");
    return { name, id };
  });
}

export interface VehicleRegistryEntry {
  /** Internal id, e.g. "mach_6". */
  id: string;
  driver: string;
  /** A shorter form of the driver's name (`Sonic Renaldi`, `Cannonball`; often equal to `driver`). */
  driverAlt: string;
  /** Team or manufacturer, e.g. "Racer Motors". */
  team: string;
  /** Car name, e.g. "Mach 6". */
  carName: string;
  /** Model used in menus (without extension), e.g. "ui_mach6". */
  uiModel: string;
  /** In-game vehicle model, e.g. "vehicle_mach6". */
  vehicleModel: string;
  /**
   * Handling settings file, e.g. "vehicle_settings_standard.xml". Stored in 32 bytes, so longer
   * names are truncated in the data itself (e.g. "…banana_mobile.x").
   */
  settingsFile: string;
  /** Short driver code, e.g. "SP". */
  code: string;
  /** Four ratings in steps of 0.2 (probably the menu stat bars; meaning unclear). */
  ratings: [number, number, number, number];
  /** RGBA colour, 0..1 (the car's theme colour). */
  color: [number, number, number, number];
}

export interface VehicleRegistry {
  /** Build timestamp stored in the file, e.g. "09/04/08 11:58:54 a.m.". */
  buildDate: string;
  vehicles: VehicleRegistryEntry[];
}

const VEHICLE_SIZE = 292;

/** `game/vehicle_registry.xds`: every car in the game. */
export function decodeVehicleRegistry(file: XdsFile): VehicleRegistry {
  const root = file.sections[0]?.objects[0];
  const list = root?.members.find((m) => m.kind === "array");
  if (!root || !list || list.kind !== "array")
    throw new Error("unexpected vehicle registry layout");
  const le = file.header.littleEndian;
  const vehicles = list.elements.map((e) => {
    if (e.raw.length !== VEHICLE_SIZE) throw new Error(`vehicle entry is ${e.raw.length} bytes`);
    const v = new DataView(e.raw.buffer, e.raw.byteOffset, e.raw.byteLength);
    const f = (i: number) => v.getFloat32(260 + i * 4, le);
    const field = (i: number) => text(e.raw, i * 32, 32);
    return {
      id: field(0),
      driver: field(1),
      driverAlt: field(2),
      team: field(3),
      carName: field(4),
      uiModel: field(5),
      vehicleModel: field(6),
      settingsFile: field(7),
      code: text(e.raw, 256, 4),
      ratings: [f(0), f(1), f(2), f(3)] as [number, number, number, number],
      color: [f(4), f(5), f(6), f(7)] as [number, number, number, number],
    };
  });
  return { buildDate: text(root.raw, 8, 32), vehicles };
}
