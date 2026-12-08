// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The original's race placings (ui/menus/singlerace_summary.json and its row template, see
 * docs/formats/menudefs.md): dark translucent bands, the title, the column headers, one row per
 * driver from the template (position, name, time, best lap) at the list box's pitch, and the
 * continue prompt. Ours: the fonts (CSS) and "--" for a time a driver didn't set.
 */

import type { AssetSource } from "@speed-r/engine";
import { menuText, type MenuWindow } from "@speed-r/formats";
import {
  json,
  loadStrings,
  num,
  registerHelpGlyph,
  rgba,
  SCREEN_H,
  SCREEN_W,
  setMenuFamily,
} from "./front-menu.ts";

export interface SummaryRow {
  place: number;
  name: string;
  /** Seconds, or undefined if not set. */
  time?: number;
  best?: number;
  /** The player's row (ours: drawn brighter). */
  player?: boolean;
}

/** "m:ss.cc", as our HUD writes times. */
function formatTime(seconds: number | undefined): string {
  if (seconds === undefined || !(seconds > 0)) return "--";
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

export class RaceSummary {
  readonly element: HTMLDivElement;
  private stage!: HTMLDivElement;
  private rowsAt = { x: 0, y: 0, pitch: 25, max: 10 };
  private template: MenuWindow | undefined;
  private rowEls: HTMLElement[] = [];

  private constructor(private readonly onContinue: () => void) {
    this.element = document.createElement("div");
    this.element.className = "front over-game";
    this.element.hidden = true;
  }

  static async create(assets: AssetSource, onContinue: () => void): Promise<RaceSummary> {
    const summary = new RaceSummary(onContinue);
    const [windows, template, strings] = await Promise.all([
      json<MenuWindow[]>(assets, "ui/menus/singlerace_summary.json"),
      json<MenuWindow[]>(assets, "ui/menus/singlerace_summary_labeltemplate.json"),
      loadStrings(assets),
    ]);
    summary.template = template[0];
    summary.build(windows, strings);
    return summary;
  }

  private build(windows: MenuWindow[], strings: Record<string, string>): void {
    const stage = document.createElement("div");
    stage.className = "front-stage";
    stage.style.width = `${SCREEN_W}px`;
    stage.style.height = `${SCREEN_H}px`;
    this.stage = stage;
    this.element.append(stage);
    const by = new Map(windows.map((w) => [w.path.split("/").at(-1)!, w]));
    const at = (el: HTMLElement, x: number, y: number) => {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      stage.append(el);
      return el;
    };
    // Bands, title and headers: every widget at its window's position plus its own.
    for (const key of ["BG", "MiddleBG", "MainTitle", "ColumnHeaders"]) {
      const w = by.get(key);
      if (!w) continue;
      const [x, y] = num(w.properties.relative_position);
      for (const widget of w.widgets) this.widget(widget, x!, y!, at, strings);
    }
    // The rows: the list box's position, its height over its rows as the pitch.
    const list = by.get("SingleRacePlacings");
    if (list) {
      const [x, y] = num(list.properties.relative_position);
      const max = Number(list.properties.num_display_objects) || 10;
      const height = Math.abs(num(list.properties.dimensions)[1]!) || 225;
      this.rowsAt = { x: x!, y: y!, pitch: height / (max - 1), max };
    }
    // The continue prompt, right-justified at its position.
    const help = by.get("HelpConfirm");
    if (help) {
      const [x, y] = num(help.properties.relative_position);
      const el = at(document.createElement("div"), x!, y!);
      el.className = "front-help";
      el.style.transform = "translateX(-100%)";
      el.style.color = rgba(help.properties.text_colour);
      el.style.background = rgba(help.properties.bg_colour);
      const label = document.createElement("span");
      label.textContent = menuText(help.properties.text ?? "", strings);
      const glyph = document.createElement("span");
      registerHelpGlyph(glyph, "accept");
      el.append(label, glyph);
      el.style.cursor = "pointer";
      el.addEventListener("click", () => this.onContinue());
    }
    window.addEventListener("keydown", (e) => {
      if (this.element.hidden || e.defaultPrevented) return;
      if (e.key !== "Enter" && e.key !== " ") return;
      setMenuFamily("keyboard");
      e.preventDefault();
      this.onContinue();
    });
    this.fit();
    window.addEventListener("resize", () => this.fit());
  }

  /** One widget: a coloured band (an image with no file) or a text. */
  private widget(
    widget: MenuWindow["widgets"][number],
    x: number,
    y: number,
    at: (el: HTMLElement, x: number, y: number) => HTMLElement,
    strings: Record<string, string>,
    text?: string,
  ): HTMLElement | undefined {
    const p = widget.properties;
    const [ox, oy] = num(p.relative_position);
    if (widget.type === "GbMabUIImageWidget") {
      const [w, h] = num(p.dimensions);
      const el = at(document.createElement("div"), x + ox!, y + oy!);
      el.style.width = `${w}px`;
      el.style.height = `${h}px`;
      el.style.background = rgba(p.colour);
      return el;
    }
    const el = at(document.createElement("div"), x + ox!, y + oy!);
    el.className = "front-summary-text";
    el.style.color = rgba(p.colour);
    if (p.dimensions) el.style.width = `${num(p.dimensions)[0]}px`;
    el.textContent = text ?? menuText(p.text_string ?? "", strings);
    return el;
  }

  /** Fills the rows from the template (position, name, time, best lap) and shows the screen. */
  show(rows: SummaryRow[]): void {
    for (const el of this.rowEls) el.remove();
    this.rowEls = [];
    const at = (el: HTMLElement, x: number, y: number) => {
      el.style.left = `${x}px`;
      el.style.top = `${y}px`;
      this.stage.append(el);
      return el;
    };
    const { x, y, pitch, max } = this.rowsAt;
    rows.slice(0, max).forEach((row, k) => {
      const texts = [String(row.place), row.name, formatTime(row.time), formatTime(row.best)];
      let column = 0;
      for (const widget of this.template?.widgets ?? []) {
        const text = widget.type === "GbMabUIImageWidget" ? undefined : texts[column++];
        const el = this.widget(widget, x, y + k * pitch, at, {}, text);
        if (!el) continue;
        if (row.player && text !== undefined) el.classList.add("player");
        this.rowEls.push(el);
      }
    });
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }

  private fit(): void {
    const scale = Math.min(innerWidth / SCREEN_W, innerHeight / SCREEN_H);
    this.stage.style.transform = `translate(-50%, -50%) scale(${scale})`;
  }
}
