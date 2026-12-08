// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * Menu definitions (`ui/menudefs/*.xds`): one file per screen, each a flat list of windows whose
 * paths ("RootMenuWindow/MainMenuWindow/SelectionBox") make a tree. A window has a class, a list
 * of named properties (all text: positions, flags, Lua handlers) and the widgets it draws (an
 * image, a text container, a video…), each with its own properties. See docs/formats/menudefs.md.
 */

import type { XdsFile, XdsObject } from "./xds.ts";

const latin1 = new TextDecoder("latin1");

function text(raw: Uint8Array, offset: number, length: number): string {
  const bytes = raw.subarray(offset, offset + length);
  const end = bytes.indexOf(0);
  return latin1.decode(end < 0 ? bytes : bytes.subarray(0, end));
}

/** Root struct: the window's path in its first 128 bytes, its class in the rest. */
const WINDOW_SIZE = 208;
const WINDOW_PATH_LENGTH = 128;
/** A property: its name in the first 64 bytes (then a pointer), its value as the string member. */
const PROPERTY_SIZE = 68;
const PROPERTY_NAME_LENGTH = 64;
/** A widget: its type in the first 96 bytes (then its property count and a pointer). */
const WIDGET_SIZE = 104;
const WIDGET_TYPE_LENGTH = 96;

export interface MenuWidget {
  /** e.g. "GbMabUIImageWidget", "MabUITextContainerWidget", "SRUIVideoWidget". */
  type: string;
  properties: Record<string, string>;
}

export interface MenuWindow {
  /** Slash-separated path; its parent is the path without the last part. */
  path: string;
  /** e.g. "MabUIBaseWindow", "MabUIBaseLabel", "SRUIMenuItem", "SRUIMenuItemListBox". */
  className: string;
  properties: Record<string, string>;
  widgets: MenuWidget[];
}

function properties(o: XdsObject, elementSize: number): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of o.members) {
    if (m.kind !== "array" || m.elementSize !== elementSize) continue;
    for (const e of m.elements) {
      const value = e.members.find((x) => x.kind === "string");
      out[text(e.raw, 0, PROPERTY_NAME_LENGTH)] = value?.kind === "string" ? value.value : "";
    }
  }
  return out;
}

/**
 * A language's string table (`ui/language/<language>.xds` and the other string files there): one
 * object per string, an id then its text. A menu's `[ID_<id>]` looks up `<id>`.
 */
export function decodeStringTable(file: XdsFile): Record<string, string> {
  const table: Record<string, string> = {};
  for (const o of file.sections.flatMap((s) => s.objects)) {
    const [id, value] = o.members.flatMap((m) => (m.kind === "string" ? [m.value] : []));
    if (o.raw.length !== 8 || id === undefined || value === undefined) {
      throw new Error("not a string table");
    }
    table[id] = value;
  }
  return table;
}

/** Looks up a menu text: `[ID_<id>]` from the table, anything else as written. */
export function menuText(text: string, table: Record<string, string>): string {
  const m = /^\[ID_([^\]]+)\]$/.exec(text.trim());
  return m ? (table[m[1]!] ?? text) : text;
}

/** A screen's windows, in file order (parents before their children). */
export function decodeMenuDef(file: XdsFile): MenuWindow[] {
  return file.sections
    .flatMap((s) => s.objects)
    .map((o) => {
      if (o.raw.length !== WINDOW_SIZE) throw new Error(`menu window of ${o.raw.length} bytes`);
      const widgets: MenuWidget[] = [];
      for (const m of o.members) {
        if (m.kind !== "array" || m.elementSize !== WIDGET_SIZE) continue;
        for (const w of m.elements) {
          const props = w.members.find((x) => x.kind === "array");
          widgets.push({
            type: text(w.raw, 0, WIDGET_TYPE_LENGTH),
            properties: props ? properties(w, PROPERTY_SIZE) : {},
          });
        }
      }
      return {
        path: text(o.raw, 0, WINDOW_PATH_LENGTH),
        className: text(o.raw, WINDOW_PATH_LENGTH, WINDOW_SIZE - WINDOW_PATH_LENGTH),
        properties: properties(o, PROPERTY_SIZE),
        widgets,
      };
    });
}
