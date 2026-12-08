// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { decodeMenuDef, decodeStringTable, menuText, parseXds } from "../src/index.ts";
import { hasPs2Data, PS2_DATA } from "./helpers.ts";

const MENUS = resolve(PS2_DATA, "ui/menudefs");
const load = (name: string) =>
  decodeMenuDef(parseXds(new Uint8Array(readFileSync(resolve(MENUS, name)))));

describe.skipIf(!hasPs2Data)("menu definitions (PS2 game data)", () => {
  it("decodes every screen (srpupdefs.xds is another format)", () => {
    const names = readdirSync(MENUS).filter((n) => n.endsWith(".xds") && n !== "srpupdefs.xds");
    expect(names.length).toBe(117);
    for (const n of names) {
      const windows = load(n);
      expect(windows.length).toBeGreaterThan(0);
      for (const w of windows) {
        expect(w.path).toMatch(/^[\w-]+(\/[\w-]+)*\/?$/);
        expect(w.className).toMatch(/^[A-Za-z]+$/);
      }
    }
  });

  it("reads the main menu's tree, properties and widgets", () => {
    const windows = load("main_menu.xds");
    const byPath = new Map(windows.map((w) => [w.path, w]));
    const root = byPath.get("RootMenuWindow/MainMenuWindow")!;
    expect(root.className).toBe("MabUIBaseWindow");
    expect(root.properties.base_flags).toBe("visible,active,selectable");
    // Every window's parent comes before it.
    const seen = new Set<string>();
    for (const w of windows) {
      const parent = w.path.split("/").slice(0, -1).join("/");
      if (parent !== "RootMenuWindow") expect(seen.has(parent)).toBe(true);
      seen.add(w.path);
    }
    const items = windows.filter((w) => w.className === "SRUIMenuItem");
    expect(items.map((w) => w.path.split("/").at(-1))).toEqual([
      "SinglePlayer",
      "MultiPlayer",
      "Options",
      "TrackEditor",
      "Tutorial",
      "Replay",
      "PCQuit",
    ]);
    const logo = byPath.get("RootMenuWindow/MainMenuWindow/SRLogo")!;
    expect(logo.properties.relative_position).toBe("36,52");
    expect(logo.widgets).toEqual([
      {
        type: "GbMabUIImageWidget",
        properties: { relative_position: "0,0,0", image_file: "ui_mainmenu_spr_logo" },
      },
    ]);
  });

  it("looks up the menus' texts in a language's string table", () => {
    const table = decodeStringTable(
      parseXds(new Uint8Array(readFileSync(resolve(PS2_DATA, "ui/language/spanishamerican.xds")))),
    );
    expect(Object.keys(table).length).toBeGreaterThan(300);
    expect(menuText("[ID_SINGLE_PLAYER]", table)).toBe("Un jugador");
    expect(menuText("[ID_NO_SUCH_STRING]", table)).toBe("[ID_NO_SUCH_STRING]");
    expect(menuText("plain", table)).toBe("plain");
  });
});
