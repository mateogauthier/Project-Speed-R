// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Project Speed-R contributors

/*
 * The menus' music (ours; the original's menus play its own score): the songs listed in
 * music/playlist.json (freely licensed; credits in music/README.md), shuffled and played in turn
 * while a menu shows. A "now playing" plate names the song and who made it, with next-song and
 * mute buttons. It's docked at the window's right edge with only its tab showing, and slides out
 * for a few seconds when a song starts, on hover or focus, or while the tab pins it open. Leaving
 * the menus fades the song out; coming back picks it up where it stopped.
 */

import { ourText } from "./menu-screens.ts";

export interface Song {
  /** Relative to the music folder. */
  file: string;
  title: string;
  artist: string;
}

/** The songs' volume (ours). */
const VOLUME = 0.45;
/** How long the plate stays out after a song starts (s; ours). */
const SHOWN = 4;
/** The fade when leaving the menus (s; ours). */
const FADE = 0.8;
const MUTED_KEY = "speed-r.menu-music-muted";

const SPEAKER =
  '<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z" fill="currentColor"/><path class="np-waves" d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path class="np-cross" d="M15.5 9.5l5 5M20.5 9.5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>';
const NEXT = '<path d="M5 6l8 6-8 6zM13 6l8 6-8 6z" fill="currentColor"/>';

export class MenuMusic {
  readonly element: HTMLDivElement;
  private readonly audio = new Audio();
  private readonly order: Song[];
  private index = -1;
  private wanted = false;
  private muted = localStorage.getItem(MUTED_KEY) === "1";
  /** The music volume option, 0–1 (sound-settings.ts). */
  private option = 1;
  private fade: number | undefined;
  private settle: number | undefined;

  /** The player, or undefined when there's no playlist (or it lists no songs). */
  static async load(base = "/music/"): Promise<MenuMusic | undefined> {
    try {
      const res = await fetch(`${base}playlist.json`);
      if (!res.ok) return undefined;
      const { songs } = (await res.json()) as { songs?: Song[] };
      const ok = (songs ?? []).filter((s) => s && typeof s.file === "string");
      return ok.length ? new MenuMusic(base, ok) : undefined;
    } catch {
      return undefined;
    }
  }

  private constructor(
    private readonly base: string,
    songs: Song[],
  ) {
    // Shuffled once; then in turn, round and round.
    this.order = [...songs];
    for (let i = this.order.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j]!, this.order[i]!];
    }
    const ours = ourText();
    this.element = document.createElement("div");
    this.element.className = "np";
    this.element.hidden = true;
    this.element.innerHTML = `
      <button type="button" class="np-tab" aria-expanded="false"><i></i><i></i><i></i><i></i></button>
      <div class="np-text">
        <div class="np-label"></div>
        <div class="np-title"></div>
        <div class="np-artist"></div>
      </div>
      <div class="np-buttons">
        <button type="button" class="np-mute"><svg viewBox="0 0 24 24" aria-hidden="true">${SPEAKER}</svg></button>
        <button type="button" class="np-next"><svg viewBox="0 0 24 24" aria-hidden="true">${NEXT}</svg></button>
      </div>`;
    this.element.querySelector(".np-label")!.textContent = ours.nowPlaying;
    const tab = this.element.querySelector<HTMLButtonElement>(".np-tab")!;
    tab.title = tab.ariaLabel = ours.nowPlaying;
    tab.addEventListener("click", () => {
      // Pins the plate open, or tucks it away (also ending a song's few seconds out).
      const pinned = !this.element.classList.contains("pinned");
      this.element.classList.toggle("pinned", pinned);
      this.element.classList.remove("open");
      tab.ariaExpanded = String(pinned);
      if (!pinned) tab.blur();
    });
    const next = this.element.querySelector<HTMLButtonElement>(".np-next")!;
    next.title = next.ariaLabel = ours.nextSong;
    next.addEventListener("click", () => this.next());
    this.element
      .querySelector<HTMLButtonElement>(".np-mute")!
      .addEventListener("click", () => this.setMuted(!this.muted));
    this.setMuted(this.muted);
    this.audio.preload = "auto";
    this.audio.addEventListener("ended", () => this.next());
    this.audio.addEventListener("error", () => {
      // A missing or unplayable file: on to the next, unless none plays.
      if (this.order.length > 1) this.next();
    });
    this.audio.addEventListener("playing", () => this.element.classList.add("playing"));
    this.audio.addEventListener("pause", () => this.element.classList.remove("playing"));
    // Browsers keep sound off until the page is used: try again then.
    for (const type of ["keydown", "pointerdown"] as const) {
      window.addEventListener(type, () => {
        if (this.wanted && this.audio.paused) void this.resume();
      });
    }
  }

  /** Plays while a menu shows: the song that was stopped, else the next one. */
  play(): void {
    if (this.wanted) return;
    this.wanted = true;
    this.element.hidden = false;
    if (this.index < 0) this.next();
    else void this.resume();
  }

  /** Follows the music volume option (0–1), at once if a song is playing. */
  setVolume(option: number): void {
    this.option = option;
    if (this.wanted) this.audio.volume = VOLUME * option;
  }

  /** Fades the song out and hides the plate (a race starting). */
  stop(): void {
    if (!this.wanted) return;
    this.wanted = false;
    this.element.hidden = true;
    clearInterval(this.fade);
    const from = this.audio.volume;
    const t0 = performance.now();
    this.fade = window.setInterval(() => {
      const k = Math.min((performance.now() - t0) / 1000 / FADE, 1);
      this.audio.volume = from * (1 - k);
      if (k < 1) return;
      clearInterval(this.fade);
      this.audio.pause();
    }, 30);
  }

  next(): void {
    this.index = (this.index + 1) % this.order.length;
    const song = this.order[this.index]!;
    this.audio.src = this.base + song.file.split("/").map(encodeURIComponent).join("/");
    this.element.querySelector(".np-title")!.textContent = song.title;
    this.element.querySelector(".np-artist")!.textContent = song.artist;
    // Out for a few seconds, then back to its tab.
    this.element.classList.add("open");
    clearTimeout(this.settle);
    this.settle = window.setTimeout(() => this.element.classList.remove("open"), SHOWN * 1000);
    if (this.wanted) void this.resume();
  }

  private async resume(): Promise<void> {
    clearInterval(this.fade);
    this.audio.volume = VOLUME * this.option;
    this.audio.muted = this.muted;
    try {
      await this.audio.play();
    } catch {
      // Not allowed yet (no interaction): the listeners above try again.
    }
  }

  private setMuted(muted: boolean): void {
    this.muted = muted;
    this.audio.muted = muted;
    localStorage.setItem(MUTED_KEY, muted ? "1" : "0");
    this.element.classList.toggle("muted", muted);
    const ours = ourText();
    const button = this.element.querySelector<HTMLButtonElement>(".np-mute")!;
    button.title = button.ariaLabel = muted ? ours.unmute : ours.mute;
  }
}
