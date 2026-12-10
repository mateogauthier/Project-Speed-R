// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The end of a race, ours in place of the original's placings (`singlerace_summary`) and end
 * menu (`game_end_menu`), whose art is made for 4:3 at low resolution. Kept from the original:
 * the order (the placings, continue, then the menu), what the placings show (every driver by
 * place with the race time and the best lap; "--" for a time not set), the menu's items (view
 * replay, restart race, main menu; the championship's next race and podium left out) and their
 * texts. Ours: the menus' style over the dimmed race, each driver's portrait and car under the
 * name, and the card with the player's result.
 */

import type { MenuCommand } from "./front-menu.ts";
import {
  ListScreen,
  SectionScreen,
  icon,
  makeCard,
  ourText,
  type Strings,
} from "./menu-screens.ts";

export interface PlacingRow {
  place: number;
  /** The driver's name, and the car's. */
  driver: string;
  car: string;
  /** The driver's two-letter code, for the portrait. */
  code?: string;
  /** Seconds, or undefined if not set. */
  time?: number;
  best?: number;
  player?: boolean;
}

/** "m:ss.cc", as the HUD writes times; "--" when not set. */
export function formatTime(seconds: number | undefined): string {
  if (seconds === undefined || !(seconds > 0)) return "--";
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, "0")}`;
}

/** The placings: a table on the left, the player's result on the band, and a continue prompt. */
/** Rows shown at once; a bigger field scrolls (ours). */
const VISIBLE_ROWS = 7;

export class PlacingsScreen extends SectionScreen {
  private readonly table: HTMLElement;
  private readonly result: HTMLElement;
  /** The drivers' rows, scrolled when there are more than `VISIBLE_ROWS`. */
  private body: HTMLElement | undefined;
  /** The scrolling's prompt, shown only when the rows scroll. */
  private readonly scrollPrompt: HTMLElement;

  constructor(
    private readonly strings: Strings,
    private readonly portrait: (code: string) => Promise<string>,
    private readonly onContinue: () => void,
  ) {
    super(strings.RACE_PLACINGS ?? "Race Placings", false);
    this.element.classList.add("over-race", "home-placings");
    this.setAccent("main");
    this.table = document.createElement("div");
    this.table.className = "pl-table";
    this.list.append(this.table);
    this.result = document.createElement("div");
    this.result.className = "home-card-item shown";
    this.card.append(this.result);
    this.prompt(strings.CONTINUE ?? "Continue", "accept");
    this.prompt(ourText().move, "up", "↑ ↓");
    this.scrollPrompt = this.help.lastElementChild as HTMLElement;
  }

  command(command: MenuCommand): boolean {
    if (command === "up" || command === "down") {
      // A long field scrolls a row at a time.
      const row = this.body?.querySelector<HTMLElement>(".pl-row");
      if (!this.body || !row) return true;
      const pitch = row.offsetHeight + parseFloat(getComputedStyle(this.body).rowGap || "0");
      this.body.scrollBy({ top: command === "up" ? -pitch : pitch, behavior: "smooth" });
      return true;
    }
    if (command !== "accept") return false;
    this.onContinue();
    return true;
  }

  /** Fills the table and the card and shows the screen. */
  showRows(rows: PlacingRow[]): void {
    const s = this.strings;
    const head = document.createElement("div");
    head.className = "pl-row pl-head";
    for (const text of [
      s.POS ?? "Pos",
      "",
      s.DRIVER ?? "Driver",
      s.TIME ?? "Time",
      s.BEST_LAP ?? "Best Lap",
    ]) {
      const cell = document.createElement("span");
      cell.textContent = text;
      head.append(cell);
    }
    const body = rows.map((row) => {
      const el = document.createElement("div");
      el.className = `pl-row${row.player ? " player" : ""}${row.place === 1 ? " first" : ""}`;
      el.innerHTML = `<span class="pl-place"></span><span class="pl-face"></span><span class="pl-name"><b></b><small></small></span><span class="pl-time"></span><span class="pl-time"></span>`;
      const [place, face, name, time, best] = [...el.children] as HTMLElement[];
      place!.textContent = String(row.place);
      name!.firstElementChild!.textContent = row.driver;
      name!.lastElementChild!.textContent = row.car;
      time!.textContent = formatTime(row.time);
      best!.textContent = formatTime(row.best);
      if (row.code) {
        void this.portrait(row.code).then((url) => {
          if (url) face!.style.backgroundImage = `url(${url})`;
        });
      }
      return el;
    });
    this.body = document.createElement("div");
    this.body.className = "pl-body";
    this.body.append(...body);
    this.table.replaceChildren(head, this.body);
    const many = rows.length > VISIBLE_ROWS;
    this.element.classList.toggle("pl-many", many);
    this.scrollPrompt.hidden = !many;

    // The card: the player's place, race time and best lap.
    const me = rows.find((r) => r.player);
    const place = me?.place ?? 0;
    const podium = ["1ST_PLACE", "2ND_PLACE", "3RD_PLACE"][place - 1];
    const art = document.createElement("div");
    art.className = `pl-medal${place >= 1 && place <= 3 ? ` p${place}` : ""}`;
    art.innerHTML = `${icon(place >= 1 && place <= 3 ? "trophy" : "flag", "home-icon")}<span>${place || "–"}</span>`;
    const title =
      podium && s[podium] ? s[podium]! : `${s.FINAL_POSITION ?? "Final Position"} ${place}`;
    const text = me
      ? `${s.RACE_TIME ?? "Race Time"} ${formatTime(me.time)} · ${s.BEST_LAP ?? "Best Lap"} ${formatTime(me.best)}`
      : "";
    this.result.replaceChildren(...makeCard(art, title, text).children);
    this.show();
    // The player's row in view.
    const mine = body[rows.findIndex((r) => r.player)];
    this.body.scrollTop = 0;
    if (many && mine) {
      this.body.scrollTop = mine.offsetTop - this.body.offsetTop - this.body.clientHeight / 2;
    }
  }
}

type EndItem = "Replay" | "Restart" | "MainMenu";

/**
 * The race end menu: the original's items, with replay shown as coming soon (the port has no
 * replays yet). Back returns to the placings.
 */
export function endMenuScreen(
  strings: Strings,
  actions: { Restart: () => void; MainMenu: () => void; back: () => void },
): ListScreen {
  const ours = ourText();
  const items: [EndItem, string, string, string][] = [
    ["Replay", strings.REPLAY_BTN ?? "View Replay", "replay", ours.Replay],
    ["Restart", strings.RESTART_RACE ?? "Restart Race", "restart", ours.Restart],
    ["MainMenu", strings.MAIN_MENU ?? "Main Menu", "exit", ours.QuitGame],
  ];
  const screen = new ListScreen({
    title: strings.RESULTS ?? "Results",
    section: "main",
    strings,
    items: items.map(([name, label, art, text]) => ({
      name,
      label,
      locked: name === "Replay",
      card: makeCard(art, label, name === "Replay" ? `${ours.soon} · ${text}` : text),
    })),
    accept: (item) => {
      if (item.name === "Restart") actions.Restart();
      else if (item.name === "MainMenu") actions.MainMenu();
    },
    back: actions.back,
  });
  screen.element.classList.add("over-race");
  return screen;
}
