// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's race HUD, built from its screen definition (ui/menus/game_hud_4x3.json): the
 * position box (`Pos3`), the lap counter (`LapCounter`) and the speedometer (`Speedo3`) at their
 * places on the 640 × 480 screen, with their images, text colours and alignments. What goes in
 * each follows the player HUD updater (`SRHUDUpdaterPlayer`): position "/count", lap "/laps", the
 * speed as three digits, the boost and health curves as fill ratios, one glyph per stored boost,
 * the low-health and boost glyphs, and "new best lap" for 10 s. Ours: the fonts (CSS; the
 * original's font atlases aren't extracted), how far a curve shows for a ratio (clipped from
 * the bottom, or from the left for the top arc), the speed arc's scale (the class's top speed)
 * and the gear under the units, where the original's label isn't read.
 */

import type { AssetSource } from "@speed-r/engine";
import { menuText, type MenuWindow } from "@speed-r/formats";
import { SCREEN_H, SCREEN_W, json, loadStrings, num, rgba } from "./front-menu.ts";

/** What the HUD shows, per frame. */
export interface HudValues {
  place: number;
  racers: number;
  lap: number;
  laps: number;
  /** In the shown units (km/h). */
  speed: number;
  /** 0 to 1: speed over the class's top speed (ours). */
  speedRatio: number;
  boostRatio: number;
  healthRatio: number;
  lowHealth: boolean;
  boosts: number;
  gear: number;
  /** A new best lap was set in the last 10 s. */
  newBest: boolean;
  /** The player's car is going the wrong way (the race's own test). */
  wrongWay: boolean;
  /** The final lap has just started (shown for a few seconds). */
  finalLap: boolean;
  /** The split-time list's rows, top first (at most four). */
  splits: SplitRow[];
  /** The player's car-fu points (`CarFuPoints`). */
  points: number;
  /** The finish notice (`PlayerWins`) while it shows: whether the player won, and the winner. */
  wins: { player: boolean; winner: string } | null;
}

type Widget = MenuWindow["widgets"][number];

/** One row of the split-time list. */
export interface SplitRow {
  name: string;
  place: number;
  /** The player's race time, or a rival's gap to the player ("" when there's none yet). */
  time: string;
  player: boolean;
  /** The driver's two-letter code: its portrait is `hud_splittime_<code>`. */
  code?: string;
}

interface SplitRowElements {
  box: HTMLElement;
  bg: HTMLElement;
  face: HTMLElement;
  name: HTMLElement;
  place: HTMLElement;
  time: HTMLElement;
  player: string;
  other: string;
}

/** The split-time list's rows (its template is repeated this many times). */
const SPLIT_ROWS = 4;

/**
 * Ours: a font named for size N (`bullet_sc_alt_48`) is drawn this much smaller in CSS, so the
 * digits keep to their boxes as the original's atlas glyphs do (its cells hold more than the caps).
 */
const FONT_FIT = 0.72;

/**
 * The health curve is grey and tinted each frame by the health ratio (`0x0042b540`): green above
 * 0.7 (`0x005ebf40`), yellow above 0.3 (`0x005ec024`), red at or below (colours from
 * `0x005ec27c`…`0x005ec290`, alpha 1).
 */
const HEALTH_CURVE = "hud3_speedo_curve_right";
const HEALTH_HIGH = 0.7;
const HEALTH_MID = 0.3;
const HEALTH_COLOUR = "rgb(30 169 44)";
const MID_HEALTH_COLOUR = "rgb(255 246 47)";
const LOW_HEALTH_COLOUR = "rgb(227 0 0)";

function healthColour(ratio: number): string {
  if (ratio > HEALTH_HIGH) return HEALTH_COLOUR;
  return ratio > HEALTH_MID ? MID_HEALTH_COLOUR : LOW_HEALTH_COLOUR;
}

/**
 * The HUD's pulse (`0x00489910`, its wave a fast sine approximation, `0x0048ad20`): `base +
 * amplitude · (sin(2π · t / period) · 0.5 + 0.5)`. With low health the player updater pulses the
 * health curve and the low-health glyph with period 0.5 s, base 0.25 and amplitude 0.75
 * (`0x0042b540`); ours: as their opacity, on the page's clock.
 */
/** How long the boost glyph pulses after a new boost (s, `0x0042b540`: GLYPH_BOOSTREADY_TIMER). */
const BOOST_FLASH = 1;

function pulse(t: number, period: number, base: number, amplitude: number): number {
  return base + amplitude * (Math.sin((2 * Math.PI * t) / period) * 0.5 + 0.5);
}

export class OriginalHud {
  readonly element = document.createElement("div");
  private readonly stage = document.createElement("div");
  private readonly texts = new Map<string, HTMLElement>();
  private readonly clips = new Map<string, HTMLElement>();
  private readonly glyphs = new Map<string, HTMLElement>();
  private readonly urls: string[] = [];
  private readonly splitRows: SplitRowElements[] = [];
  private splitColours = { first: "", notFirst: "" };
  private wins: HTMLElement | null = null;
  private assets: AssetSource | null = null;
  private textures: Record<string, string> = {};
  private portraitLayout: MenuWindow[] = [];
  private readonly images = new Map<string, Promise<string>>();
  private speech: { box: HTMLElement; face: HTMLImageElement; text: HTMLElement } | null = null;
  private speechTimer = 0;

  /** An image by texture name (the texture map) or by asset path, as an object URL ("" if none). */
  private imageUrl(nameOrPath: string): Promise<string> {
    let url = this.images.get(nameOrPath);
    if (!url) {
      const path = this.textures[nameOrPath] ?? nameOrPath;
      url = (this.assets?.read(path) ?? Promise.reject(new Error("no assets")))
        .then((data) => {
          const u = URL.createObjectURL(new Blob([data], { type: "image/png" }));
          this.urls.push(u);
          return u;
        })
        .catch(() => "");
      this.images.set(nameOrPath, url);
    }
    return url;
  }

  /**
   * A car-fu hit's popup over the middle of the screen: the move's name (`game/fx/hdt*`) and its
   * score (`hdt<n>p`), popping in and fading. Ours: where, how long (1.2 s) and how it moves, and
   * the score rounded down to the nearest popup.
   */
  popup(kind: number, score: number): void {
    const names: Record<number, string> = {
      0: "hdtshunt",
      1: "hdtsdown",
      2: "hdtttoss",
      3: "hdthspin",
      4: "hdtbbash",
      5: "hdtrhuse",
      6: "hdtspin",
      7: "hdttrpdo",
      9: "hdtcarfu",
    };
    const points = [1000, 500, 250, 100, 50].find((n) => score >= n) ?? 50;
    const box = document.createElement("div");
    box.className = "original-hud-popup";
    this.stage.append(box);
    for (const file of [names[kind] ?? "hdtcarfu", `hdt${points}p`]) {
      const img = new Image();
      box.append(img);
      void this.imageUrl(`game/fx/${file}.png`).then((url) => {
        if (url) img.src = url;
        else img.remove();
      });
    }
    setTimeout(() => box.remove(), 1200);
  }

  /**
   * A rival's line: its portrait in the angled box and the subtitle beside it, at the places of
   * `game_hud_portraits_4x3` (PortraitLeft). Ours: one line at a time, shown 3 s.
   */
  say(vehicleId: string, text: string): void {
    if (!this.speech) {
      const left = this.portraitLayout.find((w) => w.path.endsWith("/PortraitLeft"));
      const at = (i: number) => num(left?.widgets[i]?.properties.relative_position);
      const box = document.createElement("div");
      box.className = "original-hud-speech";
      const band = document.createElement("div");
      band.className = "original-hud-speech-band";
      const [bx, by] = at(1);
      band.style.left = `${bx}px`;
      band.style.top = `${by}px`;
      const textEl = document.createElement("div");
      textEl.className = "original-hud-speech-text";
      const [tx, ty] = at(3);
      textEl.style.left = `${tx}px`;
      textEl.style.top = `${ty}px`;
      const frame = new Image();
      const face = new Image();
      const [fx2, fy2] = at(4);
      for (const img of [frame, face]) {
        img.className = "original-hud-speech-face";
        img.style.left = `${fx2}px`;
        img.style.top = `${fy2}px`;
      }
      void this.imageUrl("portrait_bg_rival").then((url) => url && (frame.src = url));
      box.append(band, frame, face, textEl);
      this.stage.append(box);
      this.speech = { box, face, text: textEl };
    }
    const { box, face, text: textEl } = this.speech;
    textEl.textContent = text;
    face.removeAttribute("src");
    void this.imageUrl(`portrait_${vehicleId}`).then((url) => url && (face.src = url));
    box.style.visibility = "visible";
    clearTimeout(this.speechTimer);
    this.speechTimer = window.setTimeout(() => (box.style.visibility = "hidden"), 3000);
  }

  private winTexts = { win: "", other: "" };
  private readonly portraits = new Map<string, string>();
  private loadPortrait: (code: string) => void = () => {};
  private lastBoosts = 0;
  private boostFlashUntil = 0;

  /**
   * The finish notice (`PlayerWins`, set by `0x0042a950`): [ID_YOU_WIN] when the player won, else
   * [ID_XXX_WINS] with the winner's name (the original's `GMUI_GetWinningDriverName()`; ours: the
   * car's name), in its 300 × 100 box, centred. Ours: showing it when the player finishes (the
   * original's trigger, event 6 of `0x0042ad90`, isn't read) and without its keyframed entry.
   */
  private addWins(win: MenuWindow, strings: Record<string, string>): void {
    const widget = win.widgets[0];
    if (!widget) return;
    const [x, y] = num(win.properties.relative_position);
    const [w, h] = num(widget.properties.dimensions);
    const el = this.text("PlayerWins", widget, 0, 0, strings);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    el.style.width = `${w || 300}px`;
    el.style.height = `${h || 100}px`;
    el.style.transform = "";
    el.style.display = "flex";
    el.style.alignItems = "center";
    el.style.justifyContent = "center";
    el.style.textAlign = "center";
    el.style.whiteSpace = "pre-line";
    this.stage.append(el);
    this.wins = el;
    this.winTexts = {
      win: strings.YOU_WIN ?? "You Win",
      other: (strings.XXX_WINS ?? "[GMUI_GetWinningDriverName()]\\nWins").replace(/\\n/g, "\n"),
    };
  }

  /**
   * The split-time list (`SplitTimes`, an `SRUISplitTimeContainer`): rows of the template
   * `SplitTimes/1` every `vertical_spacing` down, the player's row on its own image tinted by
   * `colour_player_first` / `colour_player_not_first`, the others on `hud_splittime_other`.
   */
  private async addSplits(
    assets: AssetSource,
    list: MenuWindow,
    row: MenuWindow,
    textures: Record<string, string>,
  ): Promise<void> {
    const load = async (name: string) => {
      const path = textures[name];
      if (!path) return "";
      const url = URL.createObjectURL(new Blob([await assets.read(path)], { type: "image/png" }));
      this.urls.push(url);
      return url;
    };
    const [player, other, portrait] = await Promise.all([
      load("hud_splittime_player"),
      load("hud_splittime_other"),
      load("hud_splittime_SP"),
    ]);
    // Each driver's portrait (`hud_splittime_<code>`), loaded the first time a row needs it.
    this.portraits.set("SP", portrait);
    this.loadPortrait = (code) => {
      this.portraits.set(code, "");
      void load(`hud_splittime_${code}`).then((url) => this.portraits.set(code, url));
    };
    const rgb = (s: string | undefined) => `rgb(${(s ?? "255,255,255").split(",").join(" ")})`;
    this.splitColours = {
      first: rgb(list.properties.colour_player_first),
      notFirst: rgb(list.properties.colour_player_not_first),
    };
    const [lx, ly] = num(list.properties.relative_position);
    const pitch = Number(list.properties.vertical_spacing) || 40;
    const texts = row.widgets.filter((w) => w.type !== "GbMabUIImageWidget");
    const at = (w: Widget | undefined) => num(w?.properties.relative_position);
    for (let i = 0; i < SPLIT_ROWS; i++) {
      const box = document.createElement("div");
      box.style.left = `${lx}px`;
      box.style.top = `${ly! + i * pitch}px`;
      const bg = document.createElement("div");
      bg.className = "original-hud-image split-bg";
      const face = document.createElement("div");
      face.className = "original-hud-image";
      const [px, py] = at(row.widgets.find((w) => w.properties.image_file === "hud_splittime_SP"));
      face.style.left = `${px}px`;
      face.style.top = `${py}px`;
      face.style.width = face.style.height = "64px";
      face.style.backgroundImage = `url(${portrait})`;
      box.append(bg, face);
      const [name, place, time] = texts.map((w, k) => {
        const [x, y] = at(w);
        return box.appendChild(this.text(`split.${i}.${k}`, w, x!, y!, {}));
      });
      this.stage.append(box);
      this.splitRows.push({
        box,
        bg,
        face,
        name: name!,
        place: place!,
        time: time!,
        player,
        other,
      });
    }
  }

  static async create(assets: AssetSource): Promise<OriginalHud> {
    const hud = new OriginalHud();
    const [windows, textures, strings] = await Promise.all([
      json<MenuWindow[]>(assets, "ui/menus/game_hud_4x3.json"),
      json<Record<string, string>>(assets, "ui/menus/textures-4x3.json"),
      loadStrings(assets),
    ]);
    const by = new Map(windows.map((w) => [w.path.split("/").at(-1)!, w]));
    hud.assets = assets;
    hud.textures = textures;
    hud.portraitLayout = await json<MenuWindow[]>(
      assets,
      "ui/menus/game_hud_portraits_4x3.json",
    ).catch(() => []);
    for (const name of ["Pos3", "LapCounter", "Speedo3", "WrongWay", "FinalLap", "CarFuPoints"]) {
      const w = by.get(name);
      if (w) await hud.addWindow(assets, name, w, textures, strings);
    }
    const list = by.get("SplitTimes");
    const row = windows.find((w) => w.path.endsWith("/SplitTimes/1"));
    if (list && row) await hud.addSplits(assets, list, row, textures);
    const wins = by.get("PlayerWins");
    if (wins) hud.addWins(wins, strings);
    hud.labels({
      lap: strings.LAP ?? "Lap",
      kmh: strings.HUD_KMH ?? "km/h",
      finalLap: strings.FINAL_LAP ?? "Final Lap",
    });
    hud.fit();
    addEventListener("resize", () => hud.fit());
    return hud;
  }

  private constructor() {
    this.element.className = "original-hud";
    this.stage.className = "original-hud-stage";
    this.stage.style.width = `${SCREEN_W}px`;
    this.stage.style.height = `${SCREEN_H}px`;
    this.element.append(this.stage);
  }

  private async addWindow(
    assets: AssetSource,
    name: string,
    win: MenuWindow,
    textures: Record<string, string>,
    strings: Record<string, string>,
  ): Promise<void> {
    const [wx, wy] = num(win.properties.relative_position);
    const box = document.createElement("div");
    box.style.left = `${wx}px`;
    box.style.top = `${wy}px`;
    this.stage.append(box);
    let textIndex = 0;
    for (const widget of win.widgets) {
      const p = widget.properties;
      const [x, y] = num(p.relative_position);
      if (widget.type === "MabUITextWidget") {
        box.append(this.text(`${name}.${textIndex++}`, widget, x!, y!, strings));
        continue;
      }
      const file = p.image_file;
      const path = file ? textures[file] : undefined;
      if (!path) continue;
      const url = URL.createObjectURL(new Blob([await assets.read(path)], { type: "image/png" }));
      this.urls.push(url);
      const el = document.createElement("div");
      el.className = "original-hud-image";
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      const img = new Image();
      await new Promise<void>((done) => {
        img.onload = img.onerror = () => done();
        img.src = url;
      });
      el.style.width = `${img.naturalWidth}px`;
      el.style.height = `${img.naturalHeight}px`;
      if (p.colour || file === HEALTH_CURVE) {
        // A tinted grey image: the colour through the image's shape (the health curve's colour
        // is set each frame).
        el.style.backgroundColor = p.colour ? rgba(p.colour) : HEALTH_COLOUR;
        el.style.maskImage = `url(${url})`;
      } else {
        el.style.backgroundImage = `url(${url})`;
      }
      const [ax] = num(p.alignment);
      if (ax) el.style.transform = `translateX(${-ax! * 100}%)`;
      box.append(el);
      if (widget.type === "SRUIImageGradientWidget") this.clips.set(file!, el);
      else this.glyphs.set(file!, el);
    }
  }

  private text(key: string, widget: Widget, x: number, y: number, strings: Record<string, string>) {
    const p = widget.properties;
    const el = document.createElement("span");
    el.className = "original-hud-text";
    const size = Number(/(\d+)$/.exec(p.font_name ?? "")?.[1] ?? 20);
    el.style.fontSize = `${size * FONT_FIT * (Number(p.text_scale) || 1)}px`;
    el.style.color = rgba(p.colour);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
    const [ax = 0, ay = 0] = num(p.alignment);
    el.style.transform = `translate(${-ax * 100}%, ${-ay * 100}%)`;
    el.textContent = p.text_string ? menuText(p.text_string, strings) : "";
    this.texts.set(key, el);
    return el;
  }

  private set(key: string, text: string): void {
    const el = this.texts.get(key);
    if (el && el.textContent !== text) el.textContent = text;
  }

  /** Shows `ratio` of a curve: from the bottom up, or from the left for the top arc. */
  private fill(file: string, ratio: number, fromLeft = false): void {
    const el = this.clips.get(file);
    if (!el) return;
    const cut = `${((1 - Math.max(0, Math.min(1, ratio))) * 100).toFixed(1)}%`;
    el.style.clipPath = fromLeft ? `inset(0 ${cut} 0 0)` : `inset(${cut} 0 0 0)`;
  }

  private show(file: string, on: boolean): void {
    const el = this.glyphs.get(file);
    if (el) el.style.visibility = on ? "visible" : "hidden";
  }

  update(v: HudValues): void {
    // Pos3: the label, the place (right-aligned) and "/count" (left-aligned).
    this.set("Pos3.1", String(v.place));
    this.set("Pos3.2", `/${v.racers}`);
    // LapCounter: the label, then the lap and "/laps" (its first pair; the others are the
    // two-digit layouts, left empty).
    this.set("LapCounter.0", this.texts.get("LapCounter.0")?.dataset.label ?? "");
    this.set("LapCounter.2", String(v.lap));
    this.set("LapCounter.3", `/${v.laps}`);
    // Speedo3: three digits, the units, and (ours) the gear.
    this.set("Speedo3.0", String(Math.min(999, Math.round(v.speed))).padStart(3, "0"));
    this.set("Speedo3.2", `${v.gear}`);
    this.set("Speedo3.3", v.newBest ? (this.texts.get("Speedo3.3")?.dataset.label ?? "") : "");
    this.fill("hud3_speedo_curve_left", v.boostRatio);
    this.fill("hud3_speedo_curve_right", v.healthRatio);
    this.fill("hud3_speedo_curve_top", v.speedRatio, true);
    for (let i = 1; i <= 4; i++) this.show(`hud3_speedo_boost${i}`, v.boosts >= i);
    this.show("hud3_speedo_glyph_lowhp", v.lowHealth);
    const health = this.clips.get(HEALTH_CURVE);
    if (health) health.style.backgroundColor = healthColour(v.healthRatio);
    const glow = v.lowHealth ? pulse(performance.now() / 1000, 0.5, 0.25, 0.75).toFixed(2) : "1";
    for (const el of [health, this.glyphs.get("hud3_speedo_glyph_lowhp")]) {
      if (el && el.style.opacity !== glow) el.style.opacity = glow;
    }
    // The boost glyph: steady, and pulsing for 1 s after the bar becomes a boost (`+0x60`, the
    // timer GLYPH_BOOSTREADY_TIMER in `0x0042b540`); ours: a new boost seen as the count going up.
    const now = performance.now() / 1000;
    if (v.boosts > this.lastBoosts) this.boostFlashUntil = now + BOOST_FLASH;
    this.lastBoosts = v.boosts;
    const boostGlyph = this.glyphs.get("hud3_speedo_glyph_boost");
    if (boostGlyph) {
      const a = now < this.boostFlashUntil ? pulse(now, 0.5, 0.25, 0.75).toFixed(2) : "1";
      if (boostGlyph.style.opacity !== a) boostGlyph.style.opacity = a;
    }
    this.show("hud3_speedo_glyph_flag", v.newBest);
    // The race's notices: wrong way (`WrongWay`) and the final lap (`FinalLap`, mid-screen).
    this.set("WrongWay.0", v.wrongWay ? (this.texts.get("WrongWay.0")?.dataset.label ?? "") : "");
    this.set("FinalLap.0", v.finalLap ? (this.texts.get("FinalLap.0")?.dataset.label ?? "") : "");
    this.set("CarFuPoints.1", v.points.toLocaleString("en-US"));
    if (this.wins) {
      const text = !v.wins
        ? ""
        : v.wins.player
          ? this.winTexts.win
          : this.winTexts.other.replace("[GMUI_GetWinningDriverName()]", v.wins.winner);
      if (this.wins.textContent !== text) this.wins.textContent = text;
    }
    this.splitRows.forEach((el, i) => {
      const row = v.splits[i];
      el.box.style.visibility = row ? "visible" : "hidden";
      if (!row) return;
      const look = row.player
        ? `${row.place === 1 ? this.splitColours.first : this.splitColours.notFirst}|${el.player}`
        : `|${el.other}`;
      if (el.bg.dataset.look !== look) {
        el.bg.dataset.look = look;
        const [tint, url] = look.split("|");
        el.bg.style.backgroundImage = `url(${url})`;
        el.bg.style.backgroundColor = tint || "";
        el.bg.style.maskImage = tint ? `url(${url})` : "";
        el.bg.style.backgroundBlendMode = tint ? "multiply" : "";
      }
      // The driver's portrait (the player's default is Speed Racer's).
      const code = row.code ?? (row.player ? "SP" : undefined);
      if (code && !this.portraits.has(code)) this.loadPortrait(code);
      const face = code ? (this.portraits.get(code) ?? "") : "";
      el.face.style.visibility = face ? "inherit" : "hidden";
      if (face && el.face.dataset.url !== face) {
        el.face.dataset.url = face;
        el.face.style.backgroundImage = `url(${face})`;
      }
      if (el.name.textContent !== row.name) el.name.textContent = row.name;
      const place = `${row.place}:`;
      if (el.place.textContent !== place) el.place.textContent = place;
      if (el.time.textContent !== row.time) el.time.textContent = row.time;
    });
  }

  /** Remembers the texts the updater swaps in and out, and sets the label the definition leaves empty. */
  private labels(strings: { lap: string; kmh: string; finalLap: string }): void {
    const lap = this.texts.get("LapCounter.0");
    if (lap) lap.dataset.label = strings.lap;
    for (const key of ["Speedo3.3", "WrongWay.0"]) {
      const el = this.texts.get(key);
      if (el) el.dataset.label = el.textContent ?? "";
    }
    const final = this.texts.get("FinalLap.0");
    if (final) final.dataset.label = strings.finalLap;
    this.set("Speedo3.1", strings.kmh);
  }

  /** Scales the 640 × 480 screen to the window, keeping its shape. */
  private fit(): void {
    const scale = Math.min(innerWidth / SCREEN_W, innerHeight / SCREEN_H);
    this.stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
}
