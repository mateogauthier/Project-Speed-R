// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { parseGameSettings, parseVehicleCameras, parseXml } from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

describe("parseXml", () => {
  it("parses nested elements, text, comments and entities", () => {
    const doc = parseXml(`<?xml version="1.0"?>
      <!-- note -->
      <a x="1"><b> 1 &amp; 2 </b><c/><b>three</b></a>`);
    const a = doc.children[0]!;
    expect(a.name).toBe("a");
    expect(a.children.map((c) => c.name)).toEqual(["b", "c", "b"]);
    expect(a.children[0]!.text).toBe("1 & 2");
    expect(a.children[2]!.text).toBe("three");
  });

  it("rejects mismatched tags", () => {
    expect(() => parseXml("<a><b></a></b>")).toThrow(/unexpected/);
    expect(() => parseXml("<a>")).toThrow(/unclosed/);
  });
});

describe("parseGameSettings", () => {
  it("reads values inside <settings>, numbers as numbers", () => {
    const s = parseGameSettings(`<SRGameSettings><object_id>-1</object_id><settings>
        <file_name>
          test_car
        </file_name>
        <vehicle_mass> 100 </vehicle_mass>
        <ratio>0.25</ratio>
      </settings></SRGameSettings>`);
    expect(s).toEqual({ file_name: "test_car", vehicle_mass: 100, ratio: 0.25 });
  });
});

describe("parseVehicleCameras", () => {
  it("reads camera configs with vectors and extra fields", () => {
    const [cam] = parseVehicleCameras(`<SRVehicleCameraUpdater><camera_configs>
        <SRVehicleCameraUpdaterConfig><object_id>1</object_id><camera_config>
          <eye_offset>0,2,5</eye_offset><foc_offset>0,1.5,0</foc_offset>
          <lagr_mul>3,2,3</lagr_mul><fov_deg>70</fov_deg><fov_boost_modifier>5</fov_boost_modifier>
          <near_clip>0.2</near_clip><far_clip>9000</far_clip><selectable>0</selectable>
          <mode>1</mode><fov_slope>0.5</fov_slope><time_scale>1</time_scale><name>Test</name>
        </camera_config></SRVehicleCameraUpdaterConfig>
      </camera_configs></SRVehicleCameraUpdater>`);
    expect(cam).toEqual({
      name: "Test",
      eyeOffset: [0, 2, 5],
      focusOffset: [0, 1.5, 0],
      lag: [3, 2, 3],
      fovDegrees: 70,
      fovBoost: 5,
      fovSlope: 0.5,
      fovOffset: -10,
      fovBase: 0.5,
      fovExp: 200,
      cameraSize: 2,
      near: 0.2,
      far: 9000,
      selectable: false,
      mode: 1,
      extra: { time_scale: 1 },
    });
  });

  it("uses the original's defaults for missing keys", () => {
    const [cam] = parseVehicleCameras(
      `<r><camera_configs><c><camera_config><name>Bare</name></camera_config></c></camera_configs></r>`,
    );
    expect(cam).toMatchObject({ fovDegrees: 90, far: 5000, fovExp: 200, cameraSize: 2 });
    expect(cam!.selectable).toBe(false);
  });
});

describe.skipIf(!hasPs2Data)("settings files from the PS2 data", () => {
  it("parses every vehicle settings file and the camera list", () => {
    const dir = resolve(PS2_DATA, "game");
    const files = readdirSync(dir).filter((f) => /^vehicle_settings_.*\.xml$/.test(f));
    expect(files.length).toBeGreaterThanOrEqual(25);
    for (const f of files) {
      const s = parseGameSettings(readFileSync(resolve(dir, f), "utf8"));
      expect(typeof s.max_speed_1, f).toBe("number");
      expect(typeof s.wheel_offset_l, f).toBe("number");
    }
    const cams = parseVehicleCameras(readFileSync(resolve(dir, "cameras.xml"), "utf8"));
    expect(cams.length).toBeGreaterThan(0);
    expect(cams.every((c) => c.name !== "")).toBe(true);
  });
});
