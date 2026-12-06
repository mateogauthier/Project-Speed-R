// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The game's tuning files (`vehicle_settings_*.xml`, `cameras.xml`, `world_settings.xml`, …) are
 * small, attribute-free XML documents. This module parses them without a DOM, so it runs in Node
 * and in the browser alike. See docs/formats/settings-xml.md.
 */

import type { Vec3 } from "./xds-track.ts";

export interface XmlElement {
  name: string;
  children: XmlElement[];
  /** Concatenated text content directly inside this element, trimmed. */
  text: string;
}

/**
 * Parses a simple XML document: elements and text only. Attributes are skipped; comments,
 * processing instructions and doctype declarations are ignored. Throws on mismatched tags.
 */
export function parseXml(source: string): XmlElement {
  const root: XmlElement = { name: "#document", children: [], text: "" };
  const stack: XmlElement[] = [root];
  const texts: string[][] = [[]];
  let i = 0;
  while (i < source.length) {
    const lt = source.indexOf("<", i);
    const end = lt < 0 ? source.length : lt;
    if (end > i) texts[texts.length - 1]!.push(source.slice(i, end));
    if (lt < 0) break;
    if (source.startsWith("<!--", lt)) {
      const close = source.indexOf("-->", lt + 4);
      if (close < 0) throw new Error("xml: unterminated comment");
      i = close + 3;
      continue;
    }
    const gt = source.indexOf(">", lt);
    if (gt < 0) throw new Error("xml: unterminated tag");
    const tag = source.slice(lt + 1, gt);
    i = gt + 1;
    if (tag.startsWith("?") || tag.startsWith("!")) continue;
    if (tag.startsWith("/")) {
      const name = tag.slice(1).trim();
      const open = stack.pop();
      const parts = texts.pop();
      if (!open || stack.length === 0 || open.name !== name) {
        throw new Error(`xml: unexpected </${name}>`);
      }
      open.text = decodeEntities(parts!.join("").trim());
      continue;
    }
    const selfClosing = tag.endsWith("/");
    const name = (selfClosing ? tag.slice(0, -1) : tag).trim().split(/\s/, 1)[0]!;
    const element: XmlElement = { name, children: [], text: "" };
    stack[stack.length - 1]!.children.push(element);
    if (!selfClosing) {
      stack.push(element);
      texts.push([]);
    }
  }
  if (stack.length !== 1) throw new Error(`xml: unclosed <${stack[stack.length - 1]!.name}>`);
  return root;
}

function decodeEntities(s: string): string {
  return s.replace(/&(lt|gt|amp|quot|apos);/g, (_, e: string) =>
    e === "lt" ? "<" : e === "gt" ? ">" : e === "amp" ? "&" : e === "quot" ? '"' : "'",
  );
}

/** First child element with the given name. */
export function xmlChild(element: XmlElement, name: string): XmlElement | undefined {
  return element.children.find((c) => c.name === name);
}

/** First descendant (depth-first) with the given name. */
export function xmlFind(element: XmlElement, name: string): XmlElement | undefined {
  for (const c of element.children) {
    if (c.name === name) return c;
    const found = xmlFind(c, name);
    if (found) return found;
  }
  return undefined;
}

export type GameSettings = Record<string, number | string>;

/**
 * Reads an `SRGameSettings` file (`vehicle_settings_*.xml`, `world_settings.xml`): a flat list of
 * named values inside `<settings>`. Numeric values become numbers.
 */
export function parseGameSettings(source: string): GameSettings {
  const settings = xmlFind(parseXml(source), "settings");
  if (!settings) throw new Error("settings: no <settings> element");
  const out: GameSettings = {};
  for (const c of settings.children) out[c.name] = toValue(c.text);
  return out;
}

function toValue(text: string): number | string {
  const n = Number(text);
  return text !== "" && Number.isFinite(n) ? n : text;
}

/**
 * One entry of `cameras.xml` (`SRVehicleCameraUpdaterConfig`). How the game uses each key is in
 * docs/executable/camera.md; the defaults for missing keys are the original's where known.
 */
export interface VehicleCameraConfig {
  name: string;
  /** Ideal camera position relative to the car, in the car's local frame (car faces −Z). */
  eyeOffset: Vec3;
  /** Look-at offset in the view frame: x sideways, y up, z along the view direction. */
  focusOffset: Vec3;
  /** Follow rates per second (`lagr_mul`): x direction, y up vector, z distance. */
  lag: Vec3;
  /** Vertical field of view, degrees. */
  fovDegrees: number;
  /** Degrees added per unit of boost. */
  fovBoost: number;
  /** Degrees of widening per unit of speed (`fov_slope`). */
  fovSlope: number;
  /** Added to the speed widening before it's clamped at 0 (`fov_offset`). */
  fovOffset: number;
  /** Base of the field-of-view blend, `fov_base ^ (dt · fov_exp)`. */
  fovBase: number;
  fovExp: number;
  /** Minimum height of the eye above the ground plane (`camera_size`). */
  cameraSize: number;
  near: number;
  far: number;
  selectable: boolean;
  /** 1 makes the camera rigid (no lag). */
  mode: number;
  /** Remaining numeric fields whose meaning isn't established (`time_scale`, …). */
  extra: Record<string, number>;
}

/** Reads the vehicle camera list from `cameras.xml`. */
export function parseVehicleCameras(source: string): VehicleCameraConfig[] {
  const configs = xmlFind(parseXml(source), "camera_configs");
  if (!configs) throw new Error("cameras: no <camera_configs> element");
  return configs.children.flatMap((entry) => {
    const config = xmlChild(entry, "camera_config");
    if (!config) return [];
    const values = new Map(config.children.map((c) => [c.name, c.text]));
    const num = (key: string, fallback = 0) => {
      const n = Number(values.get(key));
      return Number.isFinite(n) && values.has(key) ? n : fallback;
    };
    const vec = (key: string): Vec3 => {
      const parts = (values.get(key) ?? "").split(",").map(Number);
      return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0].map((v) =>
        Number.isFinite(v) ? v : 0,
      ) as Vec3;
    };
    const known = new Set([
      "name",
      "eye_offset",
      "foc_offset",
      "lagr_mul",
      "fov_deg",
      "fov_boost_modifier",
      "fov_slope",
      "fov_offset",
      "fov_base",
      "fov_exp",
      "camera_size",
      "near_clip",
      "far_clip",
      "selectable",
      "mode",
    ]);
    const extra: Record<string, number> = {};
    for (const [k, v] of values) {
      const n = Number(v);
      if (!known.has(k) && v !== "" && Number.isFinite(n)) extra[k] = n;
    }
    return [
      {
        name: values.get("name") ?? "",
        eyeOffset: vec("eye_offset"),
        focusOffset: vec("foc_offset"),
        lag: vec("lagr_mul"),
        // Defaults from the original's config constructor (0x004c1bc0); near_clip and fov_slope
        // default to globals not resolved yet, so those two are ours.
        fovDegrees: num("fov_deg", 90),
        fovBoost: num("fov_boost_modifier", 5),
        fovSlope: num("fov_slope", 0),
        fovOffset: num("fov_offset", -10),
        fovBase: num("fov_base", 0.5),
        fovExp: num("fov_exp", 200),
        cameraSize: num("camera_size", 2),
        near: num("near_clip", 0.1),
        far: num("far_clip", 5000),
        selectable: num("selectable", 0) !== 0,
        mode: num("mode"),
        extra,
      },
    ];
  });
}
