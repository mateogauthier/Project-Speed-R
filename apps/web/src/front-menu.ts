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

import {
  detectFamily,
  glyphLabel,
  PadRepair,
  type AssetSource,
  type ControllerFamily,
  type GamepadSnapshot,
} from "@speed-r/engine";
import { menuText, type MenuWindow } from "@speed-r/formats";

/** The 4:3 screens' coordinate space (the background video's panel is 480 high). */
export const SCREEN_W = 640;
export const SCREEN_H = 480;
/** The colour the original's locked items take (their onlocked handlers). */
const LOCKED = "rgb(128 128 128 / 1)";
/** Ours: the distance between the list box's rows (each item is 33 high). */
const ROW_PITCH = 36;
/** Ours: the list box shows this many rows (its `num_display_objects`, read below, wins). */
const DEFAULT_ROWS = 5;

export type MenuCommand = "up" | "down" | "left" | "right" | "accept" | "back";

/** A front-end screen the keyboard and gamepad drive (the original's, or ours like the home). */
export interface MenuScreen {
  readonly element: HTMLElement;
  /** One menu command; false if the screen has no use for it. */
  command(command: MenuCommand): boolean;
  show(): void;
  hide(): void;
}

/** The screens built so far; the gamepad drives the one shown. */
const menuScreens: MenuScreen[] = [];

export function addMenuScreen(screen: MenuScreen): void {
  menuScreens.push(screen);
  startPadPolling();
}

const KEYS: Record<string, MenuCommand> = {
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Enter: "accept",
  " ": "accept",
  Escape: "back",
};

/**
 * Gamepad navigation (ours; the original's front-end action map isn't read): the d-pad or the
 * left stick moves, the bottom face button (A / ✕) accepts and the right one (B / ○) goes back,
 * on the standard mapping. A held direction repeats. When no screen is shown, the commands go to
 * the page as a `front-pad` event (the race setup uses accept and back).
 */
const PAD_BUTTONS: [number, MenuCommand][] = [
  [12, "up"],
  [13, "down"],
  [14, "left"],
  [15, "right"],
  [0, "accept"],
  [1, "back"],
];
const STICK_DEAD = 0.5;
const REPEAT_FIRST = 0.4;
const REPEAT_NEXT = 0.12;
let padPolling = false;

/**
 * The help prompts' button glyphs follow the last device used: Enter/Esc on the keyboard, the
 * pad's own buttons (A/B, ✕/○…, through the engine's glyph table) on a gamepad.
 */
let menuFamily: ControllerFamily = "keyboard";
const helpGlyphs: { el: HTMLElement; command: "accept" | "back" }[] = [];

function glyphText(command: "accept" | "back", family: ControllerFamily): string {
  if (family === "keyboard") return command === "back" ? "Esc" : "Enter";
  return glyphLabel({ device: "button", index: command === "back" ? 1 : 0 }, family);
}

/** A help prompt's glyph element, kept in step with the device in use. */
export function registerHelpGlyph(el: HTMLElement, command: "accept" | "back"): void {
  el.textContent = glyphText(command, menuFamily);
  el.className = `glyph ${menuFamily}`;
  helpGlyphs.push({ el, command });
}

export function setMenuFamily(family: ControllerFamily): void {
  if (family === menuFamily) return;
  menuFamily = family;
  for (const { el, command } of helpGlyphs) {
    el.textContent = glyphText(command, family);
    el.className = `glyph ${family}`;
  }
}

const padRepair = new PadRepair();

/** The connected pads, with the known browser mix-ups repaired (pad-repair.ts in engine). */
export function readGamepads(): (GamepadSnapshot | null)[] {
  return [...(navigator.getGamepads?.() ?? [])].map((p) => p && padRepair.repair(p));
}

/** Each pad's axes when first seen (`padCommands`). */
const padRest: Record<string, number[]> = {};

function padCommands(): Set<MenuCommand> {
  const held = new Set<MenuCommand>();
  for (const pad of readGamepads()) {
    if (!pad) continue;
    const before = held.size;
    for (const [button, command] of PAD_BUTTONS)
      if (pad.buttons[button]?.pressed) held.add(command);
    // An axis that rested off centre when the pad was first seen isn't a stick (pedals, other
    // devices that register as pads): it's left out (ours).
    const rest = (padRest[pad.id] ??= [...pad.axes]);
    const [x = 0, y = 0] = pad.axes.map((v, i) => (Math.abs(rest[i] ?? 0) > 0.5 ? 0 : v));
    if (x < -STICK_DEAD) held.add("left");
    if (x > STICK_DEAD) held.add("right");
    if (y < -STICK_DEAD) held.add("up");
    if (y > STICK_DEAD) held.add("down");
    if (held.size > before) setMenuFamily(detectFamily(pad.id));
  }
  return held;
}

function startPadPolling(): void {
  if (padPolling) return;
  padPolling = true;
  const since = new Map<MenuCommand, number>();
  const next = new Map<MenuCommand, number>();
  const poll = (now: number) => {
    const held = padCommands();
    for (const command of [...since.keys()]) if (!held.has(command)) since.delete(command);
    for (const command of held) {
      const t = now / 1000;
      let fire = false;
      if (!since.has(command)) {
        since.set(command, t);
        next.set(command, t + REPEAT_FIRST);
        fire = true;
      } else if (command !== "accept" && command !== "back" && t >= next.get(command)!) {
        next.set(command, t + REPEAT_NEXT);
        fire = true;
      }
      if (!fire) continue;
      const shown = menuScreens.find((m) => !m.element.hidden);
      if (shown) shown.command(command);
      else window.dispatchEvent(new CustomEvent("front-pad", { detail: command }));
    }
    requestAnimationFrame(poll);
  };
  requestAnimationFrame(poll);
}

export interface FrontMenuOptions {
  /** The screen's back action (Escape, B); none on the main and pause menus. */
  back?: () => void;
  /** Texts the screen shows for the focused item, by label window ("TrackEnvironmentName"). */
  labels?: (item: string) => Record<string, string>;
  /** The focused item's stat values (0 to 1), in the order of the screen's stat bars. */
  meters?: (item: string) => readonly number[];
  /** Windows left out, by the last part of their path (items of modes the port doesn't have). */
  omit?: string[];
}

export interface FrontMenuActions {
  /** Items the port has, by the window's last path part ("SinglePlayer", "Options"…). */
  [item: string]: (() => void) | undefined;
}

type Strings = Record<string, string>;

/** A comma-separated vector; missing components are 0. */
export const num = (s: string | undefined) => {
  const v = (s ?? "").split(",").map((x) => Number(x.trim()) || 0);
  while (v.length < 3) v.push(0);
  return v;
};
export const rgba = (s: string | undefined) => {
  const [r = 1, g = 1, b = 1, a = 1] = (s ?? "").split(",").map((x) => Number(x.trim()));
  return `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)} / ${a})`;
};

export async function json<T>(assets: AssetSource, path: string): Promise<T> {
  return JSON.parse(new TextDecoder().decode(await assets.read(path))) as T;
}

/**
 * The original's languages: its string tables (ui/language/<file>.strings.json, and
 * speech_strings_<file> for the rivals' lines), each named in its own language (ours).
 */
export const LANGUAGES = [
  { file: "american", name: "English (US)" },
  { file: "english", name: "English (UK)" },
  { file: "spanishamerican", name: "Español (Latinoamérica)" },
  { file: "spanish", name: "Español (España)" },
  { file: "french", name: "Français" },
  { file: "frenchcanadian", name: "Français (Canada)" },
  { file: "german", name: "Deutsch" },
  { file: "italian", name: "Italiano" },
  { file: "dutch", name: "Nederlands" },
  { file: "portuguese", name: "Português" },
] as const;

export type Language = (typeof LANGUAGES)[number]["file"];

const LANGUAGE_KEY = "speed-r.language";

/**
 * The language chosen in the options, else one for the browser's (ours): its first language the
 * game has, Latin American Spanish for any Spanish, else American English.
 */
export function currentLanguage(): Language {
  const saved = localStorage.getItem(LANGUAGE_KEY);
  const known = LANGUAGES.find((l) => l.file === saved);
  if (known) return known.file;
  const browser: Record<string, Language> = {
    "en-gb": "english",
    "es-es": "spanish",
    "fr-ca": "frenchcanadian",
    en: "american",
    es: "spanishamerican",
    fr: "french",
    de: "german",
    it: "italian",
    nl: "dutch",
    pt: "portuguese",
  };
  for (const l of navigator.languages) {
    const tag = l.toLowerCase();
    const match = browser[tag] ?? browser[tag.split("-")[0]!];
    if (match) return match;
  }
  return "american";
}

export function setLanguage(language: Language): void {
  localStorage.setItem(LANGUAGE_KEY, language);
}

/** The current language's string table. */
export async function loadStrings(assets: AssetSource): Promise<Strings> {
  return json<Strings>(assets, `ui/language/${currentLanguage()}.strings.json`);
}

export class FrontMenu implements MenuScreen {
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
  /** A carousel screen's items, its geometry and its text labels (e.g. the track's name). */
  private slides: { name: string; el: HTMLDivElement }[] = [];
  private slide = { x: 0, y: 0, separation: 0, sideScale: 1, shown: 3, wrap: false };
  private labelEls = new Map<string, HTMLDivElement>();
  /** The stat bars (the character screen's pies), filled by `meters`. */
  private meterEls: HTMLImageElement[] = [];

  private constructor(
    private readonly actions: FrontMenuActions,
    /** The screen's back action (Escape); none on the main menu. */
    private readonly back?: () => void,
    /** Texts the screen shows for the focused item, by label window ("TrackEnvironmentName"). */
    private readonly labels?: (item: string) => Record<string, string>,
    /** The focused item's stat values (0 to 1), in the order of the screen's stat bars. */
    private readonly meters?: (item: string) => readonly number[],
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
    options: FrontMenuOptions = {},
  ): Promise<FrontMenu> {
    const { back, labels, meters, omit = [] } = options;
    const menu = new FrontMenu(actions, back, labels, meters);
    const [all, textures, strings] = await Promise.all([
      json<MenuWindow[]>(assets, `ui/menus/${screen}.json`),
      json<Record<string, string>>(assets, "ui/menus/textures-4x3.json"),
      loadStrings(assets),
    ]);
    const windows = all.filter((w) => !omit.includes(w.path.split("/").at(-1)!));
    // A screen with no background of its own (the pause menu) is drawn over the game.
    if (!windows.some((w) => /\/(BgVideo|BG|BGImage)$/.test(w.path))) {
      menu.element.classList.add("over-game");
    }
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

    // Where the original plays its background video (`background_loop`, ui/video/
    // greyscale_loop.bik: light grey motion-blurred rays from a vanishing point, a 10 s loop) with
    // its tint multiplied over it (`BLEND_MULTIPLY`, the colour at its alpha). Ours: the video is
    // drawn as CSS rays like its frames (not decoded), the tint multiplied as the original's.
    const bg = by.get("BgVideo");
    if (bg) {
      const [x, y] = pos("BgVideo");
      const tint = bg.widgets.find((w) => w.type === "GbMabUIImageWidget");
      const [w, h] = num(tint?.properties.dimensions);
      const panel = at(document.createElement("div"), x!, y!);
      panel.className = "front-video";
      panel.style.width = `${w}px`;
      panel.style.height = `${h}px`;
      const rays = document.createElement("div");
      rays.className = "front-video-rays";
      const multiply = document.createElement("div");
      multiply.className = "front-video-tint";
      const [r = 1, g = 1, b = 1, a = 1] = (tint?.properties.colour ?? "")
        .split(",")
        .map((v) => Number(v.trim()));
      multiply.style.background = `rgb(${Math.round(r * 255)} ${Math.round(g * 255)} ${Math.round(b * 255)})`;
      multiply.style.opacity = String(a);
      panel.append(rays, multiply);
    }

    // Plain image labels (the logo, a background in tiles): each image at the window's position
    // plus its own, in file order. The windows handled below are left out.
    // CharacterStats: drawn with the carousel (its bars follow the focused item).
    const special =
      /^(Arrow|MousePointer|BgVideo|Model|BGModel|Breadcrumb|MenuTitle|SelectionBox|CharacterStats)/;
    for (const [key, w] of by) {
      if (w.className !== "MabUIBaseLabel" || key.includes("/") || special.test(key)) continue;
      const [x, y] = pos(key);
      for (const widget of w.widgets) {
        const url = await this.image(assets, textures, widget.properties.image_file);
        if (!url) continue;
        const [ox, oy] = num(widget.properties.relative_position);
        const img = at(document.createElement("img"), x! + ox!, y! + oy!) as HTMLImageElement;
        img.src = url;
      }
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

    // A carousel screen (track, track type) instead of a list.
    const carousel = windows.find((w) => w.className === "SRUICarouselContainer");
    if (carousel) await this.buildCarousel(assets, windows, textures, strings, carousel, at, pos);

    // The list box: the cursor (a red square with the arrow) and the items.
    const box = by.get("SelectionBox");
    if (box) await this.buildList(assets, windows, textures, strings, box, at, pos);
    // The help line: the prompts (back, confirm), dark text on light boxes, in a row from the
    // container's position; a lone right-justified prompt ends at its own offset.
    const helps = windows.filter(
      (w) => w.className === "SRUIHelpText" && w.path.includes("/HelpText/"),
    );
    if (helps.length) {
      const [hx, hy] = pos("HelpText");
      // An auto-spacing container lays its prompts out in a row; otherwise each prompt sits at
      // its own offset, a right-justified one ending there.
      const container = by.get("HelpText");
      const auto = container?.className === "SRUIAutoSpacingContainer";
      const row = auto ? at(document.createElement("div"), hx!, hy!) : undefined;
      if (row) {
        row.className = "front-help-row";
        row.style.gap = `${Number(container?.properties.separation) || 10}px`;
      }
      for (const help of helps) {
        const el = document.createElement("div");
        el.className = "front-help";
        el.style.color = rgba(help.properties.text_colour);
        el.style.background = rgba(help.properties.bg_colour);
        const label = document.createElement("span");
        label.textContent = menuText(help.properties.text ?? "", strings);
        const glyph = document.createElement("span");
        // The original's accept and return actions, as the device in use shows them (ours).
        registerHelpGlyph(
          glyph,
          /RETURN|BACK|CANCEL/.test(help.properties.icon ?? "") ? "back" : "accept",
        );
        if (help.properties.icon_side === "right") el.append(label, glyph);
        else el.append(glyph, label);
        if (row) {
          row.append(el);
          continue;
        }
        const [ox, oy] = num(help.properties.relative_position);
        at(el, hx! + ox!, hy! + oy!);
        if (help.properties.base_flags?.includes("right_justify")) {
          el.style.transform = "translateX(-100%)";
        }
      }
    }

    this.setFocus(0);
    this.fit();
    window.addEventListener("resize", () => this.fit());
    window.addEventListener(
      "keydown",
      (e) => {
        // A key another screen already used (e.g. the Enter that opened this one) isn't ours.
        if (this.element.hidden || e.defaultPrevented) return;
        const command = KEYS[e.key];
        if (command) setMenuFamily("keyboard");
        if (command && this.command(command)) e.preventDefault();
        // Capture: before the driving controls, which mark the keys they're bound to as used.
      },
      true,
    );
    addMenuScreen(this);
  }

  /** One menu command from the keyboard or a gamepad; false if this screen has no use for it. */
  command(command: MenuCommand): boolean {
    if (this.slides.length) {
      if (command === "left" || command === "right") this.step(command === "left" ? -1 : 1);
      else if (command === "up" || command === "down") return false;
    } else if (command === "down") {
      this.setFocus(Math.min(this.focus + 1, this.items.length - 1));
    } else if (command === "up") this.setFocus(Math.max(this.focus - 1, 0));
    else if (command === "left" || command === "right") return false;
    if (command === "accept") this.activate();
    if (command === "back") {
      if (!this.back) return false;
      this.back();
    }
    return true;
  }

  /**
   * A carousel (`SRUICarouselContainer`): the focused item at the container's position at full
   * scale, its neighbours `custom_separation` to each side at `first_degree_scale`, wrapping when
   * the container says so; left and right arrows; and the label windows the caller fills.
   */
  private async buildCarousel(
    assets: AssetSource,
    windows: MenuWindow[],
    textures: Record<string, string>,
    strings: Strings,
    container: MenuWindow,
    at: (el: HTMLElement, x: number, y: number) => HTMLElement,
    pos: (key: string) => number[],
  ): Promise<void> {
    const p = container.properties;
    const [x, y] = num(p.relative_position);
    this.slide = {
      x: x!,
      y: y!,
      separation: Number(p.custom_separation) || 114,
      sideScale: Number(p.first_degree_scale) || 0.6,
      shown: Number(p.num_display_objects) || 3,
      wrap: (p.base_flags ?? "").includes("wrap_selections"),
    };
    for (const w of windows.filter((w) => w.className === "SRUICarouselItem")) {
      const el = at(document.createElement("div"), x!, y!) as HTMLDivElement;
      el.className = "front-slide";
      for (const widget of w.widgets) {
        const url = await this.image(assets, textures, widget.properties.image_file);
        if (!url) continue;
        const img = document.createElement("img");
        img.src = url;
        el.append(img);
      }
      const name = w.path.split("/").at(-1)!;
      if (!this.actions[name]) el.classList.add("unavailable");
      const index = this.slides.length;
      el.addEventListener("click", () =>
        index === this.focus ? this.activate() : this.setFocus(index),
      );
      this.slides.push({ name, el });
    }
    // Left and right arrows: a white box with the black arrow, the left one turned (ours).
    for (const [key, turn] of [
      ["ArrowLeft", 180],
      ["ArrowRight", 0],
    ] as const) {
      const w = windows.find((w) => w.path.endsWith(`/${key}`));
      if (!w) continue;
      const [ax, ay] = pos(key);
      const [box, arrow] = w.widgets;
      const [bw, bh] = num(box?.properties.dimensions);
      const el = at(document.createElement("div"), ax!, ay!) as HTMLDivElement;
      el.className = "front-arrow";
      el.style.width = `${bw || 24}px`;
      el.style.height = `${bh || 32}px`;
      el.style.transform = `rotate(${turn}deg)`;
      const url = await this.image(assets, textures, arrow?.properties.image_file);
      if (url) {
        const img = document.createElement("img");
        img.src = url;
        el.append(img);
      }
      el.addEventListener("click", () => this.step(key === "ArrowLeft" ? -1 : 1));
    }
    // The text labels (track name, track type): white text centred on their position (ours).
    for (const w of windows.filter((w) => /Name$/.test(w.path))) {
      const [lx, ly] = pos(w.path.split("/").slice(2).join("/"));
      const el = at(document.createElement("div"), lx!, ly!) as HTMLDivElement;
      el.className = "front-label";
      el.style.color = rgba(w.widgets[0]?.properties.colour);
      this.labelEls.set(w.path.split("/").at(-1)!, el);
    }
    // The stats (CharacterStats): each caption and bar centred on its offset (alignment 0.5). The
    // bar is cut to the item's value (ours: how the original fills its pies isn't read).
    const stats = windows.find((w) => w.path.endsWith("/CharacterStats"));
    if (stats && this.meters) {
      const [sx, sy] = pos("CharacterStats");
      for (const widget of stats.widgets) {
        const [ox, oy] = num(widget.properties.relative_position);
        const url = await this.image(assets, textures, widget.properties.image_file);
        if (url) {
          const img = at(document.createElement("img"), sx! + ox!, sy! + oy!) as HTMLImageElement;
          img.src = url;
          img.className = "front-meter";
          this.meterEls.push(img);
        } else if (widget.properties.text_string) {
          const el = at(document.createElement("div"), sx! + ox!, sy! + oy!);
          el.className = "front-stat";
          el.style.color = rgba(widget.properties.colour);
          el.textContent = menuText(widget.properties.text_string, strings);
        }
      }
    }
  }

  /** Moves the carousel's focus by one, wrapping if the screen does. */
  private step(by: number): void {
    const n = this.slides.length;
    let next = this.focus + by;
    if (this.slide.wrap) next = (next + n) % n;
    else next = Math.max(0, Math.min(n - 1, next));
    this.setFocus(next);
  }

  /** The list box, its up and down arrows and the items' previews. */
  private async buildList(
    assets: AssetSource,
    windows: MenuWindow[],
    textures: Record<string, string>,
    strings: Strings,
    box: MenuWindow,
    at: (el: HTMLElement, x: number, y: number) => HTMLElement,
    pos: (key: string) => number[],
  ): Promise<void> {
    const by = new Map(windows.map((w) => [w.path.split("/").slice(2).join("/"), w]));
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
    if (this.slides.length) {
      this.placeSlides();
      return;
    }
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

  /** The carousel around its focused item, and the labels for it. */
  private placeSlides(): void {
    const n = this.slides.length;
    const { separation, sideScale, shown, wrap } = this.slide;
    const half = Math.floor(shown / 2);
    this.slides.forEach((s, k) => {
      let d = k - this.focus;
      if (wrap) d = ((((d + n / 2) % n) + n) % n) - n / 2;
      const visible = Math.abs(d) <= half;
      s.el.hidden = !visible;
      const scale = d === 0 ? 1 : sideScale;
      s.el.style.transform = `translate(-50%, -50%) translateX(${d * separation}px) scale(${scale})`;
      s.el.style.zIndex = String(10 - Math.abs(Math.round(d)));
      s.el.classList.toggle("focused", d === 0);
    });
    const name = this.slides[this.focus]!.name;
    const texts = this.labels?.(name) ?? {};
    for (const [key, el] of this.labelEls) el.textContent = texts[key] ?? "";
    const values = this.meters?.(name) ?? [];
    this.meterEls.forEach((img, k) => {
      const v = Math.max(0, Math.min(1, values[k] ?? 0));
      img.style.clipPath = `inset(0 ${(1 - v) * 100}% 0 0)`;
    });
  }

  private activate(): void {
    if (this.slides.length) {
      this.actions[this.slides[this.focus]!.name]?.();
      return;
    }
    const item = this.items[this.focus];
    const action = item && this.actions[item.name];
    if (action) action();
  }

  show(): void {
    // The labels may depend on an earlier screen's choice (the track's name on the type screen).
    if (this.slides.length) this.placeSlides();
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }
}
