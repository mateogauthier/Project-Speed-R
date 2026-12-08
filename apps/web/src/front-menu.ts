// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's main menu, built from its screen definition (ui/menus/main_menu.json, see
 * docs/formats/menudefs.md): the windows' positions on the 640 × 480 screen, the images through
 * the resource sets' texture map, the texts from the language's string table, and the items'
 * colour swap on focus (their oncreate/onfocus/onfocuslost handlers: light box and dark text, and
 * the reverse when focused). Ours: the fonts (CSS, not the original's font atlases), the row
 * pitch, the grey for items the port doesn't have yet, and the background where the original
 * plays a video.
 */

import type { AssetSource } from "@speed-r/engine";
import { menuText, type MenuWindow } from "@speed-r/formats";

/** The 4:3 screens' coordinate space (the background video's panel is 480 high). */
const SCREEN_W = 640;
const SCREEN_H = 480;
/** The colour the original's locked items take (their onlocked handlers). */
const LOCKED = "rgb(128 128 128 / 1)";
/** Ours: the distance between the list box's rows (each item is 33 high). */
const ROW_PITCH = 36;
/** Ours: the list box shows this many rows (its `num_display_objects`, read below, wins). */
const DEFAULT_ROWS = 5;

export interface FrontMenuActions {
  /** Items the port has, by the window's last path part ("SinglePlayer", "Options"…). */
  [item: string]: (() => void) | undefined;
}

type Strings = Record<string, string>;

const num = (s: string | undefined) => (s ?? "").split(",").map((x) => Number(x.trim()) || 0);
const rgba = (s: string | undefined) => {
  const [r = 1, g = 1, b = 1, a = 1] = (s ?? "").split(",").map((x) => Number(x.trim()));
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)} / ${a})`;
};

async function json<T>(assets: AssetSource, path: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await assets.read(path))) as T;
}

/** The language's string table: Latin American Spanish for Spanish browsers, else American. */
async function loadStrings(assets: AssetSource): Promise<Strings> {
  const spanish = navigator.languages.some((l) => l.toLowerCase().startsWith("es"));
  return json<Strings>(
    assets,
    `ui/language/${spanish ? "spanishamerican" : "american"}.strings.json`,
  );
}

export class FrontMenu {
  readonly element: HTMLDivElement;
  private items: {
    name: string;
    row: HTMLDivElement;
    box: HTMLDivElement;
    text: HTMLDivElement;
    dark: string;
    light: string;
  }[] = [];
  private previews: HTMLDivElement[] = [];
  private focus = 0;
  private top = 0;
  private rows = DEFAULT_ROWS;
  private cursor!: HTMLDivElement;
  private arrows: HTMLDivElement[] = [];
  private readonly urls: string[] = [];

  private constructor(
    private readonly actions: FrontMenuActions,
    /** The screen's back action (Escape); none on the main menu. */
    private readonly back?: () => void,
  ) {
    this.element = document.createElement("div");
    this.element.className = "front";
    this.element.hidden = true;
  }

  /** A list screen of the original (`screen` as in ui/menus/<screen>.json). */
  static async create(
    assets: AssetSource,
    screen: string,
    actions: FrontMenuActions,
    back?: () => void,
  ): Promise<FrontMenu> {
    const menu = new FrontMenu(actions, back);
    const [windows, textures, strings] = await Promise.all([
      json<MenuWindow[]>(assets, `ui/menus/${screen}.json`),
      json<Record<string, string>>(assets, "ui/menus/textures-4x3.json"),
      loadStrings(assets),
    ]);
    await menu.build(assets, windows, textures, strings);
    return menu;
  }

  private async image(
    assets: AssetSource,
    textures: Record<string, string>,
    name: string | undefined,
  ) {
    const path = name ? textures[name] : undefined;
    if (!path) return undefined;
    const url = URL.createObjectURL(new Blob([await assets.read(path)], { type: "image/png" }));
    this.urls.push(url);
    return url;
  }

  private async build(
    assets: AssetSource,
    windows: MenuWindow[],
    textures: Record<string, string>,
    strings: Strings,
  ): Promise<void> {
    const stage = document.createElement("div");
    stage.className = "front-stage";
    stage.style.width = `${SCREEN_W}px`;
    stage.style.height = `${SCREEN_H}px`;
    this.element.append(stage);
    const at = (el: HTMLElement, x: number, y: number) => {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      stage.append(el);
      return el;
    };
    const by = new Map(windows.map((w) => [w.path.split("/").slice(2).join("/"), w]));
    const pos = (key: string) => num(by.get(key)?.properties.relative_position);

    // Where the original plays its background video: the video's tint over a dark panel (ours).
    const bg = by.get("BgVideo");
    if (bg) {
      const [x, y] = pos("BgVideo");
      const tint = bg.widgets.find((w) => w.type === "GbMabUIImageWidget");
      const [w, h] = num(tint?.properties.dimensions);
      const panel = at(document.createElement("div"), x!, y!);
      panel.className = "front-video";
      panel.style.width = `${w}px`;
      panel.style.height = `${h}px`;
      panel.style.background = rgba(tint?.properties.colour);
    }

    // The logo.
    const [lx, ly] = pos("SRLogo");
    const logoUrl = await this.image(
      assets,
      textures,
      by.get("SRLogo")?.widgets[0]?.properties.image_file,
    );
    if (logoUrl) {
      const logo = at(document.createElement("img"), lx!, ly!);
      (logo as HTMLImageElement).src = logoUrl;
    }

    // The title, right-justified in its box.
    const title = by.get("MenuTitle")?.widgets[0];
    if (title) {
      const [tx, ty] = pos("MenuTitle");
      const [ox, oy] = num(title.properties.relative_position);
      const [w] = num(title.properties.dimensions);
      const el = at(document.createElement("div"), tx! + ox!, ty! + oy!);
      el.className = "front-title";
      el.style.width = `${w}px`;
      el.style.color = rgba(title.properties.colour);
      el.style.fontSize = `${36 * (Number(title.properties.text_scale) || 1)}px`;
      el.textContent = menuText(title.properties.text_string ?? "", strings);
    }

    // The list box: the cursor (a red square with the arrow) and the items.
    const box = by.get("SelectionBox");
    const [bx, byy] = pos("SelectionBox");
    this.rows = Number(box?.properties.num_display_objects) || DEFAULT_ROWS;
    this.cursor = at(document.createElement("div"), bx!, byy!) as HTMLDivElement;
    this.cursor.className = "front-cursor";
    const [square, arrow] = box?.widgets ?? [];
    const [sw, sh] = num(square?.properties.dimensions);
    this.cursor.style.width = `${sw}px`;
    this.cursor.style.height = `${sh}px`;
    this.cursor.style.background = rgba(square?.properties.colour);
    const arrowUrl = await this.image(assets, textures, arrow?.properties.image_file);
    if (arrowUrl) {
      const img = document.createElement("img");
      img.src = arrowUrl;
      const [ax, ay] = num(arrow?.properties.relative_position);
      img.style.left = `${ax}px`;
      img.style.top = `${ay}px`;
      this.cursor.append(img);
    }
    const itemWindows = windows.filter((w) => w.className === "SRUIMenuItem");
    for (const w of itemWindows) {
      const name = w.path.split("/").at(-1)!;
      const textWidget = w.widgets.find((x) => x.type === "MabUITextWidget");
      const row = at(document.createElement("div"), bx! + sw! + 2, 0) as HTMLDivElement;
      row.className = "front-item";
      if (!this.actions[name]) row.classList.add("unavailable");
      const tab = document.createElement("div");
      tab.className = "front-tab";
      const text = document.createElement("div");
      text.className = "front-text";
      text.textContent = menuText(textWidget?.properties.text_string ?? name, strings);
      row.append(tab, text);
      const item = {
        name,
        row,
        box: tab,
        text,
        dark: rgba(w.properties.button_colour_dark),
        light: rgba(w.properties.button_colour_light),
      };
      row.addEventListener("mouseenter", () => this.setFocus(this.items.indexOf(item)));
      row.addEventListener("click", () => this.activate());
      this.items.push(item);
    }

    // The up and down arrows of the list box (the right-pointing arrow turned; ours).
    for (const [key, turn] of [
      ["ArrowUp", -90],
      ["ArrowDown", 90],
    ] as const) {
      const [x, y] = pos(key);
      const img = by.get(key)?.widgets.find((w) => w.properties.image_file);
      const url = await this.image(assets, textures, img?.properties.image_file);
      const el = at(document.createElement("div"), x!, y!) as HTMLDivElement;
      el.className = "front-arrow";
      // A white box with the arrow drawn black on it (the two widgets' colours).
      if (url) {
        const arrowImg = document.createElement("img");
        arrowImg.src = url;
        el.append(arrowImg);
      }
      el.style.transform = `rotate(${turn}deg)`;
      this.arrows.push(el);
    }

    // The preview for each item: its pictures centred on the preview box (alignment 0.5).
    const [px, py] = pos("SelectionBoxPreview");
    for (const w of windows.filter((x) =>
      /^SelectionBoxPreview\/\d+$/.test(x.path.split("/").slice(2).join("/")),
    )) {
      const holder = at(document.createElement("div"), px!, py!) as HTMLDivElement;
      holder.className = "front-preview";
      for (const widget of w.widgets) {
        const url = await this.image(assets, textures, widget.properties.image_file);
        if (url) {
          const img = document.createElement("img");
          img.src = url;
          holder.append(img);
        } else if (widget.properties.text_string) {
          const t = document.createElement("div");
          t.className = "front-preview-text";
          t.textContent = menuText(widget.properties.text_string, strings);
          holder.append(t);
        }
      }
      this.previews.push(holder);
    }

    // The help line: the prompts (back, confirm), dark text on light boxes, in a row from the
    // container's position; a lone right-justified prompt ends at its own offset.
    const helps = windows.filter(
      (w) => w.className === "SRUIHelpText" && w.path.includes("/HelpText/"),
    );
    if (helps.length) {
      const [hx, hy] = pos("HelpText");
      const row = at(document.createElement("div"), hx!, hy!);
      row.className = "front-help-row";
      row.style.gap = `${Number(by.get("HelpText")?.properties.separation) || 10}px`;
      const lone = helps.length === 1 ? helps[0]! : undefined;
      if (lone?.properties.base_flags?.includes("right_justify")) {
        row.style.width = `${num(lone.properties.relative_position)[0]}px`;
        row.style.justifyContent = "flex-end";
      }
      for (const help of helps) {
        const el = document.createElement("div");
        el.className = "front-help";
        el.style.color = rgba(help.properties.text_colour);
        el.style.background = rgba(help.properties.bg_colour);
        const label = document.createElement("span");
        label.textContent = menuText(help.properties.text ?? "", strings);
        const glyph = document.createElement("span");
        glyph.className = "glyph";
        // The keyboard's keys for the original's accept and return actions (ours).
        glyph.textContent = /RETURN|BACK|CANCEL/.test(help.properties.icon ?? "") ? "Esc" : "Enter";
        if (help.properties.icon_side === "right") el.append(label, glyph);
        else el.append(glyph, label);
        row.append(el);
      }
    }

    this.setFocus(0);
    this.fit();
    window.addEventListener("resize", () => this.fit());
    window.addEventListener("keydown", (e) => {
      // A key another screen already used (e.g. the Enter that opened this one) isn't ours.
      if (this.element.hidden || e.defaultPrevented) return;
      if (e.key === "ArrowDown") this.setFocus(Math.min(this.focus + 1, this.items.length - 1));
      else if (e.key === "ArrowUp") this.setFocus(Math.max(this.focus - 1, 0));
      else if (e.key === "Enter" || e.key === " ") this.activate();
      else if (e.key === "Escape" && this.back) this.back();
      else return;
      e.preventDefault();
    });
  }

  /** Scales the 640 × 480 screen to the window, keeping its shape. */
  private fit(): void {
    const stage = this.element.firstElementChild as HTMLElement;
    const scale = Math.min(innerWidth / SCREEN_W, innerHeight / SCREEN_H);
    stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }

  private setFocus(index: number): void {
    if (index < 0) return;
    this.focus = index;
    if (index < this.top) this.top = index;
    if (index >= this.top + this.rows) this.top = index - this.rows + 1;
    const y0 = Number.parseFloat(this.cursor.style.top) || 0;
    this.items.forEach((item, k) => {
      const shown = k >= this.top && k < this.top + this.rows;
      item.row.hidden = !shown;
      item.row.style.top = `${y0 + (k - this.top) * ROW_PITCH}px`;
      const focused = k === index;
      // The original's handlers: light box and dark text, swapped while focused.
      item.box.style.background = focused ? item.dark : item.light;
      item.text.style.background = focused ? item.dark : item.light;
      const unavailable = !this.actions[item.name];
      item.text.style.color = focused ? item.light : unavailable ? LOCKED : item.dark;
    });
    this.cursor.style.transform = `translateY(${(index - this.top) * ROW_PITCH}px)`;
    this.arrows[0]!.hidden = this.top === 0;
    this.arrows[1]!.hidden = this.top + this.rows >= this.items.length;
    this.previews.forEach((p, k) => p.classList.toggle("shown", k === index));
  }

  private activate(): void {
    const item = this.items[this.focus];
    const action = item && this.actions[item.name];
    if (action) action();
  }

  show(): void {
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}
